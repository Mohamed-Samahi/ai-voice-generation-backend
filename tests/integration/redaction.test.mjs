import {
    describe,
    it,
    expect,
    vi,
} from 'vitest';

import {
    BASE,
    login,
    configureProviders,
    preparedSession,
    providerError,
    tts,
} from '../helpers/app.mjs';

describe('Sensitive information redaction', () => {
    it('keeps credentials, session tokens and scripts outside application logs', async () => {
        const { logger } = await import(
            '../../src/shared/logger/logger.ts'
        );

        const spies = [
            vi.spyOn(logger, 'info'),

            vi.spyOn(logger, 'warn'),

            vi.spyOn(logger, 'error'),

            vi.spyOn(logger, 'http'),
        ];

        const geminiKey =
            'private-gemini-secret-abc123';

        const elevenLabsKey =
            'private-elevenlabs-secret-xyz456';

        const script =
            'هَذَا نَصٌّ سِرِّيٌّ لِلاخْتِبَارِ.';

        try {
            const owner = await login();

            await configureProviders(
                owner.client,

                {
                    geminiKey,

                    elevenLabsKey,
                },
            );

            const session =
                await preparedSession(
                    script,

                    owner.client,
                );

            tts.mockImplementationOnce(
                async () =>
                    providerError(
                        504,
                        'timeout',
                    ),
            );

            const failure = await session
                .post('/audio')
                .expect(504);

            const state = await session
                .get()
                .expect(200);

            const settings = await owner.client
                .get(`${BASE}/settings`)
                .expect(200);

            expect(failure.body.message)
                .toMatch(/\p{Script=Arabic}/u);

            expect(failure.body.code)
                .toBe('TIMEOUT');

            const publicResponses =
                JSON.stringify([
                    failure.body,

                    state.body,

                    settings.body,
                ]);

            const logs = JSON.stringify(
                spies.flatMap(
                    spy => spy.mock.calls,
                ),
            );

            const rawCookie =
                owner.cookie.split('=')[1];

            const secrets = [
                geminiKey,

                elevenLabsKey,

                session.token,

                rawCookie,

                script,

                'Sensitive English provider message',
            ];

            for (const secret of secrets) {
                expect(publicResponses)
                    .not.toContain(secret);

                expect(logs)
                    .not.toContain(secret);
            }

            expect(settings.body.geminiApiKey)
                .toBe('********c123');

            expect(settings.body.elevenLabsApiKey)
                .toBe('********z456');

            expect(failure.body)
                .not.toHaveProperty('stack');

            expect(failure.body)
                .not.toHaveProperty('cause');

            expect(state.body)
                .not.toHaveProperty('speechConfig');

            expect(state.body)
                .not.toHaveProperty('originalText');

            expect(state.body)
                .not.toHaveProperty('sentences');

            expect(
                failure.headers['x-request-id'],
            ).toBeTruthy();

            expect(spies[3])
                .toHaveBeenCalled();
        } finally {
            for (const spy of spies) {
                spy.mockRestore();
            }
        }
    });
});