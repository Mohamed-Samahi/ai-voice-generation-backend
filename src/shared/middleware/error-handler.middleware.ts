import type {
    ErrorRequestHandler,
} from 'express';

import {
    normalizeError,
} from '../errors/normalize-error.ts';

import {
    logger,
} from '../logger/logger.ts';

import {
    WorkflowError,
} from '../../modules/workflow/workflow.ts';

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

    const failure =
        error instanceof WorkflowError
            ? error.failure
            : undefined;

    const appError = normalizeError(error);

    if (appError.code === 'INTERNAL') {
        logger.error('Unexpected request failure', {
            code: appError.code,

            statusCode: 500,
        });
    }

    if (appError.retryAfterMs) {
        res.setHeader(
            'Retry-After',
            Math.ceil(appError.retryAfterMs / 1000),
        );
    }

    res.status(appError.statusCode).json({
        code: appError.code,

        message:
            failure?.message ??
            appError.publicMessage,

        errors: appError.errors,

        failure,
    });
};