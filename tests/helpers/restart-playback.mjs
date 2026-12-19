import assert from 'node:assert/strict';

import {
    createHash,
} from 'node:crypto';

import request from 'supertest';

if (
    process.env.NODE_ENV !== 'test' ||
    !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+/
        .test(process.env.MONGODB_URI ?? '')
) {
    throw new Error(
        'Restart helper requires a disposable local test database',
    );
}

const chunks = [];

for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
}

const input = JSON.parse(
    Buffer.concat(chunks).toString('utf8'),
);

const requests = [];

const clips = new Map(
    input.clips.map(
        ([id, audio]) => [
            id,

            Buffer.from(
                audio,
                'base64',
            ),
        ],
    ),
);

// This process must never contact a live
// provider or perform synthesis.
globalThis.fetch = async (
    resource,
    options = {},
) => {
    const url = new URL(
        resource instanceof Request
            ? resource.url
            : resource,
    );

    const match = url.pathname.match(
        /^\/v1\/history\/([^/]+)\/audio$/,
    );

    if (
        url.origin !==
        'https://api.elevenlabs.io' ||
        options.method !== 'GET' ||
        !match
    ) {
        throw new Error(
            'Unexpected external provider request',
        );
    }

    const id = match[1];

    const clip = clips.get(id);

    assert.ok(
        clip,
        'Unknown provider clip',
    );

    requests.push(id);

    return new Response(clip, {
        headers: {
            'Content-Type':
                'audio/mpeg',
        },
    });
};

const {
    connectDatabase,
    disconnectDatabase,
} = await import(
    '../../src/database/mongodb.ts'
);

const {
    shutdownPlayback,
} = await import(
    '../../src/modules/recordings/recording.playback.ts'
);

const {
    shutdownSessionStore,
} = await import(
    '../../src/modules/sessions/session.store.ts'
);

const { default: app } = await import(
    '../../src/app.ts'
);

function parseAudio(response, callback) {
    const buffers = [];

    response.on('data', chunk => {
        buffers.push(Buffer.from(chunk));
    });

    response.on('end', () => {
        callback(
            null,
            Buffer.concat(buffers),
        );
    });

    response.on('error', callback);
}

try {
    await connectDatabase();

    const endpoint =
        `/api/v1/recordings/${input.recordingId}`;

    // The original in-memory workflow must
    // be absent from this new process.
    await request(app)
        .get('/api/v1/sessions/current')
        .set('Cookie', input.cookie)
        .set(
            'X-Session-Token',
            input.sessionToken,
        )
        .expect(404);

    // Reject another account before contacting
    // the provider.
    await request(app)
        .get(`${endpoint}/audio`)
        .set('Cookie', input.otherCookie)
        .expect(404);

    assert.equal(requests.length, 0);

    const result = await request(app)
        .get(`${endpoint}/audio`)
        .set('Cookie', input.cookie)
        .buffer(true)
        .parse(parseAudio)
        .expect(200);

    const digest = createHash('sha256')
        .update(result.body)
        .digest('hex');

    assert.equal(
        digest,

        input.expectedDigest,

        'Reconstructed audio differs from the approved recording',
    );

    assert.deepEqual(
        requests,

        input.expectedOrder,

        'Provider clips were retrieved in the wrong order',
    );

    const download = await request(app)
        .get(`${endpoint}/download`)
        .set('Cookie', input.cookie)
        .buffer(true)
        .parse(parseAudio)
        .expect(200);

    assert.ok(
        result.body.equals(download.body),
    );

    assert.equal(
        requests.length,
        input.expectedOrder.length,
    );

    process.stdout.write(
        'RESTART_PLAYBACK_PASSED\n',
    );
} finally {
    shutdownPlayback();

    shutdownSessionStore();

    await disconnectDatabase();
}