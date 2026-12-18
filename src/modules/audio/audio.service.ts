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

import type {
    Settings,
} from '../settings/settings.types.ts';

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

    settings: Settings,

    apiKey: string,

    signal: AbortSignal,
): Promise<SpeechConfig> {
    if (session.speechConfig) {
        return session.speechConfig;
    }

    if (!settings.selectedVoiceId) {
        throw new AppError(
            'VOICE_NOT_SELECTED',
        );
    }

    const dictionary =
        settings.dictionaryId
            ? await getDictionary(
                apiKey,

                settings.dictionaryId,

                signal,
            )
            : null;

    signal.throwIfAborted();

    const config: SpeechConfig = {
        voiceId:
            settings.selectedVoiceId,

        stability:
            settings.voiceSettings.stability,

        similarityBoost:
            settings.voiceSettings
                .similarity_boost,

        dictionaryId:
            dictionary?.id ?? null,

        dictionaryVersionId:
            dictionary?.versionId ?? null,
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

                    settings,

                    apiKey,

                    signal,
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

                text: sentence.taggedText,

                config,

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
    const { status } = getSession(token);

    if (download && status !== 'approved') {
        throw new AppError('APPROVAL_REQUIRED');
    }

    if (
        status !== 'reviewing' &&
        status !== 'approved'
    ) {
        throw new AppError('REVIEW_REQUIRED_AUDIO');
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
) {
    return runExclusive(
        token,

        async session => {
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

            return {
                sessionId: session.id,

                status: session.status,
            };
        },
    );
}