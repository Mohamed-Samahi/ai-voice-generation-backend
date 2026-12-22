import { Router } from 'express';

import * as sessionController from './session.controller.ts';

import * as audioController from '../audio/audio.controller.ts';

import {
    assertSessionOwner,
} from './session.store.ts';

import {
    getAuth,
} from '../auth/auth.middleware.ts';

import * as correctionController
    from '../corrections/correction.controller.ts';

import { updateScript } from '../scripts/script.review.ts';
import { retakeSentence } from '../audio/retake.service.ts';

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
    '/current/preview',

    sessionController.previewGeneration,
);

router.delete(
    '/current/preview',

    sessionController.dismissGenerationPreview,
);

router.post(
    '/current/script',

    sessionController.prepareScript,
);

for (const action of ['review', 'refine']) {
    router.post('/current/script/' + action, async (req, res) => {
        res.json(await updateScript(sessionController.getSessionToken(req), req.body, action === 'refine'));
    });
}

router.post('/current/audio/retake', async (req, res) => {
    res.json(await retakeSentence(sessionController.getSessionToken(req), req.body));
});

router.get(
    '/current/events',

    sessionController.events,
);

router.post(
    '/current/retry',

    sessionController.retry,
);

router.post(
    '/current/audio',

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

router.post(
    '/current/corrections/preview',

    correctionController.preview,
);

router.delete(
    '/current/corrections/preview',

    correctionController.dismiss,
);

router.post(
    '/current/corrections/confirm',

    correctionController.confirm,
);

router.post(
    '/current/corrections/apply',
    correctionController.apply,
);

export default router;
