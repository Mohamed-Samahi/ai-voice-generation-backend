import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    randomUUID,
} from 'node:crypto';

import {
    CURRENT,
    guest,
    login,
    createSession,
    gemini,
    tts,
    dictionary,
} from '../helpers/app.mjs';

describe('Workflow ownership', () => {
    it('protects all private API modules', async () => {
        const client = guest();

        const paths = [
            '/api/v1/settings',

            '/api/v1/audio/voices',

            '/api/v1/audio/dictionaries',

            '/api/v1/sessions/current',
        ];

        for (const path of paths) {
            await client
                .get(path)
                .expect(401);
        }
    });

    it('rejects an unauthenticated user with a valid workflow token', async () => {
        const session = await createSession();

        await guest()
            .get(CURRENT)
            .set(
                'X-Session-Token',
                session.token,
            )
            .expect(401);
    });

    it('prevents cross-account access to every workflow operation', async () => {
        const userA = await login();

        const userB = await login();

        const session = await createSession(
            'الْحَمْدُ لِلَّهِ.',

            userA.client,
        );

        const routes = [
            ['get', ''],

            ['delete', ''],

            ['post', '/script'],

            ['post', '/audio'],

            ['get', '/audio'],

            ['get', '/audio/s0'],

            ['get', '/events'],

            ['post', '/retry'],

            ['post', '/approve'],

            ['get', '/download'],

            ['post', '/preview'],

            ['delete', '/preview'],
        ];

        for (const [method, path] of routes) {
            const request = userB.client[method](
                CURRENT + path,
            ).set(
                'X-Session-Token',
                session.token,
            );

            if (path === '/retry') {
                request.send({
                    failureId: randomUUID(),
                });
            }

            const response = await request
                .timeout({
                    response: 3_000,
                    deadline: 5_000,
                })
                .expect(404);

            expect(response.body.code)
                .toBe('SESSION_MISSING');
        }

        // The rightful owner still has access.
        await session
            .get()
            .expect(200);

        // Unauthorized attempts must cost nothing.
        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();

        expect(dictionary)
            .not.toHaveBeenCalled();
    });

    it('prevents users from assigning another owner', async () => {
        const userA = await login();

        const userB = await login();

        await userA.client
            .post('/api/v1/sessions')
            .send({
                text: 'الْحَمْدُ لِلَّهِ.',

                ownerId: userB.user.id,
            })
            .expect(422);
    });
});