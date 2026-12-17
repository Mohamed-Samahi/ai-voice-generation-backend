import { Router } from 'express';

import * as audioController from './audio.controller.ts';

const router = Router();

router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');

    next();
});

router.get(
    '/voices',
    audioController.getVoices,
);

router.get(
    '/dictionaries',
    audioController.getDictionaries,
);

export default router;