import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    dictionaryFingerprint,
    expectedDictionaryFingerprint,
    dictionaryMatches,
} from '../../src/modules/dictionaries/dictionary.reconciliation.ts';

const rules = [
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

describe('Dictionary reconciliation', () => {
    it('accepts identical rules returned in a different order', () => {
        const expected =
            dictionaryFingerprint(rules);

        expect(
            dictionaryMatches(
                [...rules].reverse(),

                expected,
            ),
        ).toBe(true);
    });

    it('detects modification of unrelated rules despite an identical count', () => {
        const expected =
            dictionaryFingerprint(rules);

        const modified = [
            rules[0],

            {
                ...rules[1],

                alias: 'عِلْمُ',
            },
        ];

        expect(
            dictionaryMatches(
                modified,

                expected,
            ),
        ).toBe(false);
    });

    it('detects omitted pronunciation rules', () => {
        const expected =
            dictionaryFingerprint(rules);

        expect(
            dictionaryMatches(
                [rules[0]],

                expected,
            ),
        ).toBe(false);
    });

    it('detects a partially completed update', () => {
        const expected =
            expectedDictionaryFingerprint(
                rules,

                [
                    {
                        text: 'عَلَمٌ',

                        alias: 'عَلَمُ',
                    },

                    {
                        text: 'قَدَّرَ',

                        alias: 'قَدَّرْ',
                    },
                ],
            );

        const partial = [
            {
                ...rules[0],

                alias: 'عَلَمُ',
            },

            rules[1],
        ];

        expect(
            dictionaryMatches(
                partial,

                expected,
            ),
        ).toBe(false);
    });

    it('preserves Tashkeel differences during reconciliation', () => {
        const expected =
            dictionaryFingerprint([
                rules[0],
            ]);

        expect(
            dictionaryMatches(
                [rules[1]],

                expected,
            ),
        ).toBe(false);
    });

    it('detects changes to existing matching options', () => {
        const expected =
            dictionaryFingerprint(rules);

        const modified = [
            {
                ...rules[0],

                wordBoundaries: false,
            },

            rules[1],
        ];

        expect(
            dictionaryMatches(
                modified,

                expected,
            ),
        ).toBe(false);
    });

    it('accepts explicit provider defaults', () => {
        const expected =
            dictionaryFingerprint(rules);

        const expanded = rules.map(rule => ({
            ...rule,

            caseSensitive: true,

            wordBoundaries: true,
        }));

        expect(
            dictionaryMatches(
                expanded,

                expected,
            ),
        ).toBe(true);
    });

    it('preserves unrelated phoneme rules during alias updates', () => {
        const phoneme = {
            type: 'phoneme',

            text: 'Example',

            alphabet: 'ipa',

            phoneme: 'ɪɡˈzɑːmpəl',
        };

        const expected =
            expectedDictionaryFingerprint(
                [
                    ...rules,
                    phoneme,
                ],

                [
                    {
                        text: 'عَلَمٌ',

                        alias: 'عَلَمُ',
                    },
                ],
            );

        const actual = [
            {
                ...rules[0],

                alias: 'عَلَمُ',
            },

            rules[1],

            phoneme,
        ];

        expect(
            dictionaryMatches(
                actual,

                expected,
            ),
        ).toBe(true);
    });
});