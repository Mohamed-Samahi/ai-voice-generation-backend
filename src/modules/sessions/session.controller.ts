import type {
    Request,
    RequestHandler,
} from 'express';

import {
    validateRequest,
} from '../../shared/middleware/validate-request.middleware.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import * as sessionService from './session.service.ts';

import * as scriptService from '../scripts/script.service.ts';

import {
    subscribe,
} from '../workflow/progress.ts';

import {
    retryWorkflow,
} from '../workflow/workflow.ts';

import {
    getSession as getStoredSession,
} from './session.store.ts';

import {
    getAuth,
    trackAuthenticatedStream
} from '../auth/auth.middleware.ts';

import {
    createSessionSchema,
    retrySchema,
    confirmationSchema,
} from './session.schema.ts';

import * as generationPreviewService
    from '../scripts/generation-preview.service.ts';

import {
    readApprovalHistory,
} from '../recordings/recording.save.ts';

export const getSessionToken = (
    req: Request,
): string => {
    const token = req.get('X-Session-Token');

    if (!token || !/^[a-f0-9]{64}$/.test(token)) {
        throw new AppError('TOKEN_REQUIRED');
    }

    return token;
};

export const createSession = validateRequest(
    createSessionSchema,

    ({ body }, req, res) => {
        const { user } = getAuth(req);

        const session =
            sessionService.createSession(
                body,

                user._id,
            );

        res.status(201).json(session);
    },
);

export const getSession: RequestHandler = async (
    req,
    res,
) => {
    const token = getSessionToken(req);

    const history =
        req.query.history === '1'
            ? await readApprovalHistory(token)
            : undefined;

    const session = sessionService.getSession(token);

    res.status(200).json({
        ...session,

        ...(history ? { history } : {}),
    });
};

export const deleteSession: RequestHandler = (
    req,
    res,
) => {
    const token = getSessionToken(req);

    sessionService.deleteSession(token);

    res.status(204).end();
};

export const previewGeneration: RequestHandler =
    async (req, res) => {
        const token = getSessionToken(req);

        const result =
            await generationPreviewService
                .previewGeneration(
                    token,

                    req.body,
                );

        res.status(200).json(result);
    };

export const dismissGenerationPreview =
    validateRequest(
        confirmationSchema,

        async ({ body }, req, res) => {
            const token = getSessionToken(req);

            await generationPreviewService
                .dismissPreview(
                    token,

                    body.confirmationId,
                );

            res.status(204).end();
        },
    );

export const prepareScript = validateRequest(
    confirmationSchema,

    async ({ body }, req, res) => {
        const token = getSessionToken(req);

        const result =
            await scriptService.prepareScript(
                token,

                body.confirmationId,
            );

        res.status(200).json(result);
    },
);

export const events: RequestHandler = (
    req,
    res,
) => {
    const token = getSessionToken(req);

    const session = getStoredSession(token);

    subscribe(session, res);

    trackAuthenticatedStream(req, res);
};

export const retry = validateRequest(
    retrySchema,

    async ({ body }, req, res) => {
        const token = getSessionToken(req);

        const result = await retryWorkflow(
            token,
            body.failureId,
            body.usageChecked,
        );

        res.status(200).json(result);
    },
);