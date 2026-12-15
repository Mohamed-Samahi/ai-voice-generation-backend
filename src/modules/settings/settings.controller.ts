import type { RequestHandler } from 'express';

import {
    validateRequest,
} from '../../shared/middleware/validate-request.middleware.ts';

import {
    updateSettingsSchema,
} from './settings.schema.ts';

import * as settingsService from './settings.service.ts';

export const getSettings: RequestHandler = async (
    _req,
    res,
) => {
    const settings = await settingsService.getSettings();

    res.status(200).json(settings);
};

export const updateSettings = validateRequest(
    updateSettingsSchema,
    async ({ body }, _req, res) => {
        const settings = await settingsService.updateSettings(body);

        res.status(200).json(settings);
    },
);