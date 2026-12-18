import {
    env,
} from '../../config/env.ts';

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
    getSettings,
} from '../settings/settings.service.ts';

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

export async function getAvailableVoices() {
    const apiKey = await getProviderApiKey(
        'elevenLabsApiKey',
    );

    return listVoices(apiKey);
}

export async function getAvailableDictionaries() {
    const apiKey = await getProviderApiKey(
        'elevenLabsApiKey',
    );

    return listDictionaries(apiKey);
}

/**
 * Capture generation settings once per session.
 *
 * Subsequent sentences and recovery attempts use
 * the same voice and dictionary version.
 *
 * Decrypted API credentials are never stored
 * inside the session.
 */
async function resolveSpeechConfig(
    session: Session,
    apiKey: string,
    signal: AbortSignal,
): Promise<SpeechConfig> {
    if (session.speechConfig) {
        return session.speechConfig;
    }

    const settings = await getSettings();

    if (!settings.selectedVoiceId) {
        throw new AppError('VOICE_NOT_SELECTED');
    }

    const dictionaryId =
        env.ELEVENLABS_DICTIONARY_ID;

    if (!dictionaryId) {
        throw new AppError('DICTIONARY_MISSING');
    }

    signal.throwIfAborted();

    const dictionary = await getDictionary(
        apiKey,
        dictionaryId,
        signal,
    );

    signal.throwIfAborted();

    const config: SpeechConfig = {
        voiceId: settings.selectedVoiceId,

        stability:
            settings.voiceSettings.stability,

        similarityBoost:
            settings.voiceSettings.similarity_boost,

        dictionaryId: dictionary.id,

        dictionaryVersionId: dictionary.versionId,
    };

    session.speechConfig = Object.freeze(config);

    session.dictionaryVersionId =
        dictionary.versionId;

    return config;
}

/**
 * Inject the ElevenLabs speech adapter into
 * the Phase 6 sentence generation workflow.
 */
export function generateAudio(token: string) {
    return generateSentences(
        token,

        async (sentence, signal) => {
            const session = getSession(token);

            const apiKey = await getProviderApiKey(
                'elevenLabsApiKey',
            );

            signal.throwIfAborted();

            const config = await resolveSpeechConfig(
                session,
                apiKey,
                signal,
            );

            const previousRequestIds =
                getPreviousRequestIds(
                    session.sentences,
                    sentence.index,
                );

            const maxBytes =
                getRemainingAudioBytes(token);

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