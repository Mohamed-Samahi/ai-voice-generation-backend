import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    getDictionary,
    listDictionaries,
    listVoices,
} from '../../shared/elevenlabs/elevenlabs.resources.ts';

import {
    synthesizeSpeech,
} from '../../shared/elevenlabs/elevenlabs.tts.ts';

import type {
    SpeechConfig,
} from '../../shared/elevenlabs/elevenlabs.tts.ts';

import {
    getProviderApiKey,
    decryptProviderKey,
} from '../settings/settings.service.ts';

import {
    getGenerationSettings,
} from '../settings/generation-settings.ts';

import {
    getSession,
    getRemainingAudioBytes,
    getSentenceAudio,
    getFinalAudio,
    hasFinalAudio,
    runExclusive,
} from '../sessions/session.store.ts';

import type {
    Session,
} from '../sessions/session.types.ts';

import {
    generateSentences,
} from '../workflow/generate-sentences.ts';

import {
    getPreviousRequestIds,
} from './audio.stitching.ts';

import {
    publish,
} from '../workflow/progress.ts';

import {
    saveApprovedHistory,
} from '../recordings/recording.save.ts';

import {
    getPronunciations,
} from '../corrections/pronunciation.repository.ts';

import {
    applyPronunciationContext,
} from '../corrections/pronunciation-context.ts';

import {
    getSessionOwnerId,
} from '../sessions/session.store.ts';

export async function getAvailableVoices(
    userId: string,
) {
    const apiKey = await getProviderApiKey(
        userId,

        'elevenLabsApiKey',
    );

    return listVoices(apiKey);
}

export async function getAvailableDictionaries(
    userId: string,
) {
    const apiKey = await getProviderApiKey(
        userId,

        'elevenLabsApiKey',
    );

    return listDictionaries(apiKey);
}

/**
 * Freeze the voice and dictionary version
 * for the lifetime of a generation workflow.
 *
 * Provider credentials are resolved separately
 * for each operation.
 */
async function resolveSpeechConfig(
    session: Session,

    apiKey: string,

    signal: AbortSignal,

    userId: string,
): Promise<SpeechConfig> {
    if (session.speechConfig) {
        return session.speechConfig;
    }

    const snapshot =
        session.confirmedGeneration;

    if (!snapshot) {
        throw new AppError(
            'PREVIEW_STALE',
        );
    }

    const dictionary =
        snapshot.dictionaryId
            ? await getDictionary(
                apiKey,

                snapshot.dictionaryId,

                signal,
            )
            : null;

    signal.throwIfAborted();

    const activeDictionary =
        dictionary?.totalRules === 0
            ? null
            : dictionary;

    const contextualPronunciations =
        await getPronunciations(
            userId,

            snapshot.dictionaryId,

            snapshot.voice.id,
        );

    signal.throwIfAborted();

    const config: SpeechConfig = {
        voiceId:
            snapshot.voice.id,

        stability:
            snapshot.voice.settings.stability,

        similarityBoost:
            snapshot.voice.settings
                .similarity_boost,

        dictionaryId:
            activeDictionary?.id ?? null,

        dictionaryVersionId:
            activeDictionary?.versionId ?? null,

        contextualPronunciations,
    };

    session.speechConfig =
        Object.freeze(config);

    session.dictionaryVersionId =
        config.dictionaryVersionId;

    return config;
}

export function generateAudio(
    token: string,
) {
    return generateSentences(
        token,

        async (sentence, signal) => {
            const session = getSession(
                token,
            );

            const settings =
                await getGenerationSettings(
                    token,
                );

            signal.throwIfAborted();

            const apiKey = decryptProviderKey(
                settings,

                'elevenLabsApiKey',
            );

            const config =
                await resolveSpeechConfig(
                    session,

                    apiKey,

                    signal,

                    getSessionOwnerId(token),
                );

            const previousRequestIds =
                getPreviousRequestIds(
                    session.sentences,

                    sentence.index,
                );

            const maxBytes =
                getRemainingAudioBytes(
                    token,
                );

            signal.throwIfAborted();

            return synthesizeSpeech({
                apiKey,

                text: applyPronunciationContext(
                    sentence,

                    config.contextualPronunciations,

                    sentence.protectedWordIds,
                ),

                // Saved aliases are not part of the reviewed matn.
                config: sentence.isMatn
                    ? { ...config, dictionaryId: null, dictionaryVersionId: null }
                    : config,

                previousRequestIds,

                maxBytes,

                signal,
            });
        },
    );
}

export function getAudioClip(
    token: string,
    sentenceId: string,
): Buffer {
    return getSentenceAudio(
        token,
        sentenceId,
    );
}

/**
 * Retrieve the assembled recording for playback
 * or approved MP3 download.
 */
export function getRecording(
    token: string,
    download = false,
): Buffer {
    const session = getSession(token);

    if (
        download &&
        session.status !== 'approved'
    ) {
        throw new AppError(
            'APPROVAL_REQUIRED',
        );
    }

    const correctionRunning =
        session.status === 'processing' &&
        Boolean(session.correction?.proposal) &&
        hasFinalAudio(token);

    if (
        session.status !== 'reviewing' &&
        session.status !== 'approved' &&
        !correctionRunning
    ) {
        throw new AppError(
            'REVIEW_REQUIRED_AUDIO',
        );
    }

    return getFinalAudio(token);
}

/**
 * Approve the current recording.
 *
 * The existing session execution lock prevents
 * approval during generation or regeneration.
 *
 * Repeated approval requests are idempotent.
 */
export function approveRecording(
    token: string,

    input: {
        title?: string;

        audioRevision?: number;
    } = {},
) {
    return runExclusive(
        token,

        async (session, signal) => {
            if (session.correction) {
                throw new AppError(
                    'CORRECTION_PENDING',
                );
            }

            if (
                !hasFinalAudio(token) ||
                (
                    session.status !== 'reviewing' &&
                    session.status !== 'approved'
                )
            ) {
                throw new AppError(
                    'REVIEW_REQUIRED_AUDIO',
                );
            }

            // Original recordings remain compatible
            // with the existing approval contract.
            // Corrected recordings require the
            // currently reviewed revision.
            if (
                (
                    session.audioRevision > 1 &&
                    input.audioRevision === undefined
                ) ||
                (
                    input.audioRevision !== undefined &&
                    input.audioRevision !==
                    session.audioRevision
                )
            ) {
                throw new AppError(
                    'RECORDING_REVISION_STALE',
                );
            }

            if (session.status !== 'approved') {
                session.status = 'approved';

                publish(session, {
                    ...session.progress,

                    step: null,

                    stage: 'completed',

                    message:
                        'تم اعتماد التسجيل. يمكنك الآن تنزيله.',
                });
            }

            const history =
                await saveApprovedHistory(
                    token,
                    session,
                    signal,
                    input.title,
                );

            return {
                sessionId: session.id,

                status: session.status,

                audioRevision:
                    session.audioRevision,

                history,
            };
        },
    );
}
