import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    dictionaryKey,
    buildDictionaryIndex,
    matchDictionaryWord,
} from '../../src/modules/dictionaries/dictionary.match.ts';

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

    {
        type: 'alias',

        text: 'عُلِمَ',

        alias: 'عُلِمَ',
    },

    {
        type: 'alias',

        text: 'علم',

        alias: 'عَلَم',
    },
];

describe('Tashkeel-aware dictionary matching', () => {
    it('distinguishes Arabic words sharing identical base letters', () => {
        const index = buildDictionaryIndex(
            rules,
        );

        expect(index.size)
            .toBe(4);

        for (const rule of rules) {
            const result =
                matchDictionaryWord(
                    index,

                    rule.text,
                );

            expect(result.status)
                .toBe('existing');

            expect(result.rules)
                .toEqual([rule]);
        }
    });

    it('does not match a word with different Tashkeel', () => {
        const index = buildDictionaryIndex([
            {
                type: 'alias',

                text: 'عَلَمٌ',

                alias: 'عَلَمْ',
            },
        ]);

        const result = matchDictionaryWord(
            index,

            'عِلْمٌ',
        );

        expect(result).toEqual({
            status: 'missing',

            rules: [],
        });
    });

    it('distinguishes tanween from a single vowel', () => {
        const index = buildDictionaryIndex([
            {
                type: 'alias',

                text: 'كِتَابٌ',

                alias: 'كِتَابْ',
            },
        ]);

        const result = matchDictionaryWord(
            index,

            'كِتَابُ',
        );

        expect(result.status)
            .toBe('missing');
    });

    it('preserves the distinction introduced by Shadda', () => {
        const index = buildDictionaryIndex([
            {
                type: 'alias',

                text: 'قَدَّرَ',

                alias: 'قَدَّرَ',
            },
        ]);

        const result = matchDictionaryWord(
            index,

            'قَدَرَ',
        );

        expect(result.status)
            .toBe('missing');
    });

    it('does not confuse an unvocalized word with a vocalized word', () => {
        const index = buildDictionaryIndex([
            {
                type: 'alias',

                text: 'عِلْمٌ',

                alias: 'عِلْمْ',
            },
        ]);

        const result = matchDictionaryWord(
            index,

            'علم',
        );

        expect(result.status)
            .toBe('missing');
    });

    it('matches canonically equivalent combining mark order', () => {
        const first =
            'د\u0651\u064E';

        const second =
            'د\u064E\u0651';

        expect(first)
            .not.toBe(second);

        expect(dictionaryKey(first))
            .toBe(dictionaryKey(second));

        const index = buildDictionaryIndex([
            {
                type: 'alias',

                text: first,

                alias: 'دَّ',
            },
        ]);

        const result = matchDictionaryWord(
            index,

            second,
        );

        expect(result.status)
            .toBe('existing');

        expect(result.rules[0].text)
            .toBe(first);
    });

    it('preserves multiple conflicting rules for explicit resolution', () => {
        const index = buildDictionaryIndex([
            {
                type: 'alias',

                text: 'الْأَمَانَةُ',

                alias: 'الْأَمَانَهْ',
            },

            {
                type: 'alias',

                text: 'الْأَمَانَةُ',

                alias: 'الْأَمَانَةْ',
            },
        ]);

        const result = matchDictionaryWord(
            index,

            'الْأَمَانَةُ',
        );

        expect(result.status)
            .toBe('multiple');

        expect(result.rules)
            .toHaveLength(2);
    });

    it('preserves a phoneme rule when an alias shares the same text', () => {
        const index = buildDictionaryIndex([
            {
                type: 'alias',

                text: 'Example',

                alias: 'example pronunciation',
            },

            {
                type: 'phoneme',

                text: 'Example',

                alphabet: 'ipa',

                phoneme: 'ɪɡˈzɑːmpəl',
            },
        ]);

        const result = matchDictionaryWord(
            index,

            'Example',
        );

        expect(result.status)
            .toBe('multiple');

        expect(result.rules)
            .toHaveLength(2);
    });

    it('does not alter original dictionary entries during matching', () => {
        const original = structuredClone(
            rules,
        );

        const index = buildDictionaryIndex(
            rules,
        );

        matchDictionaryWord(
            index,

            'عَلَمٌ',
        );

        expect(rules)
            .toEqual(original);
    });

    it('returns missing for an empty dictionary', () => {
        const index = buildDictionaryIndex(
            [],
        );

        expect(
            matchDictionaryWord(
                index,

                'الْحَمْدُ',
            ),
        ).toEqual({
            status: 'missing',

            rules: [],
        });
    });
});