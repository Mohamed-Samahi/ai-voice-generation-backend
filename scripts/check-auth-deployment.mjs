import express from 'express';

import assert from 'node:assert/strict';

import {
    randomUUID,
} from 'node:crypto';

const {
    DEPLOYMENT_URL,
    FRONTEND_ORIGIN,
    GOOGLE_CLIENT_ID,
} = process.env;

if (
    !DEPLOYMENT_URL ||
    !FRONTEND_ORIGIN ||
    !GOOGLE_CLIENT_ID
) {
    throw new Error(
        'Missing deployment or Google configuration.',
    );
}

const api = new URL(DEPLOYMENT_URL);

assert.equal(api.protocol, 'https:');

assert.match(
    GOOGLE_CLIENT_ID,
    /^[a-zA-Z0-9.-]+\.apps\.googleusercontent\.com$/,
);

const app = express();

const localOrigin =
    'http://localhost:3001';

const testId = randomUUID();

let running = false;

app.disable('x-powered-by');

app.use((req, res, next) => {
    if (req.get('host') !== 'localhost:3001') {
        res.sendStatus(403);

        return;
    }

    res.set('Cache-Control', 'no-store');

    next();
});

app.use(express.json({
    limit: '16kb',
}));

app.get('/', (_req, res) => {
    res.set(
        'Referrer-Policy',
        'no-referrer-when-downgrade',
    );

    res.set(
        'X-Frame-Options',
        'DENY',
    );

    res.type('html').send(`
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8" />
            <title>Backend acceptance test</title>
        </head>

        <body>
            <h2>Voice Generation API</h2>

            <p id="status">
                Sign in to start automated testing.
            </p>

            <div id="google-button"></div>

            <script>
                async function handleLogin(response) {
                    const status =
                        document.getElementById('status');

                    status.textContent =
                        'Running automated checks...';

                    try {
                        const result = await fetch('/run', {
                            method: 'POST',

                            headers: {
                                'Content-Type':
                                    'application/json',

                                'X-Test-ID':
                                    '${testId}',
                            },

                            body: JSON.stringify({
                                credential:
                                    response.credential,
                            }),
                        });

                        status.textContent =
                            result.ok
                                ? 'All checks passed. You can close this page.'
                                : 'A check failed. See your terminal.';
                    } catch {
                        status.textContent =
                            'Test interrupted. See your terminal.';
                    }
                }

                function initializeGoogle() {
                    google.accounts.id.initialize({
                        client_id: '${GOOGLE_CLIENT_ID}',

                        callback: handleLogin,
                    });

                    google.accounts.id.renderButton(
                        document.getElementById(
                            'google-button'
                        ),

                        {
                            theme: 'outline',
                            size: 'large',
                        }
                    );
                }
            </script>

            <script
                src="https://accounts.google.com/gsi/client"
                onload="initializeGoogle()"
                async
                defer>
            </script>
        </body>
        </html>
    `);
});

async function runAcceptance(credential) {
    let cookie;

    let sessionToken;

    async function send(
        path,
        {
            method = 'GET',
            body,
            token = sessionToken,
            headers = {},
        } = {},
    ) {
        return fetch(
            new URL(`/api/v1${path}`, api),

            {
                method,

                redirect: 'error',

                signal:
                    AbortSignal.timeout(20_000),

                headers: {
                    Origin: FRONTEND_ORIGIN,

                    'X-App-Request': '1',

                    ...(cookie && {
                        Cookie: cookie,
                    }),

                    ...(token && {
                        'X-Session-Token': token,
                    }),

                    ...(body !== undefined && {
                        'Content-Type':
                            'application/json',
                    }),

                    ...headers,
                },

                body:
                    body !== undefined
                        ? JSON.stringify(body)
                        : undefined,
            },
        );
    }

    async function expectStatus(
        response,
        expected,
        operation,
    ) {
        if (response.status !== expected) {
            const error = await response
                .json()
                .catch(() => ({}));

            throw new Error(
                `${operation} failed: ` +
                `HTTP ${response.status} ` +
                `${error.code ?? ''}`,
            );
        }
    }

    async function readProgress(sessionId) {
        const response = await send(
            '/sessions/current/events',

            {
                headers: {
                    Accept: 'text/event-stream',

                    'Accept-Encoding': 'identity',
                },
            },
        );

        await expectStatus(
            response,
            200,
            'Progress stream',
        );

        assert.ok(
            response.headers.get('content-type')
                ?.includes('text/event-stream'),
        );

        const reader =
            response.body.getReader();

        const decoder = new TextDecoder();

        let buffer = '';

        try {
            while (!buffer.includes('\n\n')) {
                const { done, value } =
                    await reader.read();

                assert.equal(done, false);

                buffer += decoder.decode(
                    value,
                    { stream: true },
                );

                assert.ok(buffer.length < 65_536);
            }

            const frame = buffer
                .split('\n\n')[0];

            const data = frame
                .split('\n')
                .find(line =>
                    line.startsWith('data:'),
                );

            assert.ok(data);

            const progress = JSON.parse(
                data.slice(5).trim(),
            );

            assert.equal(
                progress.sessionId,
                sessionId,
            );

            assert.equal(
                progress.status,
                'idle',
            );

            assert.ok(
                !frame.includes(sessionToken),
            );

            assert.ok(
                !frame.includes(cookie),
            );
        } finally {
            await reader.cancel();
        }
    }

    try {
        console.log('Checking Google authentication...');

        const login = await send(
            '/auth/google',

            {
                method: 'POST',

                body: { credential },
            },
        );

        await expectStatus(
            login,
            200,
            'Google authentication',
        );

        const account = await login.json();

        assert.ok(account.user?.id);

        console.log('✓ Google identity verified');

        const setCookie = login.headers
            .getSetCookie()
            .find(value =>
                value.startsWith(
                    '__Host-voice_session=',
                ),
            );

        assert.ok(
            setCookie,
            'Missing production authentication cookie',
        );

        cookie = setCookie.split(';')[0];

        assert.ok(
            /;\s*HttpOnly/i.test(setCookie),
        );

        assert.ok(
            /;\s*Secure/i.test(setCookie),
        );

        assert.ok(
            /;\s*SameSite=Lax/i.test(setCookie),
        );

        assert.ok(
            /;\s*Path=\/(?:;|$)/i.test(setCookie),
        );

        console.log('✓ Secure authentication cookie');

        const me = await send('/auth/me');

        await expectStatus(
            me,
            200,
            'Authenticated profile',
        );

        const profile = await me.json();

        assert.equal(
            profile.user.id,
            account.user.id,
        );

        console.log('✓ Login session persistence');

        const settings = await send('/settings');

        await expectStatus(
            settings,
            200,
            'Personal settings',
        );

        const preferences =
            await settings.json();

        assert.ok(preferences.onboarding);

        for (const field of [
            'geminiApiKey',
            'elevenLabsApiKey',
        ]) {
            const value = preferences[field];

            assert.ok(
                value === null ||
                /^\*{8}.{4}$/.test(value),
                'Provider credential masking failed',
            );
        }

        console.log('✓ Personal settings and masking');

        const history = await send('/recordings');

        await expectStatus(
            history,
            200,
            'Recording history',
        );

        const recordings = await history.json();

        assert.ok(
            Array.isArray(recordings.items),
        );

        for (const item of recordings.items) {
            assert.ok(
                !Object.hasOwn(
                    item,
                    'historyItemIds',
                ),
            );

            assert.ok(
                !Object.hasOwn(
                    item,
                    'ownerId',
                ),
            );
        }

        console.log('✓ Private recording history');

        const created = await send(
            '/sessions',

            {
                method: 'POST',

                body: {
                    text:
                        'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ.',
                },
            },
        );

        await expectStatus(
            created,
            201,
            'Workflow creation',
        );

        const session = await created.json();

        sessionToken = session.sessionToken;

        assert.ok(sessionToken);

        assert.equal(session.status, 'idle');

        console.log('✓ Workflow creation');

        const current = await send(
            '/sessions/current',
        );

        await expectStatus(
            current,
            200,
            'Workflow retrieval',
        );

        const state = await current.json();

        assert.equal(
            state.sessionId,
            session.sessionId,
        );

        assert.ok(
            !Object.hasOwn(
                state,
                'sessionToken',
            ),
        );

        console.log('✓ Authenticated workflow access');

        const missingToken = await send(
            '/sessions/current',

            { token: null },
        );

        await expectStatus(
            missingToken,
            401,
            'Missing workflow token protection',
        );

        console.log('✓ Workflow token protection');

        await readProgress(
            session.sessionId,
        );

        console.log('✓ Production SSE streaming');

        await readProgress(
            session.sessionId,
        );

        console.log('✓ SSE reconnection');

        const prematureDownload = await send(
            '/sessions/current/download',
        );

        await expectStatus(
            prematureDownload,
            409,
            'Premature download protection',
        );

        const downloadError =
            await prematureDownload.json();

        assert.equal(
            downloadError.code,
            'APPROVAL_REQUIRED',
        );

        assert.match(
            downloadError.message,
            /\p{Script=Arabic}/u,
        );

        console.log('✓ Approval and Arabic errors');

        const deleted = await send(
            '/sessions/current',

            { method: 'DELETE' },
        );

        await expectStatus(
            deleted,
            204,
            'Workflow deletion',
        );

        const removed = await send(
            '/sessions/current',
        );

        await expectStatus(
            removed,
            404,
            'Deleted workflow protection',
        );

        sessionToken = undefined;

        console.log('✓ Workflow cleanup');

        const logout = await send(
            '/auth/logout',

            { method: 'POST' },
        );

        await expectStatus(
            logout,
            204,
            'Logout',
        );

        const expired = await send(
            '/auth/me',
        );

        await expectStatus(
            expired,
            401,
            'Revoked cookie protection',
        );

        cookie = undefined;

        console.log('✓ Logout and cookie revocation');

        console.log('');
        console.log(
            'Authenticated deployment tests passed.',
        );
    } finally {
        if (sessionToken && cookie) {
            await send(
                '/sessions/current',

                { method: 'DELETE' },
            ).catch(() => { });
        }

        if (cookie) {
            await send(
                '/auth/logout',

                { method: 'POST' },
            ).catch(() => { });
        }
    }
}

app.post('/run', async (req, res) => {
    if (
        req.get('Origin') !== localOrigin ||
        req.get('X-Test-ID') !== testId
    ) {
        res.sendStatus(403);

        return;
    }

    if (running) {
        res.sendStatus(409);

        return;
    }

    const credential = req.body?.credential;

    if (
        typeof credential !== 'string' ||
        credential.length < 20 ||
        credential.length > 8192
    ) {
        res.sendStatus(400);

        return;
    }

    running = true;

    try {
        await runAcceptance(credential);

        res.sendStatus(200);
    } catch (error) {
        console.error(
            'Acceptance test failed:',
            error.message,
        );

        process.exitCode = 1;

        res.sendStatus(500);
    } finally {
        server.close();
    }
});

const server = app.listen(
    3001,

    '127.0.0.1',

    () => {
        console.log('');
        console.log(
            'Open http://localhost:3001',
        );

        console.log(
            'Sign in with Google to begin.',
        );

        console.log('');
    },
);

const expiration = setTimeout(() => {
    if (!running) {
        console.log('Authentication test expired.');

        server.close();
    }
}, 300_000);

expiration.unref();