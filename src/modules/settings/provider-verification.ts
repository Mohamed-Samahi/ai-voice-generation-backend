import { z } from 'zod';

import {
    llm,
} from '../../config/env.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    elevenLabsRequest,
} from '../../shared/elevenlabs/elevenlabs.client.ts';

const modelSchema = z.object({
    name: z.string(),

    supportedGenerationMethods:
        z.array(z.string()),
});

/**
 * Verify access to our configured Gemini model.
 *
 * Never submit a generation request simply
 * to validate an API key.
 */
export async function verifyGeminiKey(
    apiKey: string,
): Promise<void> {
    const model = encodeURIComponent(
        llm.model,
    );

    const url =
        `https://generativelanguage.googleapis.com/v1beta/models/${model}`;

    try {
        const response = await fetch(url, {
            method: 'GET',

            redirect: 'error',

            signal: AbortSignal.timeout(
                10_000,
            ),

            headers: {
                'x-goog-api-key': apiKey,

                Accept: 'application/json',
            },
        });

        if (!response.ok) {
            await response.body?.cancel();

            if (
                [400, 401, 403].includes(
                    response.status,
                )
            ) {
                throw new AppError(
                    'GEMINI_KEY_INVALID',
                );
            }

            if (response.status === 404) {
                throw new AppError(
                    'MODEL_MISSING',
                );
            }

            if (response.status === 429) {
                throw new AppError(
                    'LIMIT_UNKNOWN',
                );
            }

            throw new AppError(
                'KEY_VERIFICATION_FAILED',
            );
        }

        const result = modelSchema.safeParse(
            await response.json(),
        );

        if (
            !result.success ||
            result.data.name !== `models/${llm.model}` ||
            !result.data.supportedGenerationMethods
                .includes('generateContent')
        ) {
            throw new AppError(
                'MODEL_MISSING',
            );
        }
    } catch (error) {
        if (error instanceof AppError) {
            throw error;
        }

        throw new AppError(
            'KEY_VERIFICATION_FAILED',
        );
    }
}

export async function verifyElevenLabsKey(
    apiKey: string,
): Promise<void> {
    try {
        await elevenLabsRequest(
            '/v2/voices?page_size=1',

            {
                apiKey,
            },

            async response => {
                const result = z.object({
                    voices: z.array(
                        z.unknown(),
                    ),
                }).safeParse(
                    await response.json(),
                );

                if (!result.success) {
                    throw new AppError(
                        'KEY_VERIFICATION_FAILED',
                    );
                }
            },
        );
    } catch (error) {
        if (error instanceof AppError) {
            if (error.code === 'PROVIDER_AUTH') {
                throw new AppError(
                    'ELEVENLABS_KEY_INVALID',
                );
            }

            if (
                error.code === 'VOICE_PERMISSION' ||
                error.code === 'QUOTA' ||
                error.code === 'RATE_LIMIT' ||
                error.code === 'LIMIT_UNKNOWN'
            ) {
                throw error;
            }
        }

        throw new AppError(
            'KEY_VERIFICATION_FAILED',
        );
    }
}