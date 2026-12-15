import express from 'express';

import { requestLogger } from './shared/middleware/request-logger.middleware.ts';
import { notFound } from './shared/middleware/not-found.middleware.ts';
import { errorHandler } from './shared/middleware/error-handler.middleware.ts';

const app = express();

app.disable('x-powered-by');

app.use(requestLogger);
app.use(express.json());

app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
});

app.use(notFound);
app.use(errorHandler);

export default app;