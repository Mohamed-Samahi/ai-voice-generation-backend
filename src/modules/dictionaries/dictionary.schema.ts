import { z } from 'zod';

export const getDictionaryEntriesSchema =
    z.object({
        query: z.strictObject({
            word: z.string()
                .min(1)
                .max(256)
                .refine(
                    value =>
                        value.trim().length > 0,
                )
                .refine(
                    value =>
                        !/[\r\n]/u.test(value),
                )
                .optional(),
        }),
    });

export const createDictionarySchema =
    z.object({
        body: z.strictObject({
            confirmation: z.literal(
                'CREATE_DICTIONARY',
            ),

            settingsRevision:
                z.number()
                    .int()
                    .nonnegative(),
        }),
    });

export const recoverDictionarySchema =
    z.object({
        body: z.strictObject({
            settingsRevision:
                z.number()
                    .int()
                    .nonnegative(),
        }),
    });