import { z } from 'zod';

const apiKeySchema = z.string()
    .trim()
    .min(16)
    .max(1024)
    .regex(/^[\x21-\x7E]+$/)
    .refine(value => !value.includes('*'))
    .nullable();

const resourceIdSchema = z.string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_-]+$/)
    .nullable();

const voiceSettingsSchema = z.strictObject({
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