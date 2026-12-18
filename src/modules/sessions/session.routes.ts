import { Router } from 'express';

import * as sessionController from './session.controller.ts';

import * as audioController from '../audio/audio.controller.ts';

import {
    assertSessionOwner,
} from './session.store.ts';

import {
    getAuth,
    requirePersonalProviderKeys,
} from '../auth/auth.middleware.ts';

const router = Router();

router.use((_req, res, next) => {
    res.setHeader(
        'Cache-Control',
        'no-store',
    );

    next();
});

router.post(
    '/',

    sessionController.createSession,
);

/**
 * Centralized workflow authorization.
 *
 * Every endpoint registered under /current
 * inherits the ownership check.
 */
router.use(
    '/current',

    (req, _res, next) => {
        const { user } = getAuth(req);

        const token =
            sessionController.getSessionToken(req);

        assertSessionOwner(
            token,
            user._id,
        );

        next();
    },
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

    requirePersonalProviderKeys,

    sessionController.prepareScript,
);

router.get(
    '/current/events',

    sessionController.events,
);

router.post(
    '/current/retry',

    requirePersonalProviderKeys,

    sessionController.retry,
);

router.post(
    '/current/audio',

    requirePersonalProviderKeys,

    audioController.generateAudio,
);

router.get(
    '/current/audio/:sentenceId',

    audioController.getSentenceAudio,
);

router.get(
    '/current/audio',

    audioController.preview,
);

router.post(
    '/current/approve',

    audioController.approve,
);

router.get(
    '/current/download',

    audioController.download,
);

export default router;