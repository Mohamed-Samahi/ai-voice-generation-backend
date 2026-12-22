import { z } from 'zod';

import { env } from '../../config/env.ts';

import {
    deliveryStyleSchema,
    requiredTagIdsSchema,
} from '../scripts/narration.ts';

import { joinSections } from '../scripts/narration-sections.ts';

const arabic = z.string().max(env.MAX_SCRIPT_LENGTH)
    .refine(value => /\p{Script=Arabic}/u.test(value) && /\p{L}/u.test(value));

const sections = {
    title: z.union([arabic, z.literal('')]).default(''),
    hadeeth: arabic,
    text: z.union([arabic, z.literal('')]).default(''),
};

const withinLimit = (value: { title: string; hadeeth: string; text: string }) =>
    joinSections(value).length <= env.MAX_SCRIPT_LENGTH;

// Keep existing API clients usable while the two services roll out.
export const createSessionSchema = z.object({
    body: z.union([
        z.strictObject(sections).refine(withinLimit),
        z.strictObject({ text: arabic }),
    ]),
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

import { resourceIdSchema, voiceSettingsSchema } from '../settings/settings.schema.ts';

export const studioVoiceSchema = z.strictObject({
    selectedVoiceId: resourceIdSchema.unwrap(),
    dictionaryId: resourceIdSchema,
    voiceSettings: voiceSettingsSchema,
});

const options = {
    deliveryStyle: deliveryStyleSchema.optional(),
    requiredTagIds: requiredTagIdsSchema.optional(),
};

export const generationPreviewSchema = z.union([
    z.strictObject({ ...sections, ...options, voice: studioVoiceSchema.optional() }).refine(withinLimit),
    z.strictObject({ text: arabic.optional(), ...options }),
]);

export const confirmationSchema = z.object({
    body: z.strictObject({
        confirmationId: z.uuid(),
    }),
});
