import type {
    RequestHandler,
} from 'express';

import {
    validateRequest,
} from '../../shared/middleware/validate-request.middleware.ts';

import {
    getSessionToken,
} from '../sessions/session.controller.ts';

import {
    confirmCorrectionSchema,
    dismissCorrectionSchema,
} from './correction.schema.ts';

import * as correctionService
    from './correction.service.ts';

import {
    applyCorrectionSchema,
} from './correction.schema.ts';

import {
    applyCorrection,
} from './regeneration.service.ts';

export const preview: RequestHandler =
    async (req, res) => {
        const token = getSessionToken(
            req,
        );

        const result =
            await correctionService
                .previewCorrection(
                    token,

                    req.body,
                );

        res.status(200).json(result);
    };

export const confirm = validateRequest(
    confirmCorrectionSchema,

    async ({ body }, req, res) => {
        const token = getSessionToken(
            req,
        );

        const result =
            await correctionService
                .confirmCorrection(
                    token,

                    body,
                );

        res.status(200).json(result);
    },
);

export const dismiss = validateRequest(
    dismissCorrectionSchema,

    async ({ body }, req, res) => {
        const token = getSessionToken(
            req,
        );

        await correctionService
            .dismissCorrection(
                token,

                body.confirmationId,
            );

        res.status(204).end();
    },
);

export const apply = validateRequest(
    applyCorrectionSchema,

    async ({ body }, req, res) => {
        const token = getSessionToken(req);

        const result = await applyCorrection(
            token,
            body,
        );

        res.status(200).json(result);
    },
);