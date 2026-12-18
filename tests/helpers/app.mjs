import {
    beforeAll,
    beforeEach,
    afterEach,
    afterAll,
    vi,
} from 'vitest';

import request from 'supertest';

import {
    MongoMemoryServer,
} from 'mongodb-memory-server-core';

export const FAKE_KEY =
    'fake-elevenlabs-api-key-1234';

export const BASE = '/api/v1';

export const CURRENT =
    `${BASE}/sessions/current`;

export let api;
export let db;

let mongo;
let disconnectDatabase;
let shutdownSessionStore;

export const gemini = vi.fn();

export const tts = vi.fn();

export const dictionary = vi.fn();

/**
 * Simulate Gemini's structured response.
 */
export function geminiResponse(
    placements = [
        {
            wordId: 'w0',
            tag: 'calm',
        },
    ],
) {
    return Response.json({
        candidates: [
            {
                finishReason: 'STOP',

                content: {
                    parts: [
                        {
                            text: JSON.stringify({
                                placements,
                            }),
                        },
                    ],
                },
            },
        ],
    });
}

/**
 * Simulate ElevenLabs audio responses.
 */
export function audioResponse(
    audio,
    requestId,
) {
    return new Response(audio, {
        status: 200,

        headers: {
            'Content-Type': 'audio/mpeg',

            'request-id': requestId,
        },
    });
}

/**
 * Simulate provider errors without exposing
 * real credentials or consuming credits.
 */
export function providerError(
    status,
    code,
) {
    return Response.json(
        {
            detail: {
                status: code,

                message:
                    'Sensitive English provider message',
            },
        },
        { status },
    );
}

/**
 * Route external requests exclusively to
 * simulated provider implementations.
 */
async function providerRouter(
    input,
    options = {},
) {
    const url = new URL(
        input instanceof Request
            ? input.url
            : input,
    );

    const body = options.body
        ? JSON.parse(options.body)
        : undefined;

    if (
        url.hostname ===
        'generativelanguage.googleapis.com' &&
        url.pathname.endsWith(':generateContent')
    ) {
        return gemini(body, options);
    }

    if (
        url.hostname === 'api.elevenlabs.io' &&
        url.pathname.startsWith(
            '/v1/pronunciation-dictionaries/',
        )
    ) {
        return dictionary(url, options);
    }

    if (
        url.hostname === 'api.elevenlabs.io' &&
        url.pathname.startsWith(
            '/v1/text-to-speech/',
        )
    ) {
        return tts(body, options, url);
    }

    throw new Error(
        `Unexpected provider endpoint: ${url.pathname}`,
    );
}

beforeAll(async () => {
    /**
     * Create a disposable MongoDB instance.
     *
     * The application must only be imported after
     * replacing the MongoDB connection string.
     */
    mongo = await MongoMemoryServer.create();

    process.env.MONGODB_URI = mongo.getUri();

    const database = await import(
        '../../src/database/mongodb.ts'
    );

    db = database.db;

    disconnectDatabase =
        database.disconnectDatabase;

    await database.connectDatabase();

    const repository = await import(
        '../../src/modules/settings/settings.repository.ts'
    );

    await repository.initializeSettings();

    const store = await import(
        '../../src/modules/sessions/session.store.ts'
    );

    shutdownSessionStore =
        store.shutdownSessionStore;

    const { default: app } = await import(
        '../../src/app.ts'
    );

    api = request(app);
});

beforeEach(async () => {
    gemini.mockReset();

    tts.mockReset();

    dictionary.mockReset();

    gemini.mockImplementation(
        async () => geminiResponse(),
    );

    dictionary.mockImplementation(
        async () => Response.json({
            id: 'dictionary-test',

            name: 'Arabic Dictionary',

            latest_version_id: 'version-1',
        }),
    );

    tts.mockImplementation(async () => {
        throw new Error(
            'Unexpected speech synthesis request',
        );
    });

    globalThis.fetch.mockReset();

    globalThis.fetch.mockImplementation(
        providerRouter,
    );

    /**
     * Restore deterministic settings before
     * each test using the real HTTP endpoint.
     */
    await api
        .patch(`${BASE}/settings`)
        .send({
            elevenLabsApiKey: FAKE_KEY,

            selectedVoiceId: 'voice-test',

            scriptTaggingPrompt:
                'Add appropriate Arabic narration tags.',

            pronunciationFixerPrompt:
                'Correct pronunciation.',

            voiceSettings: {
                stability: 0.5,
                similarity_boost: 0.8,
            },
        })
        .expect(200);
});

afterEach(() => {
    shutdownSessionStore?.();
});

afterAll(async () => {
    shutdownSessionStore?.();

    try {
        await disconnectDatabase?.();
    } finally {
        await mongo?.stop();
    }
});

/**
 * Create a session through the public API.
 */
export async function createSession(
    text = 'الْحَمْدُ لِلَّهِ.',
) {
    const response = await api
        .post(`${BASE}/sessions`)
        .send({ text })
        .expect(201);

    const token = response.body.sessionToken;

    return {
        token,

        sessionId: response.body.sessionId,

        get(path = '') {
            return api
                .get(CURRENT + path)
                .set('X-Session-Token', token);
        },

        post(path) {
            return api
                .post(CURRENT + path)
                .set('X-Session-Token', token);
        },

        remove() {
            return api
                .delete(CURRENT)
                .set('X-Session-Token', token);
        },
    };
}

/**
 * Create a session and prepare its script.
 */
export async function preparedSession(text) {
    const session = await createSession(text);

    await session
        .post('/script')
        .expect(200);

    return session;
}

/**
 * Collect binary responses without converting
 * MP3 content into strings.
 */
export function parseAudio(response, callback) {
    const chunks = [];

    response.on('data', chunk => {
        chunks.push(Buffer.from(chunk));
    });

    response.on('end', () => {
        callback(null, Buffer.concat(chunks));
    });

    response.on('error', callback);
}