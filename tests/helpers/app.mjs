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

import {
    generateKeyPair,
    SignJWT,
} from 'jose';

import {
    randomUUID,
} from 'node:crypto';

/**
 * Replace Google's remote signing-key lookup
 * with a local RSA public key.
 *
 * Signature verification itself remains real.
 */
vi.mock('jose', async importOriginal => {
    const original = await importOriginal();

    return {
        ...original,

        createRemoteJWKSet: () =>
            async () => signingKeys.publicKey,
    };
});

const signingKeys =
    await generateKeyPair('RS256');

export const ORIGIN =
    'http://localhost:3001';

let application;

export async function googleCredential({
    subject = randomUUID(),

    audience = process.env.GOOGLE_CLIENT_ID,

    issuer = 'https://accounts.google.com',

    expiration = '1h',

    privateKey = signingKeys.privateKey,
} = {}) {
    return new SignJWT({
        email: `${subject}@example.com`,

        email_verified: true,

        name: 'Test User',
    })
        .setProtectedHeader({
            alg: 'RS256',

            kid: 'test-google-key',
        })
        .setSubject(subject)
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime(expiration)
        .sign(privateKey);
}

/**
 * Each agent maintains its own cookie jar,
 * simulating an independent browser.
 */
export function guest() {
    return request
        .agent(application)
        .set('Origin', ORIGIN)
        .set('X-App-Request', '1');
}

export async function login(
    subject = randomUUID(),
) {
    const client = guest();

    const credential =
        await googleCredential({
            subject,
        });

    const response = await client
        .post('/api/v1/auth/google')
        .send({ credential })
        .expect(200);

    return {
        client,

        subject,

        user: response.body.user,

        cookie:
            response.headers['set-cookie'][0]
                .split(';')[0],
    };
}

export const FAKE_KEY =
    'fake-elevenlabs-api-key-1234';

export const FAKE_GEMINI_KEY =
    'fake-gemini-api-key-5678';

export const geminiMetadata = vi.fn();

export const voices = vi.fn();

export const dictionaryList = vi.fn();

export let currentUserId;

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

export const dictionaryCreate = vi.fn();

export const dictionaryWrite = vi.fn();

export const historyList = vi.fn();

export const historyAudio = vi.fn();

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

    decisions = {},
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

                                excludedSentenceIds: [],

                                commentarySentenceIds: [],

                                protectedWordIds: [],

                                tashkeelAdjustments: [],

                                conjunctionWordIds: [],

                                ...decisions,
                            }),
                        },
                    ],
                },
            },
        ],
    });
}

export function correctionResponse(
    corrections,
) {
    return Response.json({
        candidates: [
            {
                finishReason: 'STOP',

                content: {
                    parts: [
                        {
                            text: JSON.stringify({
                                corrections,
                            }),
                        },
                    ],
                },
            },
        ],
    });
}

export function correctionDictionary(
    rules = [],
    overrides = {},
) {
    return Response.json({
        id: 'dictionary-test',

        name: 'Arabic Dictionary',

        latest_version_id:
            'version-1',

        latest_version_rules_num:
            rules.length,

        permission_on_resource:
            'admin',

        rules,

        ...overrides,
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
        url.pathname.startsWith('/v1beta/models/') &&
        !url.pathname.endsWith(':generateContent')
    ) {
        return geminiMetadata(
            url,
            options,
        );
    }

    if (
        url.hostname === 'api.elevenlabs.io' &&
        url.pathname === '/v2/voices'
    ) {
        return voices(
            url,
            options,
        );
    }

    if (
        url.hostname === 'api.elevenlabs.io' &&
        url.pathname ===
        '/v1/pronunciation-dictionaries'
    ) {
        return dictionaryList(
            url,
            options,
        );
    }

    if (
        url.hostname ===
        'generativelanguage.googleapis.com' &&
        url.pathname.endsWith(':generateContent')
    ) {
        return gemini(body, options);
    }

    if (
        url.hostname === 'api.elevenlabs.io' &&
        url.pathname ===
        '/v1/pronunciation-dictionaries/add-from-rules' &&
        options.method === 'POST'
    ) {
        return dictionaryCreate(
            body,

            options,

            url,
        );
    }

    if (
        url.hostname === 'api.elevenlabs.io' &&
        url.pathname.startsWith(
            '/v1/pronunciation-dictionaries/',
        ) &&
        url.pathname.endsWith('/add-rules') &&
        options.method === 'POST'
    ) {
        return dictionaryWrite(
            body,

            options,

            url,
        );
    }

    if (
        url.hostname === 'api.elevenlabs.io' &&
        url.pathname.startsWith(
            '/v1/pronunciation-dictionaries/',
        ) &&
        options.method === 'GET'
    ) {
        return dictionary(
            url,

            options,
        );
    }

    if (
        url.hostname === 'api.elevenlabs.io' &&
        url.pathname.startsWith(
            '/v1/text-to-speech/',
        )
    ) {
        return tts(body, options, url);
    }

    if (
        url.hostname === 'api.elevenlabs.io' &&
        url.pathname === '/v1/history' &&
        options.method === 'GET'
    ) {
        return historyList(
            url,
            options,
        );
    }

    if (
        url.hostname === 'api.elevenlabs.io' &&
        /^\/v1\/history\/[^/]+\/audio$/
            .test(url.pathname) &&
        options.method === 'GET'
    ) {
        return historyAudio(
            url,
            options,
        );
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

    const authRepository = await import(
        '../../src/modules/auth/auth.repository.ts'
    );

    await authRepository.initializeAuth();

    const repository = await import(
        '../../src/modules/settings/settings.repository.ts'
    );

    await repository.initializeSettings();

    const recordings = await import(
        '../../src/modules/recordings/recording.repository.ts'
    );

    await recordings.initializeRecordings();

    const store = await import(
        '../../src/modules/sessions/session.store.ts'
    );

    shutdownSessionStore =
        store.shutdownSessionStore;

    const { default: app } = await import(
        '../../src/app.ts'
    );

    application = app;
});

beforeEach(async () => {
    geminiMetadata.mockReset();

    voices.mockReset();

    dictionaryList.mockReset();

    geminiMetadata.mockImplementation(
        async () => Response.json({
            name:
                'models/gemini-3.5-flash-lite',

            supportedGenerationMethods: [
                'generateContent',
            ],
        }),
    );

    voices.mockImplementation(
        async () => Response.json({
            voices: [
                {
                    voice_id: 'voice-test',

                    name: 'Test Voice',
                },

                {
                    voice_id: 'another-voice',

                    name: 'Another Voice',
                },
            ],

            has_more: false,
        }),
    );

    dictionaryList.mockImplementation(
        async () => Response.json({
            pronunciation_dictionaries: [
                {
                    id: 'dictionary-test',

                    name: 'Arabic Dictionary',

                    latest_version_id: 'version-1',
                },
            ],

            has_more: false,
        }),
    );

    gemini.mockReset();

    tts.mockReset();

    dictionary.mockReset();

    dictionaryCreate.mockReset();

    dictionaryWrite.mockReset();

    historyList.mockReset();

    historyAudio.mockReset();

    historyList.mockImplementation(
        async () => Response.json({
            history: [],

            has_more: false,
        }),
    );

    historyAudio.mockImplementation(
        async () => {
            throw new Error(
                'Unexpected history audio request',
            );
        },
    );

    dictionaryCreate.mockImplementation(
        async () => {
            throw new Error(
                'Unexpected dictionary creation request',
            );
        },
    );

    dictionaryWrite.mockImplementation(
        async () => {
            throw new Error(
                'Unexpected dictionary mutation request',
            );
        },
    );

    gemini.mockImplementation(
        async () => geminiResponse(),
    );

    dictionary.mockImplementation(
        async url => Response.json({
            id: url.pathname.split('/').at(-1),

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

    const authenticated = await login();

    api = authenticated.client;

    /**
     * Restore deterministic settings before
     * each test using the real HTTP endpoint.
     */
    currentUserId = authenticated.user.id;

    await configureProviders(api);

    /**
     * Onboarding verification is separate from
     * actual generation operations.
     */
    geminiMetadata.mockClear();

    voices.mockClear();

    dictionary.mockClear();

    dictionaryList.mockClear();

    gemini.mockClear();

    tts.mockClear();
});

export async function configureProviders(
    client,

    {
        geminiKey = FAKE_GEMINI_KEY,

        elevenLabsKey = FAKE_KEY,

        voiceId = 'voice-test',

        dictionaryId = 'dictionary-test',
    } = {},
) {
    return client
        .patch(`${BASE}/settings`)
        .send({
            geminiApiKey: geminiKey,

            elevenLabsApiKey: elevenLabsKey,

            selectedVoiceId: voiceId,

            dictionaryId,

            voiceSettings: {
                stability: 0.5,

                similarity_boost: 0.8,
            },
        })
        .expect(200);
}

afterEach(async () => {
    shutdownSessionStore?.();

    const playback = await import(
        '../../src/modules/recordings/recording.playback.ts'
    );

    playback.shutdownPlayback();

    await db.collection('recordings')
        .deleteMany({});

    await db.collection('contextual_pronunciations')
        .deleteMany({});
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

    client = api,
) {
    const response = await client
        .post(`${BASE}/sessions`)
        .send({ text })
        .expect(201);

    const token = response.body.sessionToken;

    return {
        token,

        sessionId: response.body.sessionId,

        get(path = '') {
            return client
                .get(CURRENT + path)
                .set('X-Session-Token', token);
        },

        post(path) {
            return client
                .post(CURRENT + path)
                .set('X-Session-Token', token);
        },

        remove(path = '') {
            return client
                .delete(CURRENT + path)
                .set('X-Session-Token', token);
        },
    };
}

export async function previewSession(
    session,
    selection = {},
) {
    const response = await session
        .post('/preview')
        .send(selection)
        .expect(200);

    return response.body;
}

export function confirmSession(
    session,
    confirmationId,
) {
    return session
        .post('/script')
        .send({
            confirmationId,
        });
}

/**
 * Create a session and prepare its script.
 */
export async function preparedSession(
    text,
    client = api,
) {
    const session = await createSession(
        text,
        client,
    );

    const preview = await previewSession(
        session,
    );

    await confirmSession(
        session,

        preview.confirmationId,
    ).expect(200);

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