import {
    validateRequest,
} from '../../shared/middleware/validate-request.middleware.ts';

import {
    getAuth,
} from '../auth/auth.middleware.ts';

import {
    getDictionaryEntriesSchema,
} from './dictionary.schema.ts';

import {
    getSelectedDictionary,
} from './dictionary.service.ts';

export const getDictionaryEntries =
    validateRequest(
        getDictionaryEntriesSchema,

        async ({ query }, req, res) => {
            const { user } = getAuth(req);

            const result =
                await getSelectedDictionary(
                    user._id,

                    query.word,
                );

            res.status(200).json(result);
        },
    );