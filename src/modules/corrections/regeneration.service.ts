import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    synthesizeSpeech,
} from '../../shared/elevenlabs/elevenlabs.tts.ts';

import type {
    SpeechConfig,
} from '../../shared/elevenlabs/elevenlabs.tts.ts';

import {
    applyConfirmedDictionaryUpdate,
} from '../dictionaries/dictionary.mutation.service.ts';

import {
    getGenerationSettings,
} from '../settings/generation-settings.ts';

import {
    decryptProviderKey,
} from '../settings/settings.service.ts';

import {
    commitAudioRevision,
    getRemainingAudioBytes,
    getSentenceAudio,
    getSessionOwnerId,
    hasFinalAudio,
} from '../sessions/session.store.ts';

import type {
    Session,
    ScriptSentence,
    AppliedCorrection,
} from '../sessions/session.types.ts';

import {
    getPreviousRequestIds, getNextRequestIds,
} from '../audio/audio.stitching.ts';

import {
    mergeMp3,
} from '../audio/merge-mp3.ts';

import {
    startWorkflow,
    runStep,
} from '../workflow/workflow.ts';

import {
    recordAppliedCorrections,
    reviewedCorrection,
} from './correction.service.ts';

import type {
    CorrectionSnapshot,
    CorrectionProposal,
} from './correction.types.ts';

import {
    applyPronunciationContext,
    mergePronunciations,
} from './pronunciation-context.ts';

import {
    savePronunciations,
} from './pronunciation.repository.ts';

import {
    withAccountLock,
} from '../../shared/concurrency/account-lock.ts';

import type { ApplyCorrectionInput } from './correction.schema.ts';

interface DictionaryResult {
    dictionaryId: string | null;

    versionId: string | null;
}

function resolveSnapshot(
    session: Session,
    input: ApplyCorrectionInput,
): CorrectionSnapshot {
    const snapshot = session.correction;

    if (
        !snapshot?.proposal ||
        snapshot.confirmationId !==
        input.confirmationId ||
        snapshot.audioRevision !==
        input.audioRevision ||
        session.audioRevision !==
        input.audioRevision
    ) {
        throw new AppError(
            'CORRECTION_PREVIEW_STALE',
        );
    }

    if (session.status === 'approved') {
        throw new AppError(
            'ALREADY_APPROVED',
        );
    }

    if (
        snapshot.dictionaryAction === 'create' &&
        (
            !snapshot.allowCreation ||
            !snapshot.proposal
                .dictionaryUpdate.allowCreation
        )
    ) {
        throw new AppError(
            'DICTIONARY_CREATION_CONFIRMATION',
        );
    }

    return snapshot;
}

function correctionResponse(
    session: Session,
    result: AppliedCorrection,
) {
    return {
        sessionId: session.id,

        confirmationId:
            result.confirmationId,

        audioRevision:
            result.audioRevision,

        status: session.status,

        affectedSentenceIds:
            result.affectedSentenceIds,

        regeneratedSentences:
            result.affectedSentenceIds.length,

        unchangedSentences:
            session.sentences.length -
            result.affectedSentenceIds.length,

        hasFinalAudio: true,

        requiresApproval:
            session.status !== 'approved',

        message:
            'تم تصحيح النطق وإعادة توليد الجمل المحددة بنجاح.',
    };
}

export function applyCorrection(
    token: string,
    input: ApplyCorrectionInput,
) {
    // This state belongs to one confirmed operation.
    // The existing workflow keeps this closure alive
    // when a recoverable failure occurs.
    let reviewed: CorrectionProposal | undefined;
    const staged = new Map<string, Buffer>();

    let stagedBytes = 0;

    let dictionaryResult:
        DictionaryResult | undefined;

    let workingSentences:
        ScriptSentence[] | undefined;

    let config:
        SpeechConfig | undefined;

    return startWorkflow(
        token,

        async (session, signal) => {
            const previous =
                session.lastAppliedCorrection;

            // A repeated successful request must
            // never consume additional credits.
            if (
                previous &&
                previous.confirmationId ===
                input.confirmationId &&
                previous.sourceRevision ===
                input.audioRevision &&
                previous.audioRevision ===
                session.audioRevision
            ) {
                return correctionResponse(
                    session,
                    previous,
                );
            }

            const snapshot = resolveSnapshot(
                session,
                input,
            );

            // Validate before provider calls and reuse the exact plan on workflow retries.
            reviewed ??= reviewedCorrection(snapshot, input.edits);
            const proposal = reviewed;

            if (
                !hasFinalAudio(token) ||
                !session.speechConfig ||
                !session.sentences.length
            ) {
                throw new AppError(
                    'REVIEW_REQUIRED_AUDIO',
                );
            }

            const affectedIds = new Set(
                snapshot.selection.sentenceIds,
            );

            const affected =
                session.sentences.filter(
                    sentence =>
                        affectedIds.has(
                            sentence.id,
                        ),
                );

            if (
                !affected.length ||
                affected.length !==
                affectedIds.size ||
                proposal.aliases.some(
                    alias =>
                        !affectedIds.has(
                            alias.sentenceId,
                        ),
                ) ||
                affected.some(
                    sentence =>
                        !proposal.aliases.some(
                            alias =>
                                alias.sentenceId ===
                                sentence.id,
                        ),
                )
            ) {
                throw new AppError(
                    'CORRECTION_PREVIEW_STALE',
                );
            }

            const ownerId =
                getSessionOwnerId(token);

            // Preserve original sentence metadata
            // until the final atomic commit.
            workingSentences ??=
                structuredClone(
                    session.sentences,
                );

            const working = workingSentences;

            const hasGeneralCorrections =
                proposal.dictionaryUpdate
                    .corrections.length > 0;

            if (
                !dictionaryResult &&
                !hasGeneralCorrections
            ) {
                const settings =
                    await getGenerationSettings(
                        token,

                        snapshot.settingsRevision,
                    );

                if (
                    (snapshot.dictionaryAction !== 'session' && settings.dictionaryId !== snapshot.dictionaryId)
                ) {
                    throw new AppError(
                        'CORRECTION_PREVIEW_STALE',
                    );
                }

                dictionaryResult = {
                    dictionaryId:
                        session.speechConfig.dictionaryId,

                    versionId:
                        session.speechConfig.dictionaryVersionId,
                };
            }

            if (!dictionaryResult) {
                dictionaryResult = await runStep(
                    session,

                    signal,

                    {
                        step: 'dictionary_update',

                        provider: 'elevenlabs',

                        nextStatus: 'processing',
                    },

                    async () => {
                        const settings =
                            await getGenerationSettings(
                                token,
                            );

                        if (
                            settings.credentialVersion !==
                            snapshot.credentialVersion
                        ) {
                            throw new AppError(
                                'PROVIDER_CREDENTIALS_CHANGED',
                            );
                        }

                        resolveSnapshot(
                            session,
                            input,
                        );

                        signal.throwIfAborted();

                        // Keep the exact same input
                        // object for Phase 11 recovery.
                        return applyConfirmedDictionaryUpdate(
                            ownerId,

                            proposal.dictionaryUpdate,

                            signal,

                            snapshot.settingsRevision,
                        );
                    },
                );
            }

            const appliedDictionary =
                dictionaryResult;

            config ??= Object.freeze({
                ...session.speechConfig,

                dictionaryId:
                    appliedDictionary.dictionaryId,

                dictionaryVersionId:
                    appliedDictionary.versionId,

                contextualPronunciations:
                    mergePronunciations(
                        session.speechConfig
                            .contextualPronunciations,

                        proposal.contextualRules,
                    ),
            });

            const speechConfig = config;

            async function currentSettings() {
                const settings =
                    await getGenerationSettings(
                        token,
                    );

                signal.throwIfAborted();

                if (
                    settings.credentialVersion !==
                    snapshot.credentialVersion
                ) {
                    throw new AppError(
                        'PROVIDER_CREDENTIALS_CHANGED',
                    );
                }

                if (hasGeneralCorrections) {
                    if (
                        settings.dictionaryId !==
                        appliedDictionary.dictionaryId ||

                        settings.dictionaryVersionId !==
                        appliedDictionary.versionId
                    ) {
                        throw new AppError(
                            'DICTIONARY_VERSION_CONFLICT',
                        );
                    }
                } else {
                    if (
                        (snapshot.dictionaryAction !== 'session' && settings.dictionaryId !== snapshot.dictionaryId) ||

                        settings.revision !==
                        snapshot.settingsRevision
                    ) {
                        throw new AppError(
                            'CORRECTION_PREVIEW_STALE',
                        );
                    }
                }

                return settings;
            }

            // Process corrections in original
            // sentence order for request stitching.
            for (const sentence of working) {
                if (!affectedIds.has(sentence.id)) {
                    continue;
                }

                // Reuse successful paid requests
                // when the workflow is resumed.
                if (staged.has(sentence.id)) {
                    continue;
                }

                await runStep(
                    session,

                    signal,

                    {
                        step: 'audio_regeneration',

                        sentence,

                        provider: 'elevenlabs',

                        nextStatus: 'processing',
                    },

                    async () => {
                        resolveSnapshot(
                            session,
                            input,
                        );

                        const settings =
                            await currentSettings();

                        const apiKey =
                            decryptProviderKey(
                                settings,
                                'elevenLabsApiKey',
                            );

                        const maxBytes =
                            getRemainingAudioBytes(
                                token,
                            ) - stagedBytes;

                        if (maxBytes <= 0) {
                            throw new AppError(
                                'AUDIO_LIMIT',
                            );
                        }

                        const previousRequestIds =
                            getPreviousRequestIds(
                                working,
                                sentence.index,
                            );

                        const result =
                            await synthesizeSpeech({
                                apiKey,

                                text: applyPronunciationContext(
                                    sentence,

                                    speechConfig.contextualPronunciations,
                                ),

                                config:
                                    speechConfig,

                                previousRequestIds,
                                nextRequestIds: getNextRequestIds(working, sentence.index),

                                maxBytes,

                                signal,
                            });

                        signal.throwIfAborted();

                        if (
                            !result.audio.length ||
                            !result.requestId
                        ) {
                            throw new AppError(
                                'INVALID_OUTPUT',
                            );
                        }

                        staged.set(
                            sentence.id,
                            result.audio,
                        );

                        stagedBytes +=
                            result.audio.length;

                        sentence.requestId =
                            result.requestId;

                        sentence.generatedAt =
                            new Date();
                    },
                );
            }

            const result = await runStep(
                session,

                signal,

                {
                    step: 'audio_merging',

                    provider: 'ffmpeg',

                    nextStatus: 'reviewing',
                },

                async () => {
                    resolveSnapshot(
                        session,
                        input,
                    );

                    await currentSettings();

                    const clips = working.map(
                        sentence =>
                            staged.get(sentence.id) ??
                            getSentenceAudio(
                                token,
                                sentence.id,
                            ),
                    );

                    const maxBytes =
                        getRemainingAudioBytes(
                            token,
                        ) - stagedBytes;

                    if (maxBytes <= 0) {
                        throw new AppError(
                            'AUDIO_LIMIT',
                        );
                    }

                    const finalAudio =
                        await mergeMp3(
                            clips,
                            maxBytes,
                            signal,
                        );

                    signal.throwIfAborted();

                    // Detect settings changes that
                    // occurred while FFmpeg was running.
                    await currentSettings();

                    resolveSnapshot(
                        session,
                        input,
                    );

                    const candidate: Session = {
                        ...session,
                        sentences: working,
                    };

                    // Validate and record attempts only
                    // on the candidate revision.
                    recordAppliedCorrections(
                        candidate,
                        proposal,
                    );

                    signal.throwIfAborted();

                    if (snapshot.dictionaryAction !== 'session' && proposal.contextualRules.length) {
                        await withAccountLock(
                            ownerId,

                            async () => {
                                await currentSettings();

                                signal.throwIfAborted();

                                resolveSnapshot(
                                    session,

                                    input,
                                );

                                await savePronunciations(
                                    ownerId,

                                    hasGeneralCorrections
                                        ? appliedDictionary.dictionaryId
                                        : snapshot.dictionaryId,

                                    speechConfig.voiceId,

                                    proposal.contextualRules,
                                );
                            },
                        );
                    }

                    signal.throwIfAborted();

                    return commitAudioRevision(
                        token,
                        {
                            sourceRevision:
                                input.audioRevision,

                            confirmationId:
                                input.confirmationId,

                            sentences: working,

                            replacements: staged,

                            finalAudio,

                            config: speechConfig,
                        },
                    );
                },
            );

            staged.clear();

            return correctionResponse(
                session,
                result,
            );
        },
    );
}
