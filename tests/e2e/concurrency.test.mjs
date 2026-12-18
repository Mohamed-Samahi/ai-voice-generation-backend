import {
    describe,
    it,
    expect,
    vi,
} from 'vitest';

import {
    login,
    configureProviders,
    preparedSession,
    providerError,
    tts,
} from '../helpers/app.mjs';

describe('Multi-user workflow concurrency', () => {
    it('blocks parallel generation across sessions belonging to one user', async () => {
        const userA = await login();

        const userB = await login();

        await configureProviders(
            userA.client,
        );

        await configureProviders(
            userB.client,
        );

        const first = await preparedSession(
            'الْحَمْدُ لِلَّهِ.',

            userA.client,
        );

        const second = await preparedSession(
            'سُبْحَانَ اللَّهِ.',

            userA.client,
        );

        const independent = await preparedSession(
            'اللَّهُ أَكْبَرُ.',

            userB.client,
        );

        let release;

        const pending = new Promise(resolve => {
            release = resolve;
        });

        tts.mockImplementationOnce(
            async () => pending,
        );

        tts.mockImplementation(
            async () => providerError(
                504,
                'timeout',
            ),
        );

        const generation = first
            .post('/audio')
            .then(response => response);

        try {
            await vi.waitFor(() => {
                expect(tts)
                    .toHaveBeenCalledTimes(1);
            }, {
                timeout: 5_000,
            });

            // Another workflow owned by user A.
            const blocked = await second
                .post('/audio')
                .expect(429);

            expect(blocked.body.code)
                .toBe('USER_WORKFLOW_BUSY');

            expect(blocked.headers['retry-after'])
                .toBe('3');

            expect(blocked.body.message)
                .toMatch(/\p{Script=Arabic}/u);

            expect(tts)
                .toHaveBeenCalledTimes(1);

            // Status requests remain available.
            await first
                .get()
                .expect(200);

            // User B may independently generate.
            const other = await independent
                .post('/audio')
                .expect(504);

            expect(other.body.code)
                .toBe('TIMEOUT');

            expect(tts)
                .toHaveBeenCalledTimes(2);
        } finally {
            release(
                providerError(
                    504,
                    'timeout',
                ),
            );

            await generation;
        }

        // User A's lock must now be released.
        await second
            .post('/audio')
            .expect(504);

        expect(tts)
            .toHaveBeenCalledTimes(3);
    });
});