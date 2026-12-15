import { Router } from 'express';

import * as settingsController from './settings.controller.ts';

const router = Router();

router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');

    next();
});

router.get('/', settingsController.getSettings);

router.patch('/', settingsController.updateSettings);

export default router;