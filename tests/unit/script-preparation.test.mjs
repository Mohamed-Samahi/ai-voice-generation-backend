import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    indexScript,
} from '../../src/modules/scripts/script.text.ts';

import {
    prepareNarration,
} from '../../src/modules/scripts/script.preparation.ts';

import {
    selectCorrectionTargets,
} from '../../src/modules/corrections/correction.selection.ts';

function createPlan(overrides = {}) {
    return {
        placements: [
            {
                wordId: 'w0',
                tag: 'calm',
            },
        ],

        excludedSentenceIds: [],

        commentarySentenceIds: [],

        protectedWordIds: [],

        tashkeelAdjustments: [],

        conjunctionWordIds: [],

        ...overrides,
    };
}

function prepare(text, decisions = {}) {
    return prepareNarration(
        text,

        indexScript(text),

        createPlan(decisions),
    );
}

function findWord(sentences, text) {
    const word = sentences
        .flatMap(sentence => sentence.words)
        .find(word => word.text === text);

    if (!word) {
        throw new Error(
            `Missing test word: ${text}`,
        );
    }

    return word;
}

describe('Arabic narration preparation', () => {
    it('preserves the complete Hadeeth and narrator chain', () => {
        const text =
            'عَنْ عَدِيِّ بْنِ عَمِيرَةَ، قَالَ:\n' +
            '«مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ عَلَى عَمَلٍ»';

        const result = prepare(text);

        expect(result.generatedScript)
            .toBe('[calm] ' + text);
    });

    it('rejects changes to Hadeeth Tashkeel even when Gemini misclassifies it', () => {
        const text =
            '«مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ»';

        const indexed = indexScript(text);

        const word = findWord(
            indexed,
            'مَنِ',
        );

        expect(() =>
            prepare(text, {
                commentarySentenceIds:
                    indexed.map(sentence => sentence.id),

                tashkeelAdjustments: [
                    {
                        wordId: word.id,
                        text: 'مَنْ',
                    },
                ],
            }),
        ).toThrow();
    });

    it('rejects changes to narrator chain Tashkeel', () => {
        const text =
            'عَنْ عَدِيِّ بْنِ عَمِيرَةَ، قَالَ:\n' +
            '«مَنِ اسْتَعْمَلْنَاهُ»';

        const indexed = indexScript(text);

        const word = findWord(
            indexed,
            'عَنْ',
        );

        expect(() =>
            prepare(text, {
                commentarySentenceIds:
                    indexed.map(sentence => sentence.id),

                tashkeelAdjustments: [
                    {
                        wordId: word.id,
                        text: 'عَنِ',
                    },
                ],
            }),
        ).toThrow();
    });

    it('protects repeated Hadeeth quotations inside commentary', () => {
        const text =
            '«مَنِ اسْتَعْمَلْنَاهُ».\n' +
            'هَلْ تَدَبَّرْتَ قَوْلَهُ: «يَأْتِي بِهِ يَوْمَ الْقِيَامَةِ»؟';

        const indexed = indexScript(text);

        const word = findWord(
            indexed,
            'يَأْتِي',
        );

        expect(() =>
            prepare(text, {
                commentarySentenceIds:
                    indexed.map(sentence => sentence.id),

                tashkeelAdjustments: [
                    {
                        wordId: word.id,
                        text: 'يُأْتِي',
                    },
                ],
            }),
        ).toThrow();
    });

    it('protects religious words identified by Gemini without quotation marks', () => {
        const text = 'مَنِ اسْتَعْمَلْنَاهُ';

        expect(() =>
            prepare(text, {
                commentarySentenceIds: ['s0'],

                protectedWordIds: ['w0'],

                tashkeelAdjustments: [
                    {
                        wordId: 'w0',
                        text: 'مَنْ',
                    },
                ],
            }),
        ).toThrow();
    });

    it('adds missing Tashkeel to explanatory commentary', () => {
        const text =
            'الأمانة عظيمة.';

        const result = prepare(text, {
            commentarySentenceIds: ['s0'],

            tashkeelAdjustments: [
                {
                    wordId: 'w0',
                    text: 'الْأَمَانَةُ',
                },
                {
                    wordId: 'w1',
                    text: 'عَظِيمَةٌ',
                },
            ],
        });

        expect(result.generatedScript)
            .toBe('[calm] الْأَمَانَةُ عَظِيمَةٌ.');
    });

    it('corrects commentary Tashkeel without replacing letters', () => {
        const result = prepare(
            'الْأَمَانَةَ عَظِيمَةٌ.',
            {
                commentarySentenceIds: ['s0'],

                tashkeelAdjustments: [
                    {
                        wordId: 'w0',
                        text: 'الْأَمَانَةُ',
                    },
                ],
            },
        );

        expect(result.generatedScript)
            .toBe('[calm] الْأَمَانَةُ عَظِيمَةٌ.');
    });

    it('rejects replacing commentary words with synonyms', () => {
        expect(() =>
            prepare('الأمانة عظيمة.', {
                commentarySentenceIds: ['s0'],

                tashkeelAdjustments: [
                    {
                        wordId: 'w0',
                        text: 'الصِّدْقُ',
                    },
                ],
            }),
        ).toThrow();
    });

    it('rejects injected narration instructions through Tashkeel changes', () => {
        expect(() =>
            prepare('الأمانة.', {
                commentarySentenceIds: ['s0'],

                tashkeelAdjustments: [
                    {
                        wordId: 'w0',
                        text: '[whispering] الأمانة',
                    },
                ],
            }),
        ).toThrow();
    });

    it('separates grammatical conjunctions and preserves their Tashkeel', () => {
        const result = prepare(
            'قَالَ وَكَتَبَ وَسَلَّمَ.',
            {
                conjunctionWordIds: [
                    'w1',
                    'w2',
                ],
            },
        );

        expect(result.generatedScript)
            .toBe('[calm] قَالَ وَ كَتَبَ وَ سَلَّمَ.');
    });

    it('preserves words beginning with an original واو', () => {
        const text =
            'وَقْتٌ وَجْهٌ وَزْنٌ وَعَدَ وَصَلَ.';

        expect(prepare(text).generatedScript)
            .toBe('[calm] ' + text);
    });

    it('rejects separating words that do not begin with واو', () => {
        expect(() =>
            prepare('قَالَ.', {
                conjunctionWordIds: ['w0'],
            }),
        ).toThrow();
    });

    it('excludes attribution and vocabulary while keeping commentary', () => {
        const text = [
            'الْأَمَانَةُ تَبْدَأُ مِنْ إِبْرَةٍ!',
            '«مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ».',
            'رَوَاهُ مُسْلِمٌ (١٨٣٣).',
            'مِخْيَطًا: إِبْرَةٌ.',
            'غُلُولًا: خِيَانَةُ الْأَمَانَةِ.',
            'هَلْ تَدَبَّرْتَ هَذَا الْحَدِيثَ؟',
        ].join('\n');

        const indexed = indexScript(text);

        const excluded = indexed.filter(
            sentence =>
                /رَوَاهُ|مِخْيَطًا:|غُلُولًا:/u
                    .test(sentence.originalText),
        );

        expect(excluded).toHaveLength(3);

        const result = prepare(text, {
            excludedSentenceIds:
                excluded.map(sentence => sentence.id),
        });

        expect(result.generatedScript)
            .toContain('الْأَمَانَةُ تَبْدَأُ');

        expect(result.generatedScript)
            .toContain('مَنِ اسْتَعْمَلْنَاهُ');

        expect(result.generatedScript)
            .toContain('هَلْ تَدَبَّرْتَ');

        expect(result.generatedScript)
            .not.toContain('رَوَاهُ');

        expect(result.generatedScript)
            .not.toContain('١٨٣٣');

        expect(result.generatedScript)
            .not.toContain('مِخْيَطًا:');

        expect(result.generatedScript)
            .not.toContain('غُلُولًا:');
    });

    it('rejects accidental exclusion of protected Hadeeth', () => {
        expect(() =>
            prepare('«مَنِ اسْتَعْمَلْنَاهُ».', {
                excludedSentenceIds: ['s0'],
            }),
        ).toThrow();
    });

    it('preserves tag positions after conjunction separation', () => {
        const result = prepare(
            'قَالَ وَكَتَبَ الْخَبَرَ.',
            {
                conjunctionWordIds: ['w1'],

                placements: [
                    {
                        wordId: 'w0',
                        tag: 'calm',
                    },
                    {
                        wordId: 'w2',
                        tag: 'serious',
                    },
                ],
            },
        );

        expect(result.generatedScript)
            .toBe(
                '[calm] قَالَ وَ كَتَبَ [serious] الْخَبَرَ.',
            );
    });

    it('keeps dictionary correction selection aligned with spoken words', () => {
        const result = prepare(
            'قَالَ وَكَتَبَ.',
            {
                conjunctionWordIds: ['w1'],
            },
        );

        const word = findWord(
            result.sentences,
            'كَتَبَ',
        );

        const selection =
            selectCorrectionTargets(
                result.sentences,

                [word.id],
            );

        expect(selection.targets[0].text)
            .toBe('كَتَبَ');

        expect(selection.sentenceIds)
            .toEqual(['s0']);
    });

    it('rejects invented commentary identifiers', () => {
        expect(() =>
            prepare('الْأَمَانَةُ.', {
                commentarySentenceIds: ['s999'],
            }),
        ).toThrow();
    });

    it('rejects invented word identifiers', () => {
        expect(() =>
            prepare('الْأَمَانَةُ.', {
                conjunctionWordIds: ['w999'],
            }),
        ).toThrow();
    });

    it('rejects duplicated Tashkeel adjustments', () => {
        expect(() =>
            prepare('الأمانة.', {
                commentarySentenceIds: ['s0'],

                tashkeelAdjustments: [
                    {
                        wordId: 'w0',
                        text: 'الْأَمَانَةُ',
                    },
                    {
                        wordId: 'w0',
                        text: 'الْأَمَانَةَ',
                    },
                ],
            }),
        ).toThrow();
    });

    it('does not mutate the original indexed text', () => {
        const text = 'الأمانة وَكَتَبَ.';

        const indexed = indexScript(text);

        const original = structuredClone(indexed);

        prepareNarration(
            text,

            indexed,

            createPlan({
                commentarySentenceIds: ['s0'],

                conjunctionWordIds: ['w1'],

                tashkeelAdjustments: [
                    {
                        wordId: 'w0',
                        text: 'الْأَمَانَةُ',
                    },
                ],
            }),
        );

        expect(indexed).toEqual(original);
    });
});