import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import { z } from 'zod';

import { llm } from '../../config/env.ts';
import { AppError } from '../errors/app-error.ts';

const timeoutMs = 60_000;

const openai = llm.provider === 'openai'
    ? new OpenAI({
        apiKey: llm.apiKey,
        timeout: timeoutMs,
        maxRetries: 0,
        logLevel: 'off',
    })
    : null;

type JsonRequest<T extends z.ZodObject> = {
    instructions: string;
    input: string;
    schema: T;
    signal: AbortSignal;
};

const geminiResult = z.object({
    candidates: z.array(z.object({
        finishReason: z.literal('STOP'),

        content: z.object({
            parts: z.array(z.object({
                text: z.string().optional(),
                thought: z.boolean().optional(),
            })),
        }),
    })).min(1),
});

/**
 * Normalize provider errors into application-level errors.
 * Never expose raw provider responses or credentials.
 */
/**
 * Read provider-specified retry delays.
 * Supports seconds and HTTP date formats.
 */
function retryAfter(headers?: Headers): number {
    const value = headers?.get('retry-after');

    if (!value) return 0;

    const ms = /^\d+$/.test(value)
        ? Number(value) * 1000
        : Date.parse(value) - Date.now();

    return Number.isFinite(ms) && ms > 0
        ? ms
        : 0;
}

/**
 * Only explicit transient rejection signals
 * are eligible for automatic retries.
 */
function providerError(
    status?: number,
    reason = '',
    wait = 0,
): AppError {
    const options = {
        retryAfterMs: wait,
    };

    if (
        /insufficient_quota|billing|perday|per_day|permonth|quota_exceeded|credit/i.test(
            reason,
        )
    ) {
        return new AppError('QUOTA', options);
    }

    if (
        status === 401 ||
        status === 403 ||
        /api_key_invalid/i.test(reason)
    ) {
        return new AppError('PROVIDER_AUTH');
    }

    if (status === 404) {
        return new AppError('MODEL_MISSING');
    }

    if (status === 408 || status === 504) {
        return new AppError('TIMEOUT');
    }

    if (status === 429) {
        const temporary =
            /rate_limit_exceeded|rate_limit_exhausted|perminute|persecond/i.test(
                reason,
            );

        return new AppError(
            temporary
                ? 'RATE_LIMIT'
                : 'LIMIT_UNKNOWN',
            options,
        );
    }

    if (
        status === 503 &&
        /unavailable|overloaded/i.test(reason)
    ) {
        return new AppError(
            'UNAVAILABLE',
            options,
        );
    }

    if (!status || status >= 500) {
        return new AppError('OUTCOME_UNKNOWN');
    }

    return new AppError('PROVIDER_REQUEST');
}

const googleError = z.object({
    error: z.object({
        status: z.string().optional(),

        details: z.array(
            z.object({
                reason: z.string().optional(),

                retryDelay: z.string().optional(),

                violations: z.array(
                    z.object({
                        quotaId: z.string().optional(),

                        quotaValue: z.union([
                            z.string(),
                            z.number(),
                        ]).optional(),
                    }),
                ).optional(),
            }),
        ).optional(),
    }),
});

async function geminiError(
    response: Response,
): Promise<AppError> {
    const parsed = googleError.safeParse(
        await response.json().catch(() => null),
    );

    const body = parsed.data?.error;

    const reasons = [body?.status];

    let wait = retryAfter(response.headers);

    for (const detail of body?.details ?? []) {
        reasons.push(detail.reason);

        if (
            detail.retryDelay &&
            /^\d+(\.\d+)?s$/.test(detail.retryDelay)
        ) {
            const ms = Math.ceil(
                parseFloat(detail.retryDelay) * 1000,
            );

            if (Number.isFinite(ms)) {
                wait = Math.max(wait, ms);
            }
        }

        for (const violation of detail.violations ?? []) {
            if (String(violation.quotaValue) === '0') {
                return new AppError('QUOTA');
            }

            reasons.push(violation.quotaId);
        }
    }

    return providerError(
        response.status,
        reasons.join(' '),
        wait,
    );
}

/**
 * Gemini adapter.
 * Uses the native Node.js fetch API.
 */
async function askGemini<T extends z.ZodObject>(
    request: JsonRequest<T>,
    signal: AbortSignal,
): Promise<string> {
    const url =
        `https://generativelanguage.googleapis.com/v1beta/models/${llm.model}:generateContent`;

    const response = await fetch(url, {
        method: 'POST',
        signal,
        redirect: 'error',

        headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': llm.apiKey,
        },

        body: JSON.stringify({
            systemInstruction: {
                parts: [{ text: request.instructions }],
            },

            contents: [{
                role: 'user',
                parts: [{ text: request.input }],
            }],

            generationConfig: {
                responseMimeType: 'application/json',
                responseJsonSchema: z.toJSONSchema(
                    request.schema,
                ),
            },
        }),
    });

    if (!response.ok) {
        throw await geminiError(response);
    }

    const result = geminiResult.parse(
        await response.json(),
    );

    return result.candidates[0].content.parts
        .filter(part => !part.thought)
        .map(part => part.text ?? '')
        .join('');
}

/**
 * OpenAI adapter.
 * Uses the official OpenAI SDK.
 */
async function askOpenAI<T extends z.ZodObject>(
    client: OpenAI,
    request: JsonRequest<T>,
    signal: AbortSignal,
): Promise<string> {
    const response = await client.responses.create({
        model: llm.model,
        store: false,

        instructions: request.instructions,
        input: request.input,

        text: {
            format: zodTextFormat(
                request.schema,
                'result',
            ),
        },
    }, { signal });

    if (
        response.status !== 'completed' ||
        !response.output_text
    ) {
        throw new AppError('INVALID_OUTPUT');
    }

    return response.output_text;
}

/**
 * Adapter Pattern
 *
 * Exposes a unified interface for structured AI generation.
 *
 * Application services remain independent of provider-specific
 * SDKs, request structures and response formats.
 *
 * Both providers share the same runtime validation,
 * cancellation and error-handling policies.
 */
export async function generateJson<T extends z.ZodObject>(
    request: JsonRequest<T>,
): Promise<z.output<T>> {
    const timeout = AbortSignal.timeout(timeoutMs);

    const signal = AbortSignal.any([
        request.signal,
        timeout,
    ]);

    try {
        signal.throwIfAborted();

        const text = openai
            ? await askOpenAI(openai, request, signal)
            : await askGemini(request, signal);

        signal.throwIfAborted();

        return request.schema.parse(JSON.parse(text));
    } catch (error) {
        if (request.signal.aborted) {
            throw new AppError('SESSION_CLOSED');
        }

        if (
            timeout.aborted ||
            error instanceof OpenAI.APIConnectionTimeoutError
        ) {
            throw new AppError('TIMEOUT');
        }

        if (error instanceof AppError) {
            throw error;
        }

        // Connection establishment failed before
        // the request could be transmitted.
        if (
            error instanceof TypeError &&
            error.cause instanceof Error &&
            'code' in error.cause &&
            error.cause.code === 'UND_ERR_CONNECT_TIMEOUT'
        ) {
            throw new AppError('CONNECT_TIMEOUT');
        }

        if (error instanceof OpenAI.APIError) {
            throw providerError(
                error.status,
                error.code ?? '',
                retryAfter(error.headers),
            );
        }

        if (
            error instanceof z.ZodError ||
            error instanceof SyntaxError
        ) {
            throw new AppError('INVALID_OUTPUT');
        }

        throw new AppError('OUTCOME_UNKNOWN');
    }
}