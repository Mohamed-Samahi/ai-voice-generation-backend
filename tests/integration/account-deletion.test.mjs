import {
    describe,
    it,
    expect,
    vi,
} from 'vitest';

import {
    api,
    db,
    BASE,
    login,
    currentUserId,
    preparedSession,
    configureProviders,
    tts,
} from '../helpers/app.mjs';

const endpoint =
    `${BASE}/settings/account`;

describe('Account deletion', () => {
    it('requires explicit confirmation', async () => {
        await api
            .delete(endpoint)
            .send({})
            .expect(422);

        await api
            .get(`${BASE}/auth/me`)
            .expect(200);
    });

    it('requires recent authentication', async () => {
        await db
            .collection('auth_sessions')
            .updateMany(
                {
                    userId: currentUserId,
                },

                {
                    $set: {
                        createdAt: new Date(
                            Date.now() -
                            10 * 60 * 1000,
                        ),
                    },
                },
            );

        const response = await api
            .delete(endpoint)
            .send({
                confirmation: 'DELETE',
            })
            .expect(403);

        expect(response.body.code)
            .toBe('REAUTH_REQUIRED');
    });

    it('removes all application data belonging to the account', async () => {
        await db.collection('recordings')
            .insertOne({
                _id: crypto.randomUUID(),

                ownerId: currentUserId,

                title: 'Test recording',

                createdAt: new Date(),

                historyItemIds: [
                    'history-1',
                ],
            });

        await api
            .delete(endpoint)
            .send({
                confirmation: 'DELETE',
            })
            .expect(204);

        const checks = await Promise.all([
            db.collection('users')
                .countDocuments({
                    _id: currentUserId,
                }),

            db.collection('user_settings')
                .countDocuments({
                    _id: currentUserId,
                }),

            db.collection('auth_sessions')
                .countDocuments({
                    userId: currentUserId,
                }),

            db.collection('recordings')
                .countDocuments({
                    ownerId: currentUserId,
                }),
        ]);

        expect(checks).toEqual([
            0,
            0,
            0,
            0,
        ]);

        await api
            .get(`${BASE}/auth/me`)
            .expect(401);
    });

    it('invalidates other authenticated devices', async () => {
        const otherDevice = await login(
            currentUserId,
        );

        await api
            .delete(endpoint)
            .send({
                confirmation: 'DELETE',
            })
            .expect(204);

        await otherDevice.client
            .get(`${BASE}/auth/me`)
            .expect(401);
    });

    it('preserves other users and external provider resources', async () => {
        const other = await login();

        await configureProviders(
            other.client,
        );

        globalThis.fetch.mockClear();

        await api
            .delete(endpoint)
            .send({
                confirmation: 'DELETE',
            })
            .expect(204);

        const response =
            await other.client
                .get(`${BASE}/settings`)
                .expect(200);

        expect(
            response.body.onboarding
                .readyForGeneration,
        ).toBe(true);

        expect(globalThis.fetch)
            .not.toHaveBeenCalled();
    });

    it('aborts active generation during account deletion', async () => {
        const session =
            await preparedSession();

        let receivedSignal;

        tts.mockImplementationOnce(
            async (_body, options) => {
                receivedSignal =
                    options.signal;

                return new Promise(
                    (_resolve, reject) => {
                        receivedSignal
                            .addEventListener(
                                'abort',

                                () => reject(
                                    receivedSignal
                                        .reason,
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
        }, {
            timeout: 5_000,
        });

        await api
            .delete(endpoint)
            .send({
                confirmation: 'DELETE',
            })
            .expect(204);

        const result = await generation;

        expect(receivedSignal.aborted)
            .toBe(true);

        expect(result.body.code)
            .toBe('SESSION_CLOSED');

        expect(tts)
            .toHaveBeenCalledTimes(1);

        await session
            .get()
            .expect(401);
    });
});