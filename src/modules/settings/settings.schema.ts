import { z } from 'zod';

const promptSchema = z.string()
    .trim()
    .min(1)
    .max(20_000);

const apiKeySchema = z.string()
    .trim()
    .min(16)
    .max(1024)
    .regex(/^[^\s*]+$/)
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
    (settings) => Object.keys(settings).length > 0,
    'At least one voice setting is required',
);

export const updateSettingsSchema = z.object({
    body: z.strictObject({
        scriptTaggingPrompt: promptSchema.optional(),

        pronunciationFixerPrompt: promptSchema.optional(),

        selectedVoiceId: z.string()
            .trim()
            .min(1)
            .max(128)
            .nullable()
            .optional(),

        voiceSettings: voiceSettingsSchema.optional(),

        elevenLabsApiKey: apiKeySchema.optional(),

        llmApiKey: apiKeySchema.optional(),
    }).refine(
        (body) => Object.keys(body).length > 0,
        'At least one setting is required',
    ),
});

export type UpdateSettingsInput = z.infer<
    typeof updateSettingsSchema
>['body'];