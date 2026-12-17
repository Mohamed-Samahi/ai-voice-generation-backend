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
function providerError(status?: number) {
    switch (status) {
        case 401:
        case 403:
            return new AppError(
                409,
                'Check the provider key and project access.',
            );

        case 404:
            return new AppError(
                409,
                'The selected model is unavailable.',
            );

        case 429:
            return new AppError(
                429,
                'Provider rate limit or quota reached.',
            );

        case 408:
        case 504:
            return new AppError(
                504,
                'AI request timed out. Check usage before retrying.',
            );

        default:
            return new AppError(
                502,
                'AI provider request failed.',
            );
    }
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
        await response.body?.cancel();

        throw providerError(response.status);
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
        throw new AppError(
            502,
            'OpenAI returned no complete result.',
        );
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
            throw new AppError(409, 'Session closed.');
        }

        if (
            timeout.aborted ||
            error instanceof OpenAI.APIConnectionTimeoutError
        ) {
            throw providerError(504);
        }

        if (error instanceof AppError) {
            throw error;
        }

        if (error instanceof OpenAI.APIError) {
            if (error.code === 'insufficient_quota') {
                throw new AppError(
                    409,
                    'OpenAI quota exhausted.',
                );
            }

            throw providerError(error.status);
        }

        throw new AppError(
            502,
            'AI response was unavailable or invalid.',
        );
    }
}