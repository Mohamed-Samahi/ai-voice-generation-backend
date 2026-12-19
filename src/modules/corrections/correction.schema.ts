import { z } from 'zod';

export const correctionPreviewSchema =
    z.strictObject({
        wordIds: z.array(
            z.string()
                .regex(/^w\d+$/)
                .max(20),
        )
            .min(1)
            .max(500),
    });

export const confirmCorrectionSchema =
    z.object({
        body: z.strictObject({
            confirmationId:
                z.uuid(),

            audioRevision:
                z.number()
                    .int()
                    .positive(),

            allowDictionaryCreation:
                z.boolean().default(false),
        }),
    });

export const dismissCorrectionSchema =
    z.object({
        body: z.strictObject({
            confirmationId:
                z.uuid(),
        }),
    });

export type ConfirmCorrectionInput =
    z.output<
        typeof confirmCorrectionSchema
    >['body'];

export const applyCorrectionSchema =
    z.object({
        body: z.strictObject({
            confirmationId:
                z.uuid(),

            audioRevision:
                z.number()
                    .int()
                    .positive(),
        }),
    });