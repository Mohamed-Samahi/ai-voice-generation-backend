import { z } from 'zod';

import { env } from '../../config/env.ts';

export const createSessionSchema = z.object({
    body: z.strictObject({
        text: z.string()
            .max(env.MAX_SCRIPT_LENGTH)
            .refine(
                (value) => value.trim().length > 0,
                'Script cannot be empty',
            )
            .refine(
                (value) => /\p{Script=Arabic}/u.test(value),
                'Script must contain Arabic text',
            ),
    }),
});

export type CreateSessionInput = z.infer<
    typeof createSessionSchema
>['body'];

export const retrySchema = z.object({
    body: z.strictObject({
        failureId: z.uuid(),

        usageChecked: z.boolean().optional(),
    }),
});