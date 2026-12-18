import { z } from 'zod';

const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'production', 'test']),

    GOOGLE_CLIENT_ID: z.string()
        .trim()
        .endsWith('.apps.googleusercontent.com'),

    FRONTEND_ORIGIN: z.string()
        .url()
        .refine(value => {
            try {
                const url = new URL(value);

                return (
                    ['http:', 'https:'].includes(url.protocol) &&
                    url.origin === value
                );
            } catch {
                return false;
            }
        }, 'Expected an exact HTTP or HTTPS origin'),

    AUTH_SESSION_DAYS: z.coerce.number()
        .int()
        .min(1)
        .max(30)
        .default(7),

    LOGIN_REQUESTS_PER_MINUTE: z.coerce.number()
        .int()
        .min(1)
        .max(1000)
        .default(30),

    WORKFLOW_REQUESTS_PER_MINUTE: z.coerce.number()
        .int()
        .min(1)
        .max(1000)
        .default(20),

    LLM_PROVIDER: z.enum(['gemini', 'openai'])
        .default('gemini'),

    PORT: z.coerce.number().int().min(1).max(65535),

    LOG_LEVEL: z.enum([
        'error',
        'warn',
        'info',
        'http',
        'verbose',
        'debug',
        'silly',
    ]),

    MONGODB_URI: z.string().regex(
        /^mongodb(?:\+srv)?:\/\/\S+$/,
        'Invalid MongoDB connection string',
    ),

    ENCRYPTION_MASTER_KEY: z.string().regex(
        /^[a-fA-F0-9]{64}$/,
        'Encryption master key must contain 64 hexadecimal characters',
    ),

    SESSION_TTL_MINUTES: z.coerce.number()
        .int()
        .min(1)
        .max(120)
        .default(30),

    SESSION_CLEANUP_INTERVAL_SECONDS: z.coerce.number()
        .int()
        .min(5)
        .max(300)
        .default(60),

    MAX_ACTIVE_SESSIONS: z.coerce.number()
        .int()
        .min(1)
        .max(100)
        .default(5),

    MAX_SESSION_AUDIO_MB: z.coerce.number()
        .int()
        .min(1)
        .max(256)
        .default(32),

    MAX_SCRIPT_LENGTH: z.coerce.number()
        .int()
        .min(1)
        .max(50_000)
        .default(10_000),

    ELEVENLABS_DICTIONARY_ID: z.string()
        .trim()
        .max(128)
        .default(''),

    FFMPEG_PATH: z.string()
        .trim()
        .min(1)
        .default('ffmpeg'),
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
    throw new Error(
        `Invalid environment configuration: ${result.error.issues
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join('; ')}`,
    );
}

export const env = Object.freeze(result.data);

if (
    env.NODE_ENV === 'production' &&
    !env.FRONTEND_ORIGIN.startsWith('https://')
) {
    throw new Error(
        'Production frontend must use HTTPS',
    );
}

const provider = env.LLM_PROVIDER;

const keyName = provider === 'gemini'
    ? 'GEMINI_API_KEY'
    : 'OPENAI_API_KEY';

const apiKey = process.env[keyName]?.trim();

if (!apiKey || /\s/.test(apiKey)) {
    throw new Error(`Missing or invalid ${keyName}`);
}

export const llm = Object.freeze({
    provider,
    apiKey,
    model: provider === 'gemini'
        ? 'gemini-3.5-flash-lite'
        : 'gpt-5.4-mini',
});