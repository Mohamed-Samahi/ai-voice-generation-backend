import {
    validateRequest,
} from '../../shared/middleware/validate-request.middleware.ts';

import {
    getAuth,
} from '../auth/auth.middleware.ts';

import {
    getDictionaryEntriesSchema,
    createDictionarySchema,
} from './dictionary.schema.ts';

import {
    getSelectedDictionary,
} from './dictionary.service.ts';

import {
    createUserDictionary,
} from './dictionary.mutation.service.ts';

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

export const createDictionary =
    validateRequest(
        createDictionarySchema,

        async ({ body }, req, res) => {
            const { user } = getAuth(req);

            const dictionary =
                await createUserDictionary(
                    user._id,

                    body.settingsRevision,
                );

            res.status(201).json({
                message:
                    'تم إنشاء قاموس النطق واختياره بنجاح.',

                dictionary,
            });
        },
    );