import type { ErrorRequestHandler } from 'express';

import { normalizeError } from '../errors/normalize-error.ts';
import { logger } from '../logger/logger.ts';

/**
 * Extract diagnostic information without serializing raw errors,
 * request bodies, database queries, or exception messages.
 */
const getErrorDetails = (error: unknown) => {
    if (!(error instanceof Error)) {
        return {
            errorName: 'UnknownError',
        };
    }

    const stack = error.stack
        ?.split('\n')
        .filter((line) => /^\s+at\s/.test(line))
        .slice(0, 15)
        .join('\n');

    return {
        errorName: error.name,
        stack,
    };
};

export const errorHandler: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    next,
) => {
    if (res.headersSent) {
        next(error);
        return;
    }

    const appError = normalizeError(error);

    if (appError) {
        res.status(appError.statusCode).json({
            message: appError.message,
            ...(appError.errors && {
                errors: appError.errors,
            }),
        });

        return;
    }

    logger.error('Unexpected request failure', {
        ...getErrorDetails(error),
        statusCode: 500,
    });

    res.status(500).json({
        message: 'Internal server error',
    });
};