import assert from 'node:assert/strict';

const baseUrl = process.env.DEPLOYMENT_URL;

const frontendOrigin =
    process.env.FRONTEND_ORIGIN;

if (!baseUrl || !frontendOrigin) {
    throw new Error(
        'DEPLOYMENT_URL and FRONTEND_ORIGIN are required.',
    );
}

const api = new URL(baseUrl);

const frontend = new URL(frontendOrigin);

assert.equal(api.protocol, 'https:');

assert.equal(frontend.protocol, 'https:');

async function send(
    path,
    {
        method = 'GET',
        origin = frontend.origin,
        body,
        headers = {},
    } = {},
) {
    return fetch(
        new URL(`/api/v1${path}`, api),

        {
            method,

            redirect: 'error',

            signal:
                AbortSignal.timeout(15_000),

            headers: {
                Origin: origin,

                'X-App-Request': '1',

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

async function expectArabicError(
    response,
    status,
    code,
) {
    assert.equal(response.status, status);

    const body = await response.json();

    assert.equal(body.code, code);

    assert.match(
        body.message,

        /\p{Script=Arabic}/u,
    );

    assert.equal(
        Object.hasOwn(body, 'stack'),
        false,
    );

    assert.equal(
        Object.hasOwn(body, 'cause'),
        false,
    );
}

console.log('Checking application health...');

const health = await send('/health');

assert.equal(health.status, 200);

assert.deepEqual(
    await health.json(),

    { status: 'ok' },
);

assert.ok(
    health.headers.get('x-request-id'),
);

assert.equal(
    health.headers.get('x-powered-by'),
    null,
);

console.log('✓ HTTPS and application health');

assert.equal(
    health.headers.get(
        'access-control-allow-origin',
    ),

    frontend.origin,
);

assert.equal(
    health.headers.get(
        'access-control-allow-credentials',
    ),

    'true',
);

console.log('✓ Trusted frontend origin');

const untrustedOrigin =
    'https://untrusted.example';

const untrusted = await send(
    '/health',

    {
        origin: untrustedOrigin,
    },
);

assert.notEqual(
    untrusted.headers.get(
        'access-control-allow-origin',
    ),

    untrustedOrigin,
);

console.log('✓ Untrusted browser origin blocked');

const protectedRoutes = [
    '/auth/me',

    '/settings',

    '/sessions/current',

    '/sessions/current/events',

    '/sessions/current/audio',

    '/sessions/current/download',

    '/audio/voices',

    '/audio/dictionaries',

    '/recordings',
];

for (const path of protectedRoutes) {
    const response = await send(path);

    await expectArabicError(
        response,
        401,
        'AUTH_REQUIRED',
    );

    console.log(`✓ Protected ${path}`);
}

const forbiddenWrite = await send(
    '/sessions',

    {
        method: 'POST',

        origin: untrustedOrigin,

        body: {
            text: 'نص تجريبي',
        },
    },
);

await expectArabicError(
    forbiddenWrite,
    403,
    'CSRF_INVALID',
);

console.log('✓ CSRF protection');

const preflight = await send(
    '/sessions/current/audio',

    {
        method: 'OPTIONS',

        headers: {
            'Access-Control-Request-Method':
                'GET',

            'Access-Control-Request-Headers':
                'X-Session-Token,Range',
        },
    },
);

assert.equal(
    preflight.status,
    204,
);

const allowedHeaders =
    preflight.headers.get(
        'access-control-allow-headers',
    )?.toLowerCase() ?? '';

assert.ok(
    allowedHeaders.includes(
        'x-session-token',
    ),
);

assert.ok(
    allowedHeaders.includes('range'),
);

console.log('✓ Audio and session CORS headers');

console.log('');
console.log('Deployment smoke tests passed.');