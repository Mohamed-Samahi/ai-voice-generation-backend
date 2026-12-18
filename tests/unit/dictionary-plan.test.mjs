import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    planDictionaryMutations,
} from '../../src/modules/dictionaries/dictionary.plan.ts';

describe('Pronunciation dictionary mutation planning', () => {
    it('inserts a missing pronunciation rule', () => {
        const plan = planDictionaryMutations(
            [],

            [
                {
                    text: 'عَلَمٌ',

                    alias: 'عَلَمْ',
                },
            ],
        );

        expect(plan.inserted).toBe(1);

        expect(plan.replaced).toBe(0);

        expect(plan.mutations)
            .toHaveLength(1);
    });

    it('replaces an existing unsuccessful pronunciation', () => {
        const existing = [
            {
                type: 'alias',

                text: 'الْأَمَانَةُ',

                alias: 'الْأَمَانَةْ',
            },
        ];

        const plan = planDictionaryMutations(
            existing,

            [
                {
                    text: 'الْأَمَانَةُ',

                    alias: 'الْأَمَانَهْ',
                },
            ],
        );

        expect(plan.replaced).toBe(1);

        expect(plan.inserted).toBe(0);

        expect(plan.mutations[0].alias)
            .toBe('الْأَمَانَهْ');
    });

    it('skips an identical pronunciation without another write', () => {
        const plan = planDictionaryMutations(
            [
                {
                    type: 'alias',

                    text: 'عَلَمٌ',

                    alias: 'عَلَمْ',
                },
            ],

            [
                {
                    text: 'عَلَمٌ',

                    alias: 'عَلَمْ',
                },
            ],
        );

        expect(plan.unchanged).toBe(1);

        expect(plan.mutations)
            .toEqual([]);
    });

    it('deduplicates repeated selections of the same word', () => {
        const correction = {
            text: 'عِلْمٌ',

            alias: 'عِلْمْ',
        };

        const plan = planDictionaryMutations(
            [],

            Array(5).fill(correction),
        );

        expect(plan.inserted).toBe(1);

        expect(plan.mutations)
            .toHaveLength(1);
    });

    it('rejects conflicting proposed aliases for the same word', () => {
        expect(() =>
            planDictionaryMutations(
                [],

                [
                    {
                        text: 'قَدَّرَ',

                        alias: 'قَدَّرْ',
                    },

                    {
                        text: 'قَدَّرَ',

                        alias: 'قَدَرَ',
                    },
                ],
            ),
        ).toThrow(
            'DICTIONARY_RULE_CONFLICT',
        );
    });

    it('keeps differently vocalized Arabic words independent', () => {
        const plan = planDictionaryMutations(
            [
                {
                    type: 'alias',

                    text: 'عَلَمٌ',

                    alias: 'عَلَمْ',
                },
            ],

            [
                {
                    text: 'عِلْمٌ',

                    alias: 'عِلْمْ',
                },
            ],
        );

        expect(plan.inserted).toBe(1);

        expect(plan.replaced).toBe(0);
    });

    it('rejects overwriting existing phoneme rules', () => {
        expect(() =>
            planDictionaryMutations(
                [
                    {
                        type: 'phoneme',

                        text: 'عَلَمٌ',

                        alphabet: 'ipa',

                        phoneme: 'ʕalam',
                    },
                ],

                [
                    {
                        text: 'عَلَمٌ',

                        alias: 'عَلَمْ',
                    },
                ],
            ),
        ).toThrow(
            'DICTIONARY_RULE_CONFLICT',
        );
    });

    it('rejects narration tags inside pronunciation aliases', () => {
        expect(() =>
            planDictionaryMutations(
                [],

                [
                    {
                        text: 'عَلَمٌ',

                        alias: '[calm] عَلَمْ',
                    },
                ],
            ),
        ).toThrow(
            'DICTIONARY_RULE_INVALID',
        );
    });

    it('rejects unchanged pronunciation proposals', () => {
        expect(() =>
            planDictionaryMutations(
                [],

                [
                    {
                        text: 'عَلَمٌ',

                        alias: 'عَلَمٌ',
                    },
                ],
            ),
        ).toThrow(
            'DICTIONARY_RULE_INVALID',
        );
    });

    it('preserves existing rule matching behavior', () => {
        const plan = planDictionaryMutations(
            [
                {
                    type: 'alias',

                    text: 'عَلَمٌ',

                    alias: 'عَلَمْ',

                    caseSensitive: false,

                    wordBoundaries: false,
                },
            ],

            [
                {
                    text: 'عَلَمٌ',

                    alias: 'عَلَمُ',
                },
            ],
        );

        expect(plan.mutations[0])
            .toEqual({
                text: 'عَلَمٌ',

                alias: 'عَلَمُ',

                caseSensitive: false,

                wordBoundaries: false,
            });
    });

    it('does not include unrelated dictionary entries in the write payload', () => {
        const existing = [
            {
                type: 'alias',

                text: 'عَلَمٌ',

                alias: 'عَلَمْ',
            },

            {
                type: 'alias',

                text: 'عِلْمٌ',

                alias: 'عِلْمْ',
            },
        ];

        const original =
            structuredClone(existing);

        const plan = planDictionaryMutations(
            existing,

            [
                {
                    text: 'عَلَمٌ',

                    alias: 'عَلَمُ',
                },
            ],
        );

        expect(plan.mutations)
            .toHaveLength(1);

        expect(plan.mutations[0].text)
            .toBe('عَلَمٌ');

        expect(existing)
            .toEqual(original);
    });
});