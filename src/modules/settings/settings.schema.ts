import { z } from 'zod';

import {
    deliveryStyleSchema,
    tagChangeSchema,
} from '../scripts/narration.ts';

const apiKeySchema = z.string()
    .trim()
    .min(16)
    .max(1024)
    .regex(/^[\x21-\x7E]+$/)
    .refine(value => !value.includes('*'))
    .nullable();

export const resourceIdSchema = z.string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_-]+$/)
    .nullable();

export const voiceSettingsSchema = z.strictObject({
    stability: z.number()
        .min(0)
        .max(1)
        .optional(),

    similarity_boost: z.number()
        .min(0)
        .max(1)
        .optional(),
}).refine(
    value => Object.keys(value).length > 0,
);

export const updateSettingsSchema = z.object({
    body: z.strictObject({
        geminiApiKey:
            apiKeySchema.optional(),

        elevenLabsApiKey:
            apiKeySchema.optional(),

        selectedVoiceId:
            resourceIdSchema.optional(),

        dictionaryId:
            resourceIdSchema.optional(),

        voiceSettings:
            voiceSettingsSchema.optional(),

        deliveryStyle:
            deliveryStyleSchema.optional(),

        tagChange:
            tagChangeSchema.optional(),
    }).refine(
        value => Object.keys(value).length > 0,
    ),
});

export type UpdateSettingsInput = z.infer<
    typeof updateSettingsSchema
>['body'];

export const deleteAccountSchema = z.object({
    body: z.strictObject({
        confirmation: z.literal('DELETE'),
    }),
});
