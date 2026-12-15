import { z } from 'zod';

const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'production', 'test']),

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