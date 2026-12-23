import {
    randomUUID,
} from 'node:crypto';

import {
    llm,
} from '../../config/env.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    getDictionaryWithRules,
    listDictionaries,
} from '../../shared/elevenlabs/elevenlabs.resources.ts';

import {
    hasFinalAudio,
    runExclusive,
} from '../sessions/session.store.ts';

import type {
    Session,
} from '../sessions/session.types.ts';

import {
    startWorkflow,
    runStep,
    discardCorrectionFailure,
} from '../workflow/workflow.ts';

import {
    getGenerationSettings,
} from '../settings/generation-settings.ts';

import {
    decryptProviderKey,
} from '../settings/settings.service.ts';

import {
    buildDictionaryIndex,
    matchDictionaryWord,
} from '../dictionaries/dictionary.match.ts';

import {
    planDictionaryMutations,
} from '../dictionaries/dictionary.plan.ts';

import {
    correctionPreviewSchema,
} from './correction.schema.ts';

import type {
    ApplyCorrectionInput,
    ConfirmCorrectionInput,
} from './correction.schema.ts';

import type {
    ProposedAlias,
    CorrectionSelection,
    CorrectionSnapshot,
    CorrectionProposal,
} from './correction.types.ts';

import {
    selectCorrectionTargets,
} from './correction.selection.ts';

import {
    correctionSummary,
} from './correction.summary.ts';

import {
    proposePronunciations,
} from './correction.ai.ts';

import {
    dictionaryKey,
} from '../dictionaries/dictionary.match.ts';

import { validateCorrectionOutput } from './correction.validation.ts';

function assertReviewable(
    token: string,

    session: Session,
): void {
    if (session.status === 'approved') {
        throw new AppError(
            'ALREADY_APPROVED',
        );
    }

    if (
        session.status !== 'reviewing' ||

        !hasFinalAudio(token) ||

        !session.audioRevision ||

        !session.sentences.length ||

        session.sentences.some(
            sentence =>
                sentence.status !== 'completed',
        )
    ) {
        throw new AppError(
            'REVIEW_REQUIRED_AUDIO',
        );
    }
}

function assertCurrentCorrection(
    session: Session,

    confirmationId: string,

    audioRevision: number,
): CorrectionSnapshot {
    const snapshot = session.correction;

    if (
        !snapshot ||

        snapshot.confirmationId !==
        confirmationId ||

        snapshot.audioRevision !==
        audioRevision ||

        session.audioRevision !==
        audioRevision
    ) {
        throw new AppError(
            'CORRECTION_PREVIEW_STALE',
        );
    }

    return snapshot;
}

export function previewCorrection(
    token: string,

    input: unknown,
) {
    return runExclusive(
        token,

        async (session, signal) => {
            assertReviewable(
                token,

                session,
            );

            if (session.failure) {
                throw new AppError(
                    'RETRY_REQUIRED',
                );
            }

            if (session.correction?.proposal) {
                throw new AppError(
                    'CORRECTION_PENDING',
                );
            }

            /**
             * Editing a selection invalidates
             * the previous confirmation.
             */
            delete session.correction;

            const body =
                correctionPreviewSchema.parse(
                    input,
                );

            const selection =
                selectCorrectionTargets(
                    session.sentences,

                    body.wordIds,

                    session.speechConfig
                        ?.contextualPronunciations,
                );

            /**
             * Database reads only.
             * No Gemini or ElevenLabs requests.
             */
            const settings =
                await getGenerationSettings(
                    token,
                );

            signal.throwIfAborted();

            if (
                settings.dictionaryCreationPending
            ) {
                throw new AppError(
                    'DICTIONARY_CREATION_PENDING',
                );
            }

            const scoped = session.confirmedGeneration?.customDictionary;
            const recordingDictionaryId =
                session.speechConfig
                    ?.dictionaryId;

            if (
                !scoped && recordingDictionaryId &&
                recordingDictionaryId !==
                settings.dictionaryId
            ) {
                throw new AppError(
                    'DICTIONARY_VERSION_CONFLICT',
                );
            }

            const snapshot: CorrectionSnapshot = {
                confirmationId:
                    randomUUID(),

                audioRevision:
                    session.audioRevision,

                settingsRevision:
                    settings.revision,

                credentialVersion:
                    settings.credentialVersion,

                dictionaryId: scoped ? recordingDictionaryId ?? null : settings.dictionaryId,

                dictionaryVersionId: scoped ? session.speechConfig?.dictionaryVersionId ?? null : settings.dictionaryVersionId ??
                    session.dictionaryVersionId ??
                    null,

                dictionaryAction: scoped ? 'session' : settings.dictionaryId
                        ? 'update'
                        : 'create',

                selection,
            };

            session.correction = snapshot;

            return correctionSummary(
                snapshot,
            );
        },
    );
}

export function dismissCorrection(
    token: string,

    confirmationId: string,
) {
    return runExclusive(
        token,

        async session => {
            assertReviewable(
                token,

                session,
            );

            assertCurrentCorrection(
                session,

                confirmationId,

                session.audioRevision,
            );

            discardCorrectionFailure(
                session,
            );

            delete session.correction;
        },
    );
}

/**
 * Include existing unsuccessful pronunciation
 * rules in Gemini's linguistic context.
 *
 * This operation only reads provider data.
 */
async function prepareCorrectionContext(
    snapshot: CorrectionSnapshot,

    elevenLabsKey: string,

    signal: AbortSignal,
): Promise<CorrectionSelection> {
    const selection =
        structuredClone(
            snapshot.selection,
        );

    if (snapshot.dictionaryAction === 'session') return selection;
    if (!snapshot.dictionaryId) {
        const dictionaries =
            await listDictionaries(
                elevenLabsKey,

                signal,
            );

        if (dictionaries.length > 0) {
            throw new AppError(
                'DICTIONARY_SELECTION_REQUIRED',
            );
        }

        return selection;
    }

    const dictionary =
        await getDictionaryWithRules(
            elevenLabsKey,

            snapshot.dictionaryId,

            signal,
        );

    if (
        snapshot.dictionaryVersionId &&
        dictionary.versionId !==
        snapshot.dictionaryVersionId
    ) {
        throw new AppError(
            'DICTIONARY_VERSION_CONFLICT',
        );
    }

    if (
        dictionary.permission !== 'admin' &&
        dictionary.permission !== 'editor'
    ) {
        throw new AppError(
            'DICTIONARY_WRITE_PERMISSION',
        );
    }

    snapshot.dictionaryVersionId =
        dictionary.versionId;

    const index = buildDictionaryIndex(
        dictionary.rules,
    );

    for (const target of selection.targets) {
        if (target.existingVariants) {
            // The contextual pronunciation was used
            // instead of the generic dictionary rule.
            continue;
        }

        const match = matchDictionaryWord(
            index,

            target.text,
        );

        if (match.status === 'missing') {
            continue;
        }

        if (match.status === 'multiple') {
            throw new AppError(
                'DICTIONARY_RULE_CONFLICT',
            );
        }

        const rule = match.rules[0];

        if (rule.type !== 'alias') {
            throw new AppError(
                'DICTIONARY_RULE_CONFLICT',
            );
        }

        const previous = new Set(
            target.previousAliases,
        );

        previous.add(rule.alias);

        target.previousAliases = [
            ...previous,
        ];
    }

    return selection;
}

function buildProposal(snapshot: CorrectionSnapshot, aliases: ProposedAlias[]): CorrectionProposal {
    const local = snapshot.dictionaryAction === 'session';
    const pairs = new Map<string, NonNullable<ProposedAlias['contextual']>>();
    const rules: { text: string; alias: string }[] = [];

    for (const item of aliases) {
        const { originalWord: word, alias, contextual } = item;
        if (contextual || local) {
            // A recording-only alias stays local even when the user edits it.
            pairs.set(dictionaryKey(word), contextual ?? { word, waqf: alias, wasl: alias });
        } else {
            rules.push({ text: word, alias });
        }
    }

    return {
        aliases,
        contextualRules: [...pairs.values()],
        dictionaryUpdate: {
            credentialVersion: snapshot.credentialVersion,
            dictionaryId: snapshot.dictionaryId,
            versionId: snapshot.dictionaryVersionId,
            allowCreation: snapshot.allowCreation === true,
            corrections: rules.length
                ? planDictionaryMutations([], rules).mutations.map(({ text, alias }) => ({ text, alias }))
                : [],
        },
    };
}

// The client can change only pronunciation values on a confirmed suggestion.
// Original text, reading mode, destinations and sentence IDs belong to the snapshot.
export function reviewedCorrection(
    snapshot: CorrectionSnapshot,
    edits: ApplyCorrectionInput['edits'],
): CorrectionProposal {
    const original = snapshot.proposal;
    if (!original) throw new AppError('CORRECTION_PREVIEW_STALE');
    if (!edits?.length) return original;

    const byId = new Map(original.aliases.map(item => [item.wordId, item]));
    const changes = new Map<string, NonNullable<ApplyCorrectionInput['edits']>[number]>();
    for (const edit of edits) {
        const item = byId.get(edit.wordId);
        if (!item || Boolean(item.contextual) !== ('waqf' in edit)) {
            throw new AppError('CORRECTION_EDIT_INVALID');
        }
        const key = dictionaryKey(item.originalWord);
        if (changes.has(key)) throw new AppError('CORRECTION_EDIT_INVALID');
        changes.set(key, edit);
    }

    // Every selected occurrence of the same dictionary key shares its rule.
    const corrections = original.aliases.map(item => {
        const edit = changes.get(dictionaryKey(item.originalWord));
        if (edit) return { ...edit, wordId: item.wordId };
        if (item.contextual) {
            const { waqf, wasl } = item.contextual;
            return { wordId: item.wordId, waqf, wasl };
        }
        return { wordId: item.wordId, alias: item.alias };
    });

    try {
        const aliases = validateCorrectionOutput(snapshot.selection.targets, { corrections });
        return buildProposal(snapshot, aliases);
    } catch (error) {
        if (error instanceof AppError && [
            'CORRECTION_INVALID_OUTPUT', 'CORRECTION_REPEATED_ALIAS', 'CORRECTION_CONFLICT',
        ].includes(error.code)) {
            throw new AppError('CORRECTION_EDIT_INVALID');
        }
        throw error;
    }
}

function proposalResponse(
    session: Session,

    snapshot: CorrectionSnapshot,

    proposal: CorrectionProposal,
) {
    return {
        sessionId:
            session.id,

        confirmationId:
            snapshot.confirmationId,

        audioRevision:
            snapshot.audioRevision,

        status:
            'proposed',

        selectedWordCount:
            snapshot.selection.targets.length,

        pronunciationRuleCount:
            proposal.dictionaryUpdate
                .corrections.length +
            proposal.contextualRules.length,

        corrections: proposal.aliases.map(
            item => ({
                wordId: item.wordId,

                sentenceId: item.sentenceId,

                originalWord: item.originalWord,

                alias: item.alias,

                type: item.contextual
                    ? 'contextual'
                    : 'general',

                ...(item.contextual && {
                    waqf: item.contextual.waqf,

                    wasl: item.contextual.wasl,
                }),
            }),
        ),

        affectedSentenceIds:
            snapshot.selection.sentenceIds,

        unchangedSentenceCount:
            snapshot.selection.unchangedSentences,

        message:
            'تم إعداد تصحيحات النطق بنجاح. لم يتم تعديل التسجيل الحالي بعد.',
    };
}

export function confirmCorrection(
    token: string,

    input: ConfirmCorrectionInput,
) {
    return startWorkflow(
        token,

        async (session, signal) => {
            assertReviewable(
                token,

                session,
            );

            const snapshot =
                assertCurrentCorrection(
                    session,

                    input.confirmationId,

                    input.audioRevision,
                );

            if (
                snapshot.dictionaryAction ===
                'create' &&

                !input.allowDictionaryCreation
            ) {
                throw new AppError(
                    'DICTIONARY_CREATION_CONFIRMATION',
                );
            }

            if (
                snapshot.allowCreation !==
                undefined &&

                snapshot.allowCreation !==
                input.allowDictionaryCreation
            ) {
                throw new AppError(
                    'CORRECTION_PREVIEW_STALE',
                );
            }

            /**
             * A repeated confirmation reuses
             * the existing Gemini proposal.
             */
            if (snapshot.proposal) {
                return proposalResponse(
                    session,

                    snapshot,

                    snapshot.proposal,
                );
            }

            snapshot.allowCreation =
                input.allowDictionaryCreation;

            const proposal = await runStep(
                session,

                signal,

                {
                    step:
                        'pronunciation_correction',

                    provider:
                        llm.provider,

                    nextStatus:
                        'reviewing',
                },

                async (): Promise<CorrectionProposal> => {
                    const settings =
                        await getGenerationSettings(
                            token,

                            snapshot.settingsRevision,
                        );

                    if (
                        settings.credentialVersion !==
                        snapshot.credentialVersion ||

                        (snapshot.dictionaryAction !== 'session' && settings.dictionaryId !== snapshot.dictionaryId)
                    ) {
                        throw new AppError(
                            'CORRECTION_PREVIEW_STALE',
                        );
                    }

                    const elevenLabsKey =
                        decryptProviderKey(
                            settings,

                            'elevenLabsApiKey',
                        );

                    const selection =
                        await prepareCorrectionContext(
                            snapshot,

                            elevenLabsKey,

                            signal,
                        );

                    signal.throwIfAborted();

                    const geminiKey =
                        decryptProviderKey(
                            settings,

                            'geminiApiKey',
                        );

                    const aliases =
                        await proposePronunciations(
                            selection,

                            geminiKey,

                            signal,
                        );

                    signal.throwIfAborted();

                    /**
                     * Revalidate settings after
                     * the asynchronous AI request.
                     */
                    await getGenerationSettings(
                        token,

                        snapshot.settingsRevision,
                    );

                    signal.throwIfAborted();

                    const result = buildProposal(snapshot, aliases);
                    // Keep the same previously tried pronunciations for manual review.
                    snapshot.selection = selection;
                    return result;
                },
            );

            signal.throwIfAborted();

            snapshot.proposal = proposal;

            return proposalResponse(
                session,

                snapshot,

                proposal,
            );
        },
    );
}

/**
 * Phase 13 will call this only after successfully
 * committing the corrected audio revision.
 *
 * A proposal that was never synthesized must
 * never be recorded as an attempted pronunciation.
 */
export function recordAppliedCorrections(
    session: Session,

    proposal: CorrectionProposal,
): void {
    const sentences = new Map(
        session.sentences.map(
            sentence => [
                sentence.id,

                sentence,
            ],
        ),
    );

    for (const alias of proposal.aliases) {
        const sentence = sentences.get(
            alias.sentenceId,
        );

        const word = sentence?.words.find(
            item => item.id === alias.wordId,
        );

        if (
            !sentence ||
            !word ||
            word.text !== alias.originalWord
        ) {
            throw new AppError(
                'CORRECTION_PREVIEW_STALE',
            );
        }
    }

    const createdAt = new Date();

    for (const alias of proposal.aliases) {
        const sentence = sentences.get(
            alias.sentenceId,
        )!;

        const alreadyRecorded =
            sentence.correctionAttempts.some(
                attempt =>
                    attempt.wordId === alias.wordId &&
                    attempt.suggestedPronunciation ===
                    alias.alias,
            );

        if (alreadyRecorded) continue;

        sentence.correctionAttempts.push({
            wordId:
                alias.wordId,

            originalWord:
                alias.originalWord,

            suggestedPronunciation:
                alias.alias,

            createdAt,
        });
    }
}
