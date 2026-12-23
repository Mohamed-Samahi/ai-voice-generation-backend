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

const editWordId = z.string().max(20).regex(/^w\d+$/);
const pronunciation = z.string().trim().min(1).max(128);

const pronunciationEdit = z.union([
    z.strictObject({ wordId: editWordId, alias: pronunciation }),
    z.strictObject({ wordId: editWordId, waqf: pronunciation, wasl: pronunciation }),
]);

export const applyCorrectionSchema = z.object({
    body: z.strictObject({
        confirmationId: z.uuid(),
        audioRevision: z.number().int().positive(),
        edits: z.array(pronunciationEdit).min(1).max(100).optional(),
    }),
});

export type ApplyCorrectionInput = z.output<typeof applyCorrectionSchema>['body'];
