import { vi } from 'vitest';

Object.assign(process.env, {
    NODE_ENV: 'test',

    PORT: '3000',

    LOG_LEVEL: 'error',

    // Replaced with a disposable database
    // before importing the Express application.
    MONGODB_URI:
        'mongodb://127.0.0.1:1/disabled',

    ENCRYPTION_MASTER_KEY:
        'a'.repeat(64),

    SESSION_TTL_MINUTES: '30',

    SESSION_CLEANUP_INTERVAL_SECONDS: '60',

    MAX_ACTIVE_SESSIONS: '5',

    MAX_SESSION_AUDIO_MB: '32',

    MAX_SCRIPT_LENGTH: '10000',

    FFMPEG_PATH: 'ffmpeg',

    GOOGLE_CLIENT_ID:
        '123456789-test.apps.googleusercontent.com',

    FRONTEND_ORIGIN:
        'http://localhost:3001',

    AUTH_SESSION_DAYS: '7',

    LOGIN_REQUESTS_PER_MINUTE: '100',

    WORKFLOW_REQUESTS_PER_MINUTE: '20',
});

/**
 * Prove that the application does not depend
 * on shared provider credentials.
 */
delete process.env.GEMINI_API_KEY;

delete process.env.OPENAI_API_KEY;

delete process.env.LLM_PROVIDER;

delete process.env.ELEVENLABS_DICTIONARY_ID;

// Never inherit live provider credentials.
delete process.env.ELEVENLABS_API_KEY;
delete process.env.ELEVENLABS_LIVE_KEY;

/**
 * Fail-closed network policy.
 *
 * All provider requests must be explicitly simulated.
 * Unexpected fetch requests must never reach the internet.
 */
vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
        throw new Error(
            'Unexpected external request during testing',
        );
    }),
);