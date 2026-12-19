import { z } from 'zod';

import {
    AppError,
} from '../errors/app-error.ts';

const BASE_URL = 'https://api.elevenlabs.io';

const METADATA_TIMEOUT_MS = 15_000;

const GENERATION_TIMEOUT_MS = 90_000;

interface RequestOptions {
    apiKey: string;

    signal?: AbortSignal;

    body?: unknown;

    dictionaryWrite?: boolean;

    history?: 'metadata' | 'audio';
}

const providerErrorSchema = z.object({
    detail: z.object({
        code: z.string().optional(),

        status: z.string().optional(),

        type: z.string().optional(),
    }),
});

const getRetryDelay = (
    headers: Headers,
): number => {
    const value = headers.get('retry-after');

    if (!value) {
        return 0;
    }

    const delay = /^\d+$/.test(value)
        ? Number(value) * 1000
        : Date.parse(value) - Date.now();

    return Number.isFinite(delay) && delay > 0
        ? delay
        : 0;
};

/**
 * Adapter Pattern
 *
 * Normalize ElevenLabs-specific errors into
 * application-level errors understood by the
 * workflow engine.
 *
 * Never expose raw provider error messages.
 */
async function normalizeProviderError(
    response: Response,
    generation: boolean,
): Promise<AppError> {
    const result = providerErrorSchema.safeParse(
        await response.json().catch(() => null),
    );

    const detail = result.data?.detail;

    const code =
        detail?.code ??
        detail?.status ??
        detail?.type ??
        '';

    const retryAfterMs = getRetryDelay(
        response.headers,
    );

    switch (code) {
        case 'quota_exceeded':
        case 'insufficient_credits':
        case 'payment_required':
        case 'subscription_required':
            return new AppError('QUOTA');

        case 'invalid_api_key':
        case 'missing_api_key':
        case 'invalid_authorization_header':
            return new AppError('PROVIDER_AUTH');

        case 'missing_permissions':
        case 'insufficient_permissions':
            return new AppError('VOICE_PERMISSION');

        case 'voice_not_found':
            return new AppError('VOICE_NOT_FOUND');

        case 'model_not_found':
            return new AppError(
                'VOICE_MODEL_UNAVAILABLE',
            );

        case 'pronunciation_dictionary_not_found':
            return new AppError(
                'DICTIONARY_NOT_FOUND',
            );

        case 'max_character_limit_exceeded':
            return new AppError('VOICE_TEXT_LIMIT');

        case 'rate_limit_exceeded':
        case 'concurrent_limit_exceeded':
        case 'too_many_concurrent_requests':
        case 'system_busy':
            return new AppError('RATE_LIMIT', {
                retryAfterMs,
            });
    }

    switch (response.status) {
        case 401:
            return new AppError('PROVIDER_AUTH');

        case 402:
            return new AppError('QUOTA');

        case 403:
            return new AppError('VOICE_PERMISSION');

        case 429:
            return new AppError('LIMIT_UNKNOWN', {
                retryAfterMs,
            });

        case 408:
        case 504:
            return new AppError(
                generation
                    ? 'TIMEOUT'
                    : 'UNAVAILABLE',
                { retryAfterMs },
            );
    }

    if (response.status >= 500) {
        return new AppError(
            generation
                ? 'OUTCOME_UNKNOWN'
                : 'UNAVAILABLE',
            { retryAfterMs },
        );
    }

    return new AppError('PROVIDER_REQUEST');
}

/**
 * Execute a request under a shared cancellation
 * and timeout policy.
 *
 * The timeout remains active while consuming
 * the response body.
 */
export async function elevenLabsRequest<T>(
    path: string,

    options: RequestOptions,

    consume: (response: Response) => Promise<T>,
): Promise<T> {
    const hasBody =
        options.body !== undefined;

    const dictionaryWrite =
        options.dictionaryWrite === true;

    const generation =
        hasBody && !dictionaryWrite;

    const timeout = AbortSignal.timeout(
        generation
            ? GENERATION_TIMEOUT_MS
            : METADATA_TIMEOUT_MS,
    );

    const signal = options.signal
        ? AbortSignal.any([
            options.signal,
            timeout,
        ])
        : timeout;

    let dispatched = false;

    try {
        signal.throwIfAborted();

        const body = hasBody
            ? JSON.stringify(options.body)
            : undefined;

        dispatched = true;

        const response = await fetch(
            BASE_URL + path,

            {
                method: hasBody
                    ? 'POST'
                    : 'GET',

                signal,

                redirect: 'error',

                headers: {
                    'xi-api-key':
                        options.apiKey,

                    Accept:
                        generation ||
                            options.history === 'audio'
                            ? 'audio/mpeg'
                            : 'application/json',

                    ...(hasBody && {
                        'Content-Type':
                            'application/json',
                    }),
                },

                body,
            },
        );

        if (!response.ok) {
            if (options.history) {
                if (
                    response.status === 404 &&
                    options.history === 'audio'
                ) {
                    await response.body?.cancel();

                    throw new AppError(
                        'HISTORY_CLIP_MISSING',
                    );
                }

                if (response.status === 403) {
                    await response.body?.cancel();

                    throw new AppError(
                        'HISTORY_PERMISSION',
                    );
                }

                if (response.status === 429) {
                    await response.body?.cancel();

                    throw new AppError(
                        'RATE_LIMIT',
                        {
                            retryAfterMs:
                                getRetryDelay(
                                    response.headers,
                                ),
                        },
                    );
                }
            }

            if (dictionaryWrite) {
                if (
                    response.status >= 500 ||
                    response.status === 408
                ) {
                    throw new AppError(
                        'DICTIONARY_WRITE_UNKNOWN',
                    );
                }

                if (response.status === 422) {
                    throw new AppError(
                        'DICTIONARY_WRITE_REJECTED',
                    );
                }
            }

            const error =
                await normalizeProviderError(
                    response,

                    generation,
                );

            if (
                options.history &&
                error.code === 'VOICE_PERMISSION'
            ) {
                throw new AppError(
                    'HISTORY_PERMISSION',
                );
            }

            if (
                dictionaryWrite &&
                error.code === 'VOICE_PERMISSION'
            ) {
                throw new AppError(
                    'DICTIONARY_WRITE_PERMISSION',
                );
            }

            throw error;
        }

        const result = await consume(
            response,
        );

        signal.throwIfAborted();

        return result;
    } catch (error) {
        /**
         * Once a mutation has been dispatched,
         * transport failures and malformed success
         * responses have an uncertain outcome.
         */
        if (
            dictionaryWrite &&
            dispatched
        ) {
            if (error instanceof AppError) {
                if (
                    error.recovery === 'auto'
                ) {
                    throw new AppError(
                        'DICTIONARY_WRITE_UNKNOWN',
                    );
                }

                throw error;
            }

            throw new AppError(
                'DICTIONARY_WRITE_UNKNOWN',
            );
        }

        if (options.signal?.aborted) {
            throw new AppError(
                'SESSION_CLOSED',
            );
        }

        if (timeout.aborted) {
            throw new AppError(
                generation
                    ? 'TIMEOUT'
                    : 'UNAVAILABLE',
            );
        }

        if (error instanceof AppError) {
            throw error;
        }

        if (
            error instanceof TypeError &&
            error.cause instanceof Error &&
            'code' in error.cause &&
            error.cause.code ===
            'UND_ERR_CONNECT_TIMEOUT'
        ) {
            throw new AppError(
                'CONNECT_TIMEOUT',
            );
        }

        if (
            error instanceof z.ZodError ||
            error instanceof SyntaxError
        ) {
            throw new AppError(
                generation
                    ? 'VOICE_RESPONSE_INVALID'
                    : 'VOICE_SERVICE_ERROR',
            );
        }

        throw new AppError(
            generation
                ? 'OUTCOME_UNKNOWN'
                : 'UNAVAILABLE',
        );
    }
}