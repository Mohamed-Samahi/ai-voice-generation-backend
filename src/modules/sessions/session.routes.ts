import { Router } from 'express';

import * as sessionController from './session.controller.ts';

const router = Router();

router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');

    next();
});

router.post(
    '/',
    sessionController.createSession,
);

router.get(
    '/current',
    sessionController.getSession,
);

router.delete(
    '/current',
    sessionController.deleteSession,
);

router.post(
    '/current/script',
    sessionController.prepareScript,
);

export default router;