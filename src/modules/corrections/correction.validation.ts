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
            z.strictObject({
                wordId: z.string(),

                alias: z.string(),
            }),
        ),
    });

export type CorrectionOutput = z.infer<
    typeof correctionOutputSchema
>;

function validateAlias(
    alias: string,
): void {
    const validCharacters =
        /^[\p{Script=Arabic}\p{Script=Latin}\p{M} '’\-]+$/u;

    const invalid =
        alias.length === 0 ||

        alias.length > 128 ||

        alias.trim() !== alias ||

        !validCharacters.test(alias) ||

        !/\p{L}/u.test(alias) ||

        /\p{C}/u.test(alias) ||

        /\p{N}/u.test(alias) ||

        / {2,}/u.test(alias) ||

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

    if (
        corrections.length !==
        targets.length
    ) {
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

    const aliasesByWord = new Map<
        string,
        string
    >();

    const resolved = new Map<
        string,
        ProposedAlias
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

        const alias =
            correction.alias;

        validateAlias(alias);

        const originalKey =
            dictionaryKey(target.text);

        const aliasKey =
            dictionaryKey(alias);

        if (aliasKey === originalKey) {
            throw new AppError(
                'CORRECTION_REPEATED_ALIAS',
            );
        }

        const previouslyAttempted =
            target.previousAliases.some(
                previous =>
                    dictionaryKey(previous) ===
                    aliasKey,
            );

        if (previouslyAttempted) {
            throw new AppError(
                'CORRECTION_REPEATED_ALIAS',
            );
        }

        const previousAlias =
            aliasesByWord.get(originalKey);

        if (
            previousAlias !== undefined &&
            previousAlias !== aliasKey
        ) {
            throw new AppError(
                'CORRECTION_CONFLICT',
            );
        }

        aliasesByWord.set(
            originalKey,

            aliasKey,
        );

        resolved.set(
            correction.wordId,

            {
                wordId:
                    target.wordId,

                sentenceId:
                    target.sentenceId,

                originalWord:
                    target.text,

                alias,
            },
        );
    }

    return targets.map(target => {
        const correction = resolved.get(
            target.wordId,
        );

        if (!correction) {
            throw new AppError(
                'CORRECTION_INVALID_OUTPUT',
            );
        }

        return correction;
    });
}