import {
    AppError,
} from '../errors/app-error.ts';

import {
    elevenLabsRequest,
} from './elevenlabs.client.ts';

import type {
    PronunciationMap,
} from '../../modules/corrections/pronunciation-context.ts';

const MODEL_ID = 'eleven_v4';

const OUTPUT_FORMAT = 'mp3_44100_128';

export interface SpeechConfig {
    voiceId: string;

    stability: number;

    similarityBoost: number;

    dictionaryId: string | null;

    dictionaryVersionId: string | null;

    contextualPronunciations?: PronunciationMap;
}

export interface SpeechRequest {
    apiKey: string;

    text: string;

    config: SpeechConfig;

    previousRequestIds: string[];
    nextRequestIds?: string[];

    maxBytes: number;

    signal: AbortSignal;
}

export interface SpeechResult {
    audio: Buffer;

    requestId: string;
}

/**
 * Read the provider's audio stream incrementally.
 *
 * Abort consumption immediately when the session
 * storage limit would be exceeded.
 */
export async function readAudio(
    response: Response,
    maxBytes: number,
): Promise<Buffer> {
    const contentType =
        response.headers.get('content-type') ?? '';

    if (
        !contentType.toLowerCase().startsWith('audio/mpeg') ||
        !response.body
    ) {
        await response.body?.cancel();

        throw new AppError('VOICE_RESPONSE_INVALID');
    }

    const contentLength = Number(
        response.headers.get('content-length'),
    );

    if (
        Number.isFinite(contentLength) &&
        contentLength > maxBytes
    ) {
        await response.body.cancel();

        throw new AppError('AUDIO_LIMIT');
    }

    const reader = response.body.getReader();

    const chunks: Buffer[] = [];

    let totalBytes = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();

            if (done) {
                break;
            }

            totalBytes += value.byteLength;

            if (totalBytes > maxBytes) {
                await reader.cancel();

                throw new AppError('AUDIO_LIMIT');
            }

            chunks.push(Buffer.from(value));
        }
    } finally {
        reader.releaseLock();
    }

    if (totalBytes === 0) {
        throw new AppError('VOICE_RESPONSE_INVALID');
    }

    return Buffer.concat(chunks, totalBytes);
}

/**
 * Generate one sentence using Eleven v4.
 *
 * Retries are exclusively managed by the workflow
 * engine to avoid duplicated billable requests.
 */
export async function synthesizeSpeech(
    request: SpeechRequest,
): Promise<SpeechResult> {
    const {
        apiKey,
        text,
        config,
        previousRequestIds,
        maxBytes,
        signal,
    } = request;

    if (!text.trim()) {
        throw new AppError('EMPTY_SCRIPT');
    }

    if (maxBytes <= 0) {
        throw new AppError('AUDIO_LIMIT');
    }

    const voiceId = encodeURIComponent(
        config.voiceId,
    );

    const query = new URLSearchParams({
        output_format: OUTPUT_FORMAT,

        enable_logging: 'true',
    });

    return elevenLabsRequest(
        `/v1/text-to-speech/${voiceId}?${query}`,

        {
            apiKey,

            signal,

            body: {
                text,

                model_id: MODEL_ID,

                language_code: 'ar',

                voice_settings: {
                    stability: config.stability,

                    similarity_boost:
                        config.similarityBoost,
                },

                ...(
                    config.dictionaryId &&
                    config.dictionaryVersionId && {
                        pronunciation_dictionary_locators: [
                            {
                                pronunciation_dictionary_id:
                                    config.dictionaryId,

                                version_id:
                                    config.dictionaryVersionId,
                            },
                        ],
                    }
                ),

                ...(request.nextRequestIds?.length && {
                    next_request_ids: request.nextRequestIds.slice(0, 3),
                }),
                ...(previousRequestIds.length > 0 && {
                    previous_request_ids:
                        previousRequestIds.slice(-3),
                }),
            },
        },

        async response => {
            const requestId =
                response.headers.get('request-id');

            if (!requestId) {
                await response.body?.cancel();

                throw new AppError(
                    'VOICE_RESPONSE_INVALID',
                );
            }

            const audio = await readAudio(
                response,
                maxBytes,
            );

            return {
                audio,

                requestId,
            };
        },
    );
}
