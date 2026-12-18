import { Router } from 'express';

import * as audioController
    from './audio.controller.ts';

import {
    getDictionaryEntries,
    createDictionary,
    recoverDictionary,
} from '../dictionaries/dictionary.controller.ts';

const router = Router();

router.use((_req, res, next) => {
    res.setHeader(
        'Cache-Control',
        'no-store',
    );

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

router.post(
    '/dictionaries',

    createDictionary,
);

router.post(
    '/dictionaries/recover',

    recoverDictionary,
);

router.get(
    '/dictionaries/current/entries',

    getDictionaryEntries,
);

export default router;