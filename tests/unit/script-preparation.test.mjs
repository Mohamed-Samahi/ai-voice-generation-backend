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

    it('surfaces model vocalization for review', () => {
        const text = '«مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ»';

        const indexed = indexScript(text);

        const word = findWord(indexed, 'مَنِ');

        const result = prepare(text, {
            commentarySentenceIds:
                indexed.map(sentence => sentence.id),

            tashkeelAdjustments: [
                {
                    wordId: word.id,
                    text: 'مَنْ',
                },
            ],
        });

        expect(result.generatedScript)
            .toBe(text.replace('مَنِ', 'مَنْ').replace(/^«/u, '«[calm] '));
    });

    it('allows narrator vocalization to reach review', () => {
        const text =
            'عَنْ عَدِيِّ بْنِ عَمِيرَةَ، قَالَ:\n' +
            '«مَنِ اسْتَعْمَلْنَاهُ»';

        const indexed = indexScript(text);

        const word = findWord(indexed, 'عَنْ');

        const result = prepare(text, {
            commentarySentenceIds:
                indexed.map(sentence => sentence.id),

            tashkeelAdjustments: [
                {
                    wordId: word.id,
                    text: 'عَنِ',
                },
            ],
        });

        expect(result.generatedScript)
            .toBe('[calm] ' + text.replace('عَنْ', 'عَنِ'));
    });

    it('returns repeated quotation marks for review', () => {
        const text =
            '«مَنِ اسْتَعْمَلْنَاهُ».\n' +
            'هَلْ تَدَبَّرْتَ قَوْلَهُ: «يَأْتِي بِهِ يَوْمَ الْقِيَامَةِ»؟';

        const indexed = indexScript(text);

        const word = findWord(indexed, 'يَأْتِي');

        const result = prepare(text, {
            commentarySentenceIds:
                indexed.map(sentence => sentence.id),

            tashkeelAdjustments: [
                {
                    wordId: word.id,
                    text: 'يُأْتِي',
                },
            ],
        });

        expect(result.generatedScript)
            .toBe(text.replace('يَأْتِي', 'يُأْتِي').replace(/^«/u, '«[calm] '));
    });

    it('does not reject model-marked words', () => {
        const text =
            '«الْأَمَانَةُ».\n' +
            'مَنِ اسْتَعْمَلْنَاهُ';

        const indexed = indexScript(text);

        const word = findWord(indexed, 'مَنِ');

        const result = prepare(text, {
            commentarySentenceIds: ['s1'],

            protectedWordIds: [word.id],

            tashkeelAdjustments: [
                {
                    wordId: word.id,
                    text: 'مَنْ',
                },
            ],
        });

        expect(result.generatedScript)
            .toBe(text.replace('مَنِ', 'مَنْ').replace(/^«/u, '«[calm] '));
    });

    it('adds missing Tashkeel to editable commentary', () => {
        const text = '«الْحَدِيثُ».\nالأمانة عظيمة.';

        const indexed = indexScript(text);

        const result = prepare(text, {
            commentarySentenceIds: ['s1'],

            tashkeelAdjustments: [
                {
                    wordId: findWord(
                        indexed,
                        'الأمانة',
                    ).id,

                    text: 'الْأَمَانَةُ',
                },
                {
                    wordId: findWord(
                        indexed,
                        'عظيمة',
                    ).id,

                    text: 'عَظِيمَةٌ',
                },
            ],
        });

        expect(result.generatedScript).toBe(
            '«[calm] الْحَدِيثُ».\nالْأَمَانَةُ عَظِيمَةٌ.',
        );
    });

    it('exposes vocalization in both sections for review', () => {
        const text =
            '«مَنِ اسْتَعْمَلْنَاهُ».\n' +
            'الْأَمَانَةَ عَظِيمَةٌ.';

        const indexed = indexScript(text);

        const result = prepare(text, {
            commentarySentenceIds: ['s0', 's1'],

            tashkeelAdjustments: [
                {
                    wordId: findWord(
                        indexed,
                        'مَنِ',
                    ).id,

                    text: 'مَنْ',
                },
                {
                    wordId: findWord(
                        indexed,
                        'الْأَمَانَةَ',
                    ).id,

                    text: 'الْأَمَانَةُ',
                },
            ],
        });

        expect(result.generatedScript).toBe(
            '«[calm] مَنْ اسْتَعْمَلْنَاهُ».\n' +
            'الْأَمَانَةُ عَظِيمَةٌ.',
        );
    });

    it('rejects replacing editable commentary words with synonyms', () => {
        const text = '«الْحَدِيثُ».\nالأمانة عظيمة.';

        const indexed = indexScript(text);

        expect(() =>
            prepare(text, {
                commentarySentenceIds: ['s1'],

                tashkeelAdjustments: [
                    {
                        wordId: findWord(
                            indexed,
                            'الأمانة',
                        ).id,

                        text: 'الصِّدْقُ',
                    },
                ],
            }),
        ).toThrow();
    });

    it('rejects injected narration instructions through editable Tashkeel changes', () => {
        const text = '«الْحَدِيثُ».\nالأمانة.';

        const indexed = indexScript(text);

        expect(() =>
            prepare(text, {
                commentarySentenceIds: ['s1'],

                tashkeelAdjustments: [
                    {
                        wordId: findWord(
                            indexed,
                            'الأمانة',
                        ).id,

                        text: '[whispering] الأمانة',
                    },
                ],
            }),
        ).toThrow();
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

    it('accepts unchanged fully vocalized commentary', () => {
        const text = 'الْأَمَانَةُ عَظِيمَةٌ.';

        const result = prepare(text, {
            commentarySentenceIds: ['s0'],

            tashkeelAdjustments: [
                {
                    wordId: 'w0',
                    text: 'الْأَمَانَةُ',
                },
            ],
        });

        expect(result.generatedScript).toBe(
            '[calm] ' + text,
        );
    });

    it('reports invalid conjunction decisions precisely', () => {
        expect(() =>
            prepare('الْأَمَانَةُ عَظِيمَةٌ.', {
                conjunctionWordIds: ['w0'],
            }),
        ).toThrow(
            expect.objectContaining({
                code: 'INVALID_OUTPUT',
                reason: 'INVALID_CONJUNCTION',
            }),
        );
    });

    it('reports invented identifiers without changing the public error code', () => {
        expect(() =>
            prepare('الْأَمَانَةُ عَظِيمَةٌ.', {
                commentarySentenceIds: ['s999'],
            }),
        ).toThrow(
            expect.objectContaining({
                code: 'INVALID_OUTPUT',
                reason: 'UNKNOWN_IDENTIFIER',
            }),
        );
    });

    it('discards attempted spelling changes to protected Hadeeth text', () => {
        const text =
            '«يَأْتِي بِهِ يَوْمَ الْقِيَامَةِ».';

        const result = prepare(text, {
            commentarySentenceIds: ['s0'],

            tashkeelAdjustments: [
                {
                    wordId: 'w0',
                    text: 'يَأْتِى',
                },
            ],
        });

        expect(result.generatedScript)
            .toBe(text.replace(/^«/u, '«[calm] '));
    });

    it('preserves protected conjunctions without inserting spaces', () => {
        const text =
            '«وَسَلَّمَ وَقَالَ».';

        const result = prepare(text, {
            conjunctionWordIds: ['w0', 'w1'],
        });

        expect(result.generatedScript)
            .toBe(text.replace(/^«/u, '«[calm] '));
    });

    it('accepts a draft without quotation marks', () => {
        const text = 'مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ.';

        const result = prepare(text, {
            commentarySentenceIds: ['s0'],

            tashkeelAdjustments: [
                {
                    wordId: 'w0',
                    text: 'مَنْ',
                },
            ],
        });

        expect(result.generatedScript)
            .toBe('[calm] ' + text.replace('مَنِ', 'مَنْ'));
    });

    it('accepts a draft with an unclosed quotation', () => {
        const text =
            '«مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ.';

        const result = prepare(text, {
            commentarySentenceIds: ['s0'],

            tashkeelAdjustments: [
                {
                    wordId: 'w0',
                    text: 'مَنْ',
                },
            ],
        });

        expect(result.generatedScript)
            .toBe(text.replace('مَنِ', 'مَنْ').replace(/^«/u, '«[calm] '));
    });

    it('ignores identical adjustments on protected words', () => {
        const text = '«الْأَمَانَةُ».';

        const result = prepare(text, {
            commentarySentenceIds: ['s0'],

            tashkeelAdjustments: [
                {
                    wordId: 'w0',
                    text: 'الْأَمَانَةُ',
                },
            ],
        });

        expect(result.generatedScript)
            .toBe(text.replace(/^«/u, '«[calm] '));
    });

    it('passes through Unicode mark ordering', () => {
        const text = '«إِنَّ».';

        const result = prepare(text, {
            commentarySentenceIds: ['s0'],

            tashkeelAdjustments: [
                {
                    wordId: 'w0',
                    text: 'إِنَّ',
                },
            ],
        });

        expect(result.generatedScript)
            .toBe(text.replace('إِنَّ', 'إِنَّ').replace(/^«/u, '«[calm] '));
    });

    it('prepares the fully vocalized Amanah narration', () => {
        const text = [
            'الْأَمَانَةُ تَبْدَأُ مِنْ إِبْرَةٍ!',
            'عَنْ عَدِيِّ بْنِ عَمِيرَةَ الْكِنْدِيِّ رَضِيَ اللَّهُ عَنْهُ، قَالَ: سَمِعْتُ رَسُولَ اللَّهِ صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ يَقُولُ:',
            '«مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ عَلَى عَمَلٍ، فَكَتَمَنَا مِخْيَطًا فَمَا فَوْقَهُ كَانَ غُلُولًا يَأْتِي بِهِ يَوْمَ الْقِيَامَةِ».',
            'رَوَاهُ مُسْلِمٌ (١٨٣٣).',
            'مِخْيَطًا: إِبْرَةٌ.',
            'غُلُولًا: خِيَانَةُ الْأَمَانَةِ بِأَخْذِ شَيْءٍ مِمَّا اؤْتُمِنَ عَلَيْهِ بِغَيْرِ حَقٍّ.',
            'هَلْ تَدَبَّرْتَ يَوْمًا قَوْلَهُ صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ: «يَأْتِي بِهِ يَوْمَ الْقِيَامَةِ»؟',
            'هَذِهِ الْإِبْرَةُ الَّتِي رُبَّمَا لَا تَرَى أَنَّهَا تَسْتَحِقُّ مِنْكَ أَنْ تَسْتَأْذِنَ فِي أَخْذِهَا سَتَأْتِي بِهَا يَوْمَ الْقِيَامَةِ بَيْنَ يَدَيْ رَبِّ الْعَالَمِينَ!',
            'وَلَعَلَّ مِنْ رَحْمَةِ اللَّهِ بِنَا أَنْ جَاءَ هَذَا الْحَدِيثُ لِيُوقِظَ قُلُوبَنَا تُجَاهَ أَشْيَاءَ صَغِيرَةٍ فِي أَعْيُنِنَا قَدِ اعْتَدْنَا أَخْذَهَا مِنْ أَمَاكِنِ عَمَلِنَا دُونَ أَنْ نَسْتَشْعِرَ أَنَّهَا مِنْ حُقُوقِ الْعِبَادِ.',
            'فَمَا أَعْظَمَ شَأْنَ الْأَمَانَةِ فِي دِينِنَا حَتَّى إِنَّ إِبْرَةً لَا يَكَادُ يَكُونُ لَهَا وَزْنٌ فِي مَوَازِينِ الدُّنْيَا لَهَا شَأْنٌ فِي حِسَابِ الْآخِرَةِ!',
        ].join('\n');

        const indexed = indexScript(text);

        const excludedSentenceIds = indexed
            .filter(sentence =>
                /رَوَاهُ مُسْلِمٌ|مِخْيَطًا:|غُلُولًا:/u
                    .test(sentence.originalText),
            )
            .map(sentence => sentence.id);

        const commentary = indexed.find(
            sentence =>
                sentence.originalText.includes(
                    'هَذِهِ الْإِبْرَةُ',
                ),
        );

        expect(commentary).toBeDefined();

        const word = findWord(
            [commentary],
            'هَذِهِ',
        );

        const result = prepare(text, {
            excludedSentenceIds,

            commentarySentenceIds: [
                commentary.id,
            ],

            tashkeelAdjustments: [
                {
                    wordId: word.id,
                    text: word.text,
                },
            ],
        });

        expect(result.generatedScript)
            .toContain('الْأَمَانَةُ تَبْدَأُ مِنْ إِبْرَةٍ!');

        expect(result.generatedScript)
            .toContain('مَنِ اسْتَعْمَلْنَاهُ');

        expect(result.generatedScript)
            .toContain('يَأْتِي بِهِ يَوْمَ الْقِيَامَةِ');

        expect(result.generatedScript)
            .toContain('هَذِهِ الْإِبْرَةُ');

        expect(result.generatedScript)
            .toContain('وَزْنٌ');

        expect(result.generatedScript)
            .not.toContain('رَوَاهُ مُسْلِمٌ');

        expect(result.generatedScript)
            .not.toContain('مِخْيَطًا:');

        expect(result.generatedScript)
            .not.toContain('غُلُولًا:');
    });
});
