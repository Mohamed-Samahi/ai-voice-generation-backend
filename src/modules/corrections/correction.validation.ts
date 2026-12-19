import { z } from 'zod';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    dictionaryKey,
} from '../dictionaries/dictionary.match.ts';

import type {
    CorrectionTarget,
    ProposedAlias,
} from './correction.types.ts';

export const correctionOutputSchema =
    z.strictObject({
        corrections: z.array(
            z.union([
                z.strictObject({
                    wordId: z.string(),

                    alias: z.string(),
                }),

                z.strictObject({
                    wordId: z.string(),

                    waqf: z.string(),

                    wasl: z.string(),
                }),
            ]),
        ),
    });

export type CorrectionOutput = z.infer<
    typeof correctionOutputSchema
>;

function validateAlias(
    alias: string,
): void {
    const validCharacters =
        /^[\p{Script=Arabic}\p{Script=Latin}\p{M}ʿʾˤ '’.\-]+$/u;

    const invalid =
        alias.length === 0 ||

        alias.length > 128 ||

        alias.trim() !== alias ||

        !validCharacters.test(alias) ||

        !/\p{L}/u.test(alias) ||

        /\p{C}/u.test(alias) ||

        /\p{N}/u.test(alias) ||

        / {2,}/u.test(alias) ||

        /\.{2,}/u.test(alias) ||

        /(^\.|\.$)/u.test(alias) ||

        alias.split(' ').length > 5;

    if (invalid) {
        throw new AppError(
            'CORRECTION_INVALID_OUTPUT',
        );
    }
}

export function validateCorrectionOutput(
    targets: readonly CorrectionTarget[],

    output: unknown,
): ProposedAlias[] {
    const parsed =
        correctionOutputSchema.safeParse(
            output,
        );

    if (!parsed.success) {
        throw new AppError(
            'CORRECTION_INVALID_OUTPUT',
        );
    }

    const corrections =
        parsed.data.corrections;

    if (corrections.length !== targets.length) {
        throw new AppError(
            'CORRECTION_INVALID_OUTPUT',
        );
    }

    const expected = new Map(
        targets.map(target => [
            target.wordId,

            target,
        ]),
    );

    const resolved = new Map<
        string,
        ProposedAlias
    >();

    const consistency = new Map<
        string,
        string
    >();

    for (const correction of corrections) {
        const target = expected.get(
            correction.wordId,
        );

        if (
            !target ||
            resolved.has(correction.wordId)
        ) {
            throw new AppError(
                'CORRECTION_INVALID_OUTPUT',
            );
        }

        const originalKey =
            dictionaryKey(target.text);

        let alias: string;

        let signature: string;

        let contextual:
            ProposedAlias['contextual'];

        if ('alias' in correction) {
            if (target.existingVariants) {
                throw new AppError(
                    'CORRECTION_CONFLICT',
                );
            }

            alias = correction.alias;

            validateAlias(alias);

            signature = JSON.stringify([
                'general',

                dictionaryKey(alias),
            ]);
        } else {
            validateAlias(correction.waqf);

            validateAlias(correction.wasl);

            if (
                dictionaryKey(correction.waqf) ===
                dictionaryKey(correction.wasl)
            ) {
                throw new AppError(
                    'CORRECTION_INVALID_OUTPUT',
                );
            }

            contextual = {
                word: target.text,

                waqf: correction.waqf,

                wasl: correction.wasl,
            };

            alias = contextual[
                target.readingMode
            ];

            signature = JSON.stringify([
                'contextual',

                dictionaryKey(correction.waqf),

                dictionaryKey(correction.wasl),
            ]);
        }

        const aliasKey =
            dictionaryKey(alias);

        if (
            aliasKey === originalKey ||

            target.previousAliases.some(
                previous =>
                    dictionaryKey(previous) ===
                    aliasKey,
            )
        ) {
            throw new AppError(
                'CORRECTION_REPEATED_ALIAS',
            );
        }

        const previous =
            consistency.get(originalKey);

        if (
            previous !== undefined &&
            previous !== signature
        ) {
            throw new AppError(
                'CORRECTION_CONFLICT',
            );
        }

        consistency.set(
            originalKey,

            signature,
        );

        resolved.set(
            target.wordId,

            {
                wordId:
                    target.wordId,

                sentenceId:
                    target.sentenceId,

                originalWord:
                    target.text,

                alias,

                ...(contextual && {
                    contextual,
                }),
            },
        );
    }

    return targets.map(target => {
        const result = resolved.get(
            target.wordId,
        );

        if (!result) {
            throw new AppError(
                'CORRECTION_INVALID_OUTPUT',
            );
        }

        return result;
    });
}