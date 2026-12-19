import {
    createServer,
    get,
} from 'node:http';

import {
    once,
} from 'node:events';

import {
    describe,
    it,
    expect,
    beforeAll,
    afterAll,
    vi,
} from 'vitest';

import {
    BASE,
    CURRENT,
    db,
    login,
    guest,
    createSession,
    configureProviders,
    previewSession,
    confirmSession,
    gemini,
    tts,
} from '../helpers/app.mjs';

let server;

let origin;

beforeAll(async () => {
    const { default: app } = await import(
        '../../src/app.ts'
    );

    server = createServer(app);

    server.listen(
        0,
        '127.0.0.1',
    );

    await once(server, 'listening');

    const address = server.address();

    origin =
        `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
    if (!server) return;

    const closed = once(server, 'close');

    server.close();

    server.closeAllConnections();

    await closed;
});

async function openStream(
    cookie,
    token,
) {
    const request = get(
        `${origin}${CURRENT}/events`,

        {
            headers: {
                Cookie: cookie,

                'X-Session-Token':
                    token,

                Accept:
                    'text/event-stream',
            },
        },
    );

    const [response] = await once(
        request,
        'response',
    );

    response.setEncoding('utf8');

    const events = [];

    let buffer = '';

    let ended = false;

    response.on('data', chunk => {
        buffer += chunk;

        let boundary;

        while (
            (boundary = buffer.indexOf('\n\n'))
            !== -1
        ) {
            const frame =
                buffer.slice(0, boundary);

            buffer = buffer.slice(
                boundary + 2,
            );

            if (
                !frame ||
                frame.startsWith(':')
            ) {
                continue;
            }

            const lines = frame.split('\n');

            const event = lines.find(
                line => line.startsWith('event:'),
            );

            const data = lines.find(
                line => line.startsWith('data:'),
            );

            if (event && data) {
                events.push({
                    event:
                        event.slice(6).trim(),

                    data: JSON.parse(
                        data.slice(5).trim(),
                    ),
                });
            }
        }
    });

    response.on('end', () => {
        ended = true;
    });

    response.on('close', () => {
        ended = true;
    });

    response.on('error', () => {
        ended = true;
    });

    return {
        response,

        events,

        ended: () => ended,

        close() {
            response.destroy();

            request.destroy();
        },
    };
}

async function waitForProgress(stream) {
    await vi.waitFor(
        () => {
            expect(stream.events.length)
                .toBeGreaterThan(0);
        },

        {
            timeout: 5_000,
        },
    );
}

describe('Authenticated progress streams', () => {
    it('rejects unauthenticated and foreign SSE clients', async () => {
        const owner = await login();

        const other = await login();

        const session = await createSession(
            'الْحَمْدُ لِلَّهِ.',
            owner.client,
        );

        await guest()
            .get(`${CURRENT}/events`)
            .set(
                'X-Session-Token',
                session.token,
            )
            .expect(401);

        await other.client
            .get(`${CURRENT}/events`)
            .set(
                'X-Session-Token',
                session.token,
            )
            .expect(404);
    });

    it('reconnects with current progress without repeating paid operations', async () => {
        const owner = await login();

        await configureProviders(
            owner.client,
        );

        const script =
            'الْحَمْدُ لِلَّهِ.';

        const session = await createSession(
            script,

            owner.client,
        );

        const first = await openStream(
            owner.cookie,

            session.token,
        );

        let second;

        try {
            expect(first.response.statusCode)
                .toBe(200);

            expect(
                first.response.headers[
                'content-type'
                ],
            ).toContain('text/event-stream');

            await waitForProgress(first);

            expect(first.events[0].data.status)
                .toBe('idle');

            const preview =
                await previewSession(session);

            await confirmSession(
                session,

                preview.confirmationId,
            ).expect(200);

            await vi.waitFor(() => {
                expect(
                    first.events.some(
                        event =>
                            event.data.status ===
                            'prepared',
                    ),
                ).toBe(true);
            });

            first.close();

            second = await openStream(
                owner.cookie,

                session.token,
            );

            await waitForProgress(second);

            expect(second.events[0].data.status)
                .toBe('prepared');

            expect(
                second.events[0].data.sessionId,
            ).toBe(session.sessionId);

            const exposed = JSON.stringify(
                second.events,
            );

            expect(exposed)
                .not.toContain(session.token);

            expect(exposed)
                .not.toContain(owner.cookie);

            expect(exposed)
                .not.toContain(script);

            expect(exposed)
                .not.toContain('requestId');

            expect(gemini)
                .toHaveBeenCalledTimes(1);

            expect(tts)
                .not.toHaveBeenCalled();

            await session
                .remove()
                .expect(204);

            await vi.waitFor(() => {
                expect(second.ended())
                    .toBe(true);
            });

            expect(
                second.events.some(
                    event =>
                        event.event === 'closed',
                ),
            ).toBe(true);
        } finally {
            first.close();

            second?.close();
        }
    });

    it('keeps a valid thirty-day login stream open', async () => {
        const owner = await login();

        const session = await createSession(
            'الْحَمْدُ لِلَّهِ.',

            owner.client,
        );

        await db.collection('auth_sessions')
            .updateMany(
                {
                    userId: owner.user.id,
                },

                {
                    $set: {
                        expiresAt: new Date(
                            Date.now() +
                            30 * 86_400_000,
                        ),
                    },
                },
            );

        const stream = await openStream(
            owner.cookie,
            session.token,
        );

        try {
            await waitForProgress(stream);

            await new Promise(resolve =>
                setTimeout(resolve, 100),
            );

            expect(stream.ended())
                .toBe(false);

            await owner.client
                .post(`${BASE}/auth/logout`)
                .expect(204);

            await vi.waitFor(() => {
                expect(stream.ended())
                    .toBe(true);
            });
        } finally {
            stream.close();
        }
    });

    it('closes an active stream when authentication expires', async () => {
        const owner = await login();

        const session = await createSession(
            'الْحَمْدُ لِلَّهِ.',

            owner.client,
        );

        await db.collection('auth_sessions')
            .updateMany(
                {
                    userId: owner.user.id,
                },

                {
                    $set: {
                        expiresAt: new Date(
                            Date.now() + 2_000,
                        ),
                    },
                },
            );

        const stream = await openStream(
            owner.cookie,
            session.token,
        );

        try {
            await waitForProgress(stream);

            expect(stream.response.statusCode)
                .toBe(200);

            await vi.waitFor(
                () => {
                    expect(stream.ended())
                        .toBe(true);
                },

                {
                    timeout: 6_000,
                },
            );

            await session
                .get()
                .expect(401);

            await session
                .get('/audio')
                .expect(401);

            expect(gemini)
                .not.toHaveBeenCalled();

            expect(tts)
                .not.toHaveBeenCalled();
        } finally {
            stream.close();
        }
    });

    it('limits open streams and releases capacity after disconnection', async () => {
        const owner = await login();

        const session = await createSession(
            'الْحَمْدُ لِلَّهِ.',

            owner.client,
        );

        const streams = [];

        try {
            for (let index = 0; index < 3; index++) {
                const stream = await openStream(
                    owner.cookie,
                    session.token,
                );

                streams.push(stream);

                await waitForProgress(stream);
            }

            const blocked = await owner.client
                .get(`${CURRENT}/events`)
                .set(
                    'X-Session-Token',
                    session.token,
                )
                .expect(429);

            expect(blocked.body.code)
                .toBe('STREAM_LIMIT');

            streams[0].close();

            await vi.waitFor(async () => {
                const replacement =
                    await openStream(
                        owner.cookie,
                        session.token,
                    );

                if (
                    replacement.response.statusCode
                    !== 200
                ) {
                    replacement.close();

                    throw new Error(
                        'Stream capacity has not been released yet',
                    );
                }

                streams.push(replacement);
            }, {
                timeout: 5_000,
            });

            expect(streams.at(-1).response.statusCode)
                .toBe(200);
        } finally {
            for (const stream of streams) {
                stream.close();
            }
        }
    });
});