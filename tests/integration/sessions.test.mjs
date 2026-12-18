import {
    describe,
    it,
    expect,
    vi,
} from 'vitest';

import {
    api,
    BASE,
    CURRENT,
    createSession,
    preparedSession,
    gemini,
    tts,
    previewSession,
    confirmSession,
} from '../helpers/app.mjs';

describe('Session lifecycle', () => {
    it('rejects non-Arabic scripts before calling Gemini', async () => {
        const response = await api
            .post(`${BASE}/sessions`)
            .send({
                text: 'Hello world',
            })
            .expect(422);

        expect(response.body.message)
            .toMatch(/\p{Script=Arabic}/u);

        expect(gemini).not.toHaveBeenCalled();
    });

    it('rejects requests without a session token', async () => {
        const response = await api
            .get(CURRENT)
            .expect(401);

        expect(response.body.code)
            .toBe('TOKEN_REQUIRED');
    });

    it('isolates independent sessions', async () => {
        const first = await createSession(
            'الْحَمْدُ لِلَّهِ.',
        );

        const second = await createSession(
            'سُبْحَانَ اللَّهِ.',
        );

        expect(first.token)
            .not.toBe(second.token);

        const preview = await previewSession(
            first,
        );

        await confirmSession(
            first,

            preview.confirmationId,
        ).expect(200);

        const firstState = await first
            .get()
            .expect(200);

        const secondState = await second
            .get()
            .expect(200);

        expect(firstState.body.totalSentences)
            .toBeGreaterThan(0);

        expect(secondState.body.totalSentences)
            .toBe(0);
    });

    it('rejects generation before script preparation', async () => {
        const session = await createSession();

        const response = await session
            .post('/audio')
            .expect(409);

        expect(response.body.code)
            .toBe('NO_SCRIPT');

        expect(tts).not.toHaveBeenCalled();
    });

    it('reuses prepared scripts without calling Gemini twice', async () => {
        const session = await createSession();

        const preview = await previewSession(
            session,
        );

        const first = await confirmSession(
            session,

            preview.confirmationId,
        ).expect(200);

        const second = await confirmSession(
            session,

            preview.confirmationId,
        ).expect(200);

        expect(second.body.generatedScript)
            .toBe(first.body.generatedScript);

        expect(gemini)
            .toHaveBeenCalledTimes(1);
    });

    it('prevents concurrent generation requests', async () => {
        const session = await preparedSession();

        let release;

        const pending = new Promise(resolve => {
            release = resolve;
        });

        tts.mockImplementationOnce(
            async () => pending,
        );

        const firstRequest = session
            .post('/audio')
            .then(response => response);

        try {
            await vi.waitFor(() => {
                expect(tts)
                    .toHaveBeenCalledTimes(1);
            });

            const duplicate = await session
                .post('/audio')
                .expect(409);

            expect(duplicate.body.code)
                .toBe('BUSY');

            expect(tts)
                .toHaveBeenCalledTimes(1);
        } finally {
            release(
                new Response(null, {
                    status: 504,
                }),
            );

            await firstRequest;
        }
    });

    it('invalidates deleted sessions immediately', async () => {
        const session = await createSession();

        await session
            .remove()
            .expect(204);

        const response = await session
            .get()
            .expect(404);

        expect(response.body.code)
            .toBe('SESSION_MISSING');
    });

    it('cancels generation when the session is deleted', async () => {
        const session = await preparedSession(
            'الْحَمْدُ لِلَّهِ.\nسُبْحَانَ اللَّهِ.',
        );

        let receivedSignal;

        tts.mockImplementationOnce(
            async (_body, options) => {
                receivedSignal = options.signal;

                return new Promise(
                    (_resolve, reject) => {
                        receivedSignal.addEventListener(
                            'abort',
                            () => reject(
                                receivedSignal.reason,
                            ),
                            { once: true },
                        );
                    },
                );
            },
        );

        const generation = session
            .post('/audio')
            .then(response => response);

        await vi.waitFor(() => {
            expect(receivedSignal)
                .toBeDefined();
        });

        await session
            .remove()
            .expect(204);

        const result = await generation;

        expect(receivedSignal.aborted)
            .toBe(true);

        expect(result.status)
            .toBe(409);

        expect(result.body.code)
            .toBe('SESSION_CLOSED');

        expect(tts)
            .toHaveBeenCalledTimes(1);
    });
});