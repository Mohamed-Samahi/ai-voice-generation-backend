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