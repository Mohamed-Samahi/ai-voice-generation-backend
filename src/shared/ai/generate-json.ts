import { z } from 'zod';

import { llm } from '../../config/env.ts';

import {
    AppError,
    InvalidOutputError,
} from '../errors/app-error.ts';

const timeoutMs = 60_000;

type JsonRequest<T extends z.ZodObject> = {
    apiKey: string;

    instructions: string;

    input: string;

    schema: T;
    normalize?: (output: unknown) => unknown;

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
            'x-goog-api-key': request.apiKey,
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

    const raw: unknown = await response.json();

    const result = geminiResult.safeParse(raw);

    if (!result.success) {
        const candidate: unknown =
            raw &&
                typeof raw === 'object' &&
                'candidates' in raw &&
                Array.isArray(raw.candidates)
                ? raw.candidates[0]
                : undefined;

        const finishReason =
            candidate &&
                typeof candidate === 'object' &&
                'finishReason' in candidate
                ? candidate.finishReason
                : undefined;

        if (finishReason === 'MAX_TOKENS') {
            throw new InvalidOutputError(
                'GEMINI_MAX_TOKENS',
            );
        }

        if (finishReason === 'SAFETY') {
            throw new InvalidOutputError(
                'GEMINI_SAFETY',
            );
        }

        throw new InvalidOutputError(
            'GEMINI_RESPONSE_INVALID',
        );
    }

    const text = result.data.candidates[0].content.parts
        .filter(part => !part.thought)
        .map(part => part.text ?? '')
        .join('')
        .trim();

    if (!text) {
        throw new InvalidOutputError(
            'GEMINI_EMPTY_OUTPUT',
        );
    }

    return text;
}

/**
 * Gemini adapter.
 *
 * The application supplies the authenticated
 * owner's credentials for every invocation.
 *
 * No shared LLM credentials are retained.
 */
export async function generateJson<
    T extends z.ZodObject,
>(
    request: JsonRequest<T>,
): Promise<z.output<T>> {
    const timeout = AbortSignal.timeout(
        timeoutMs,
    );

    const signal = AbortSignal.any([
        request.signal,
        timeout,
    ]);

    try {
        signal.throwIfAborted();

        const text = await askGemini(
            request,
            signal,
        );

        signal.throwIfAborted();

        const output: unknown = JSON.parse(text);
        return request.schema.parse(request.normalize ? request.normalize(output) : output);
    } catch (error) {
        if (request.signal.aborted) {
            throw new AppError(
                'SESSION_CLOSED',
            );
        }

        if (timeout.aborted) {
            throw new AppError('TIMEOUT');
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

        if (error instanceof SyntaxError) {
            throw new InvalidOutputError(
                'GEMINI_INVALID_JSON',
            );
        }

        if (error instanceof z.ZodError) {
            throw new InvalidOutputError(
                'GEMINI_SCHEMA_MISMATCH',
            );
        }

        throw new AppError(
            'OUTCOME_UNKNOWN',
        );
    }
}
