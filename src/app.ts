import express from 'express';

import {
    requestLogger,
} from './shared/middleware/request-logger.middleware.ts';

import {
    notFound,
} from './shared/middleware/not-found.middleware.ts';

import {
    errorHandler,
} from './shared/middleware/error-handler.middleware.ts';

import settingsRoutes from './modules/settings/settings.routes.ts';

import sessionRoutes from './modules/sessions/session.routes.ts';

import audioRoutes from './modules/audio/audio.routes.ts';

const app = express();

app.disable('x-powered-by');

app.use(requestLogger);

app.use(express.json({
    limit: '256kb',
}));

app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
});

app.use('/api/v1/settings', settingsRoutes);

app.use('/api/v1/sessions', sessionRoutes);

app.use('/api/v1/audio', audioRoutes);

app.use(notFound);

app.use(errorHandler);

export default app;