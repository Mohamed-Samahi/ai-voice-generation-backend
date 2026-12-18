import { z } from 'zod';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import type {
    DictionaryRule,
} from '../../shared/elevenlabs/elevenlabs.resources.ts';

import {
    buildDictionaryIndex,
    dictionaryKey,
    matchDictionaryWord,
} from './dictionary.match.ts';

const pronunciationTextSchema = z.string()
    .min(1)
    .max(256)
    .refine(value =>
        value.trim() === value,
    )
    .refine(value =>
        !/[\[\]<>\r\n]/u.test(value),
    )
    .refine(value =>
        /\p{L}/u.test(value),
    );

const correctionSchema = z.strictObject({
    text: pronunciationTextSchema.refine(
        value =>
            /\p{Script=Arabic}/u.test(value),
    ),

    alias: pronunciationTextSchema,
});

const correctionsSchema = z.array(
    correctionSchema,
)
    .min(1)
    .max(100);

export type PronunciationCorrection =
    z.infer<typeof correctionSchema>;

export interface AliasMutation {
    text: string;

    alias: string;

    caseSensitive?: boolean;

    wordBoundaries?: boolean;
}

export interface DictionaryMutationPlan {
    mutations: AliasMutation[];

    inserted: number;

    replaced: number;

    unchanged: number;
}

export function planDictionaryMutations(
    existingRules: readonly DictionaryRule[],

    corrections:
        readonly PronunciationCorrection[],
): DictionaryMutationPlan {
    const parsed =
        correctionsSchema.safeParse(
            corrections,
        );

    if (!parsed.success) {
        throw new AppError(
            'DICTIONARY_RULE_INVALID',
        );
    }

    const index = buildDictionaryIndex(
        existingRules,
    );

    const unique = new Map<
        string,
        PronunciationCorrection
    >();

    for (const correction of parsed.data) {
        const key = dictionaryKey(
            correction.text,
        );

        if (
            key === dictionaryKey(
                correction.alias,
            )
        ) {
            throw new AppError(
                'DICTIONARY_RULE_INVALID',
            );
        }

        const previous = unique.get(key);

        if (
            previous &&
            dictionaryKey(previous.alias) !==
            dictionaryKey(correction.alias)
        ) {
            throw new AppError(
                'DICTIONARY_RULE_CONFLICT',
            );
        }

        if (!previous) {
            unique.set(
                key,

                correction,
            );
        }
    }

    const plan: DictionaryMutationPlan = {
        mutations: [],

        inserted: 0,

        replaced: 0,

        unchanged: 0,
    };

    for (const correction of unique.values()) {
        const match = matchDictionaryWord(
            index,

            correction.text,
        );

        if (match.status === 'multiple') {
            throw new AppError(
                'DICTIONARY_RULE_CONFLICT',
            );
        }

        if (match.status === 'missing') {
            plan.mutations.push({
                text: correction.text,

                alias: correction.alias,
            });

            plan.inserted++;

            continue;
        }

        const existing = match.rules[0];

        /**
         * Never silently convert an existing
         * phoneme rule into an alias rule.
         */
        if (existing.type !== 'alias') {
            throw new AppError(
                'DICTIONARY_RULE_CONFLICT',
            );
        }

        if (
            dictionaryKey(existing.alias) ===
            dictionaryKey(correction.alias)
        ) {
            plan.unchanged++;

            continue;
        }

        /**
         * Preserve the exact original provider
         * key and matching configuration.
         */
        plan.mutations.push({
            text: existing.text,

            alias: correction.alias,

            caseSensitive:
                existing.caseSensitive,

            wordBoundaries:
                existing.wordBoundaries,
        });

        plan.replaced++;
    }

    return plan;
}