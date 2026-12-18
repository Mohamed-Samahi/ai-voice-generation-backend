import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    preparedSession,
    createSession,
    gemini,
    geminiResponse,
    providerError,
    tts,
    previewSession,
    confirmSession,
} from '../helpers/app.mjs';

describe('Provider failure handling', () => {
    it('does not automatically retry an exhausted quota', async () => {
        const session = await preparedSession();

        tts.mockImplementation(
            async () => providerError(
                401,
                'quota_exceeded',
            ),
        );

        const response = await session
            .post('/audio')
            .expect(409);

        expect(response.body.code)
            .toBe('QUOTA');

        expect(response.body.failure.recovery)
            .toBe('fix');

        expect(tts)
            .toHaveBeenCalledTimes(1);
    });

    it('does not expose raw provider messages', async () => {
        const session = await preparedSession();

        tts.mockImplementation(
            async () => providerError(
                401,
                'invalid_api_key',
            ),
        );

        const response = await session
            .post('/audio');

        expect(response.body.code)
            .toBe('PROVIDER_AUTH');

        expect(response.body.message)
            .toMatch(/\p{Script=Arabic}/u);

        expect(
            JSON.stringify(response.body),
        ).not.toContain(
            'Sensitive English provider message',
        );

        expect(tts)
            .toHaveBeenCalledTimes(1);
    });

    it('requires explicit usage confirmation after a timeout', async () => {
        const session = await preparedSession();

        tts.mockImplementation(
            async () => providerError(
                504,
                'timeout',
            ),
        );

        const response = await session
            .post('/audio')
            .expect(504);

        expect(response.body.code)
            .toBe('TIMEOUT');

        expect(response.body.failure.recovery)
            .toBe('review');

        const failureId =
            response.body.failure.id;

        expect(tts)
            .toHaveBeenCalledTimes(1);

        const directRetry = await session
            .post('/audio')
            .expect(409);

        expect(directRetry.body.code)
            .toBe('RETRY_REQUIRED');

        const unsafeRetry = await session
            .post('/retry')
            .send({ failureId })
            .expect(409);

        expect(unsafeRetry.body.code)
            .toBe('REVIEW_REQUIRED');

        expect(tts)
            .toHaveBeenCalledTimes(1);
    });

    it('does not automatically repeat an ambiguous server failure', async () => {
        const session = await preparedSession();

        tts.mockImplementation(
            async () => providerError(
                500,
                'internal_server_error',
            ),
        );

        const response = await session
            .post('/audio');

        expect(response.body.code)
            .toBe('OUTCOME_UNKNOWN');

        expect(response.body.failure.recovery)
            .toBe('review');

        expect(tts)
            .toHaveBeenCalledTimes(1);
    });

    it('rejects successful responses containing invalid audio', async () => {
        const session = await preparedSession();

        tts.mockImplementation(
            async () => new Response(
                JSON.stringify({
                    error: 'Invalid response',
                }),
                {
                    status: 200,

                    headers: {
                        'Content-Type':
                            'application/json',

                        'request-id': 'r1',
                    },
                },
            ),
        );

        const response = await session
            .post('/audio')
            .expect(502);

        expect(response.body.code)
            .toBe('VOICE_RESPONSE_INVALID');

        expect(tts)
            .toHaveBeenCalledTimes(1);
    });

    it('rejects Gemini hallucinated word references', async () => {
        const session = await createSession();

        gemini.mockImplementation(
            async () => geminiResponse([
                {
                    wordId: 'w0',
                    tag: 'calm',
                },
                {
                    wordId: 'w999',
                    tag: 'serious',
                },
            ]),
        );

        const preview = await previewSession(
            session,
        );

        const response = await confirmSession(
            session,

            preview.confirmationId,
        ).expect(502);

        expect(response.body.code)
            .toBe('INVALID_OUTPUT');

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('limits automatic retries for temporary rate limits', async () => {
        const session = await preparedSession();

        tts.mockImplementation(
            async () => providerError(
                429,
                'rate_limit_exceeded',
            ),
        );

        const response = await session
            .post('/audio');

        expect(response.body.code)
            .toBe('RATE_LIMIT');

        expect(tts)
            .toHaveBeenCalledTimes(3);
    });
});