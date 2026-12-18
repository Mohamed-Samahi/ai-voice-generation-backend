import type {
    RequestHandler,
} from 'express';

import {
    validateRequest,
} from '../../shared/middleware/validate-request.middleware.ts';

import {
    getAuth,
    AUTH_COOKIE,
} from '../auth/auth.middleware.ts';

import {
    env,
} from '../../config/env.ts';

import {
    updateSettingsSchema,
    deleteAccountSchema,
} from './settings.schema.ts';

import * as settingsService
    from './settings.service.ts';

import {
    deleteAccount as removeAccount,
} from './account.service.ts';

export const getSettings: RequestHandler =
    async (req, res) => {
        const { user } = getAuth(req);

        const settings =
            await settingsService.getSettings(
                user._id,
            );

        res.status(200).json(settings);
    };

export const updateSettings = validateRequest(
    updateSettingsSchema,

    async ({ body }, req, res) => {
        const { user } = getAuth(req);

        const settings =
            await settingsService.updateSettings(
                user._id,

                body,
            );

        res.status(200).json(settings);
    },
);

export const deleteAccount = validateRequest(
    deleteAccountSchema,

    async (_data, req, res) => {
        const auth = getAuth(req);

        await removeAccount(
            auth.user._id,

            auth.createdAt,
        );

        res.clearCookie(
            AUTH_COOKIE,

            {
                path: '/',

                httpOnly: true,

                secure:
                    env.NODE_ENV === 'production',

                sameSite: 'lax',
            },
        );

        res.status(204).end();
    },
);