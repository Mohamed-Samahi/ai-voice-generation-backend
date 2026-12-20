import express from 'express';

import cors from 'cors';

import cookieParser from 'cookie-parser';

import {
    env,
} from './config/env.ts';

import {
    requestLogger,
} from './shared/middleware/request-logger.middleware.ts';

import {
    notFound,
} from './shared/middleware/not-found.middleware.ts';

import {
    errorHandler,
} from './shared/middleware/error-handler.middleware.ts';

import {
    protectWrites,
    requireAuth,
} from './modules/auth/auth.middleware.ts';

import authRoutes from './modules/auth/auth.routes.ts';

import settingsRoutes from './modules/settings/settings.routes.ts';

import sessionRoutes from './modules/sessions/session.routes.ts';

import audioRoutes from './modules/audio/audio.routes.ts';

import recordingRoutes
    from './modules/recordings/recording.routes.ts';

const app = express();

app.disable('x-powered-by');

/**
 * Render forwards incoming requests through
 * its managed reverse proxy.
 *
 * Trust the immediate proxy for IP-based
 * login rate limiting.
 */
if (
    env.NODE_ENV === 'production' &&
    process.env.RENDER === 'true'
) {
    app.set('trust proxy', 1);
}

app.use(requestLogger);

app.use(cors({
    origin: env.FRONTEND_ORIGIN,

    credentials: true,

    methods: [
        'GET',
        'HEAD',
        'POST',
        'PATCH',
        'DELETE',
        'OPTIONS',
    ],

    allowedHeaders: [
        'Content-Type',
        'X-App-Request',
        'X-Session-Token',
        'X-Expected-User',
        'Range',
    ],

    exposedHeaders: [
        'Retry-After',
        'Content-Range',
        'Content-Length',
        'Content-Disposition',
        'X-Request-ID',
    ],
}));

app.use(cookieParser());

app.use(protectWrites);

app.use(express.json({
    limit: '256kb',
}));

// Public endpoints.
app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({
        status: 'ok',
    });
});

app.use('/api/v1/auth', authRoutes);

/**
 * Deny by default.
 *
 * Every API route registered below this middleware
 * requires an authenticated user.
 */
app.use('/api/v1', requireAuth);

app.use(
    '/api/v1/settings',

    settingsRoutes,
);

app.use(
    '/api/v1/sessions',

    sessionRoutes,
);

app.use(
    '/api/v1/audio',

    audioRoutes,
);

app.use(
    '/api/v1/recordings',
    recordingRoutes,
);

app.use(notFound);

app.use(errorHandler);

export default app;