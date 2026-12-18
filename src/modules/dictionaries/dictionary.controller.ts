import {
    validateRequest,
} from '../../shared/middleware/validate-request.middleware.ts';

import {
    getAuth,
} from '../auth/auth.middleware.ts';

import {
    getDictionaryEntriesSchema,
    createDictionarySchema,
    recoverDictionarySchema,
} from './dictionary.schema.ts';

import {
    getSelectedDictionary,
} from './dictionary.service.ts';

import {
    createUserDictionary,
    recoverUserDictionary,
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

            res.status(
                dictionary.recovered
                    ? 200
                    : 201,
            ).json({
                message:
                    dictionary.recovered
                        ? 'تم استرداد قاموس النطق واختياره بنجاح.'
                        : 'تم إنشاء قاموس النطق واختياره بنجاح.',

                dictionary,
            });
        },
    );

export const recoverDictionary =
    validateRequest(
        recoverDictionarySchema,

        async ({ body }, req, res) => {
            const { user } = getAuth(req);

            const dictionary =
                await recoverUserDictionary(
                    user._id,

                    body.settingsRevision,
                );

            res.status(200).json({
                message:
                    'تم استرداد قاموس النطق بنجاح.',

                dictionary,
            });
        },
    );