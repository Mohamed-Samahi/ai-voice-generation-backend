import { z } from 'zod';

import {
    AppError,
} from '../errors/app-error.ts';

import {
    elevenLabsRequest,
} from './elevenlabs.client.ts';

import {
    readAudio,
} from './elevenlabs.tts.ts';

const providerId = z.string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/);

const historySchema = z.object({
    history: z.array(
        z.object({
            history_item_id:
                providerId,

            request_id:
                z.string()
                    .max(256)
                    .nullish(),

            source:
                z.string()
                    .nullish(),
        }),
    ).max(100),

    has_more: z.boolean(),

    last_history_item_id:
        providerId.nullish(),
});

const MAX_METADATA_BYTES =
    4 * 1024 * 1024;

async function readHistoryMetadata(
    response: Response,
) {
    if (!response.body) {
        throw new AppError(
            'HISTORY_UNAVAILABLE',
        );
    }

    const reader =
        response.body.getReader();

    const chunks: Buffer[] = [];

    let size = 0;

    try {
        while (true) {
            const { done, value } =
                await reader.read();

            if (done) break;

            size += value.byteLength;

            if (size > MAX_METADATA_BYTES) {
                await reader.cancel();

                throw new AppError(
                    'HISTORY_LIMIT',
                );
            }

            chunks.push(
                Buffer.from(value),
            );
        }
    } finally {
        reader.releaseLock();
    }

    const body = JSON.parse(
        Buffer.concat(chunks, size)
            .toString('utf8'),
    );

    // Zod strips unused provider metadata.
    return historySchema.parse(body);
}

export function getHistoryPage(
    apiKey: string,

    signal: AbortSignal,

    cursor?: string,
) {
    const query = new URLSearchParams({
        source: 'TTS',

        page_size: '100',

        sort_direction: 'desc',
    });

    if (cursor) {
        query.set(
            'start_after_history_item_id',
            cursor,
        );
    }

    return elevenLabsRequest(
        `/v1/history?${query}`,

        {
            apiKey,
            signal,
            history: 'metadata',
        },

        readHistoryMetadata,
    );
}

export async function getHistoryAudio(
    apiKey: string,

    historyItemId: string,

    maxBytes: number,

    signal: AbortSignal,
): Promise<Buffer> {
    if (
        !providerId.safeParse(
            historyItemId,
        ).success
    ) {
        throw new AppError(
            'HISTORY_CLIP_MISSING',
        );
    }

    if (maxBytes <= 0) {
        throw new AppError(
            'HISTORY_LIMIT',
        );
    }

    const id =
        encodeURIComponent(historyItemId);

    try {
        return await elevenLabsRequest(
            `/v1/history/${id}/audio`,

            {
                apiKey,
                signal,
                history: 'audio',
            },

            async response => {
                const type = (
                    response.headers.get(
                        'content-type',
                    ) ?? ''
                )
                    .split(';')[0]
                    .trim()
                    .toLowerCase();

                if (
                    type === 'audio/mp3' ||
                    type ===
                    'application/octet-stream'
                ) {
                    const headers =
                        new Headers(
                            response.headers,
                        );

                    headers.set(
                        'content-type',
                        'audio/mpeg',
                    );

                    return readAudio(
                        new Response(
                            response.body,
                            { headers },
                        ),
                        maxBytes,
                    );
                }

                return readAudio(
                    response,
                    maxBytes,
                );
            },
        );
    } catch (error) {
        if (error instanceof AppError) {
            if (
                error.code ===
                'VOICE_RESPONSE_INVALID'
            ) {
                throw new AppError(
                    'HISTORY_AUDIO_INVALID',
                );
            }

            if (error.code === 'AUDIO_LIMIT') {
                throw new AppError(
                    'HISTORY_LIMIT',
                );
            }
        }

        throw error;
    }
}