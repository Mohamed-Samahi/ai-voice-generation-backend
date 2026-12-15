import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { RequestHandler } from 'express';

import { logger } from '../logger/logger.ts';
import { requestContext } from '../context/request-context.ts';

export const requestLogger: RequestHandler = (req, res, next) => {
    const requestId = randomUUID();
    const startedAt = performance.now();

    res.setHeader('X-Request-ID', requestId);

    const logRequest = (aborted: boolean) => {
        const durationMs = Number(
            (performance.now() - startedAt).toFixed(2),
        );

        const route =
            typeof req.route?.path === 'string'
                ? req.route.path
                : 'unmatched';

        const metadata = {
            requestId,
            method: req.method,
            route,
            statusCode: aborted ? null : res.statusCode,
            durationMs,
            aborted,
        };

        if (aborted) {
            logger.warn('HTTP request terminated', metadata);
            return;
        }

        logger.http('HTTP request completed', metadata);
    };

    res.once('finish', () => {
        logRequest(false);
    });

    res.once('close', () => {
        if (!res.writableFinished) {
            logRequest(true);
        }
    });

    requestContext.run({ requestId }, () => next());
};