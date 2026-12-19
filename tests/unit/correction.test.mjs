import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    indexScript,
} from '../../src/modules/scripts/script.text.ts';

import {
    selectCorrectionTargets,
} from '../../src/modules/corrections/correction.selection.ts';

import {
    validateCorrectionOutput,
} from '../../src/modules/corrections/correction.validation.ts';

import {
    correctionSummary,
} from '../../src/modules/corrections/correction.summary.ts';

function targets() {
    return selectCorrectionTargets(
        indexScript(
            'عَلَمٌ عَلَمٌ عِلْمٌ.',
        ),

        ['w0', 'w1'],
    ).targets;
}

describe('Pronunciation correction selection', () => {
    it('selects one exact occurrence of a repeated word', () => {
        const sentences = indexScript(
            'عَلَمٌ عَلَمٌ عَلَمٌ.\nعَلَمٌ جَمِيلٌ.',
        );

        const selection =
            selectCorrectionTargets(
                sentences,

                ['w1'],
            );

        expect(selection.targets)
            .toHaveLength(1);

        expect(selection.targets[0].wordId)
            .toBe('w1');

        expect(selection.targets[0].wordIndex)
            .toBe(1);

        expect(selection.sentenceIds)
            .toEqual(['s0']);

        expect(selection.unchangedSentences)
            .toBe(1);
    });

    it('deduplicates overlapping word selections', () => {
        const selection =
            selectCorrectionTargets(
                indexScript(
                    'عَلَمٌ عَلَمٌ عِلْمٌ.',
                ),

                ['w0', 'w0', 'w1', 'w1'],
            );

        expect(selection.targets)
            .toHaveLength(2);

        expect(selection.sentenceIds)
            .toEqual(['s0']);
    });

    it('rejects invented word IDs', () => {
        expect(() =>
            selectCorrectionTargets(
                indexScript('عَلَمٌ.'),

                ['w999'],
            ),
        ).toThrow(
            'CORRECTION_WORD_NOT_FOUND',
        );
    });

    it('rejects an empty selection', () => {
        expect(() =>
            selectCorrectionTargets(
                indexScript('عَلَمٌ.'),

                [],
            ),
        ).toThrow(
            'CORRECTION_SELECTION_INVALID',
        );
    });

    it('preserves every original character and Arabic diacritic', () => {
        const original =
            'عَلَمٌ عِلْمٌ.\nعُلِمَ الْخَبَرُ؟';

        const sentences = indexScript(
            original,
        );

        const before =
            structuredClone(sentences);

        const selection =
            selectCorrectionTargets(
                sentences,

                ['w0', 'w1', 'w2'],
            );

        expect(
            selection.targets.map(
                target => target.text,
            ),
        ).toEqual([
            'عَلَمٌ',
            'عِلْمٌ',
            'عُلِمَ',
        ]);

        expect(sentences)
            .toEqual(before);

        expect(
            sentences.map(
                sentence =>
                    sentence.originalText,
            ).join(''),
        ).toBe(original);
    });

    it('reports five selected words across two of eighteen sentences', () => {
        const text = Array.from(
            { length: 18 },

            () => 'عَلَمٌ عِلْمٌ خَبَرٌ.',
        ).join('\n');

        const selection =
            selectCorrectionTargets(
                indexScript(text),

                [
                    'w0',
                    'w1',
                    'w2',
                    'w3',
                    'w4',
                ],
            );

        const summary = correctionSummary({
            confirmationId: 'test',

            audioRevision: 1,

            dictionaryAction: 'update',

            selection,
        });

        expect(summary.selectedWordCount)
            .toBe(5);

        expect(summary.totalSentences)
            .toBe(18);

        expect(summary.affectedSentenceCount)
            .toBe(2);

        expect(summary.unchangedSentenceCount)
            .toBe(16);

        expect(summary.affectedSentenceNumbers)
            .toEqual([1, 2]);

        expect(summary.message)
            .toBe(
                'سيُعاد توليد جملتين فقط، وستبقى ١٦ جملة دون تغيير.',
            );
    });

    it('keeps previous unsuccessful aliases available for subsequent attempts', () => {
        const sentences = indexScript(
            'قَدَّرَ اللَّهُ.',
        );

        sentences[0].correctionAttempts.push({
            wordId: 'w0',

            originalWord: 'قَدَّرَ',

            suggestedPronunciation:
                'قَدَّرْ',

            createdAt: new Date(),
        });

        const selection =
            selectCorrectionTargets(
                sentences,

                ['w0'],
            );

        expect(
            selection.targets[0]
                .previousAliases,
        ).toEqual(['قَدَّرْ']);
    });
});

describe('Gemini pronunciation validation', () => {
    it('accepts consistent aliases for repeated words', () => {
        const result =
            validateCorrectionOutput(
                targets(),

                {
                    corrections: [
                        {
                            wordId: 'w0',

                            alias: 'عَلَمْ',
                        },

                        {
                            wordId: 'w1',

                            alias: 'عَلَمْ',
                        },
                    ],
                },
            );

        expect(result)
            .toHaveLength(2);
    });

    it('rejects conflicting aliases for the same vocalized word', () => {
        expect(() =>
            validateCorrectionOutput(
                targets(),

                {
                    corrections: [
                        {
                            wordId: 'w0',

                            alias: 'عَلَمْ',
                        },

                        {
                            wordId: 'w1',

                            alias: 'عَلَمُ',
                        },
                    ],
                },
            ),
        ).toThrow(
            'CORRECTION_CONFLICT',
        );
    });

    it('rejects previously unsuccessful pronunciation alternatives', () => {
        const selected = targets().slice(0, 1);

        selected[0].previousAliases = [
            'عَلَمْ',
        ];

        expect(() =>
            validateCorrectionOutput(
                selected,

                {
                    corrections: [
                        {
                            wordId: 'w0',

                            alias: 'عَلَمْ',
                        },
                    ],
                },
            ),
        ).toThrow(
            'CORRECTION_REPEATED_ALIAS',
        );
    });

    it('rejects the unchanged original pronunciation', () => {
        expect(() =>
            validateCorrectionOutput(
                targets().slice(0, 1),

                {
                    corrections: [
                        {
                            wordId: 'w0',

                            alias: 'عَلَمٌ',
                        },
                    ],
                },
            ),
        ).toThrow(
            'CORRECTION_REPEATED_ALIAS',
        );
    });

    it('rejects a fabricated Gemini word ID', () => {
        expect(() =>
            validateCorrectionOutput(
                targets().slice(0, 1),

                {
                    corrections: [
                        {
                            wordId: 'w999',

                            alias: 'عَلَمْ',
                        },
                    ],
                },
            ),
        ).toThrow(
            'CORRECTION_INVALID_OUTPUT',
        );
    });

    it('rejects omitted corrections', () => {
        expect(() =>
            validateCorrectionOutput(
                targets(),

                {
                    corrections: [
                        {
                            wordId: 'w0',

                            alias: 'عَلَمْ',
                        },
                    ],
                },
            ),
        ).toThrow(
            'CORRECTION_INVALID_OUTPUT',
        );
    });

    it('rejects repeated Gemini word IDs', () => {
        expect(() =>
            validateCorrectionOutput(
                targets(),

                {
                    corrections: [
                        {
                            wordId: 'w0',

                            alias: 'عَلَمْ',
                        },

                        {
                            wordId: 'w0',

                            alias: 'عَلَمْ',
                        },
                    ],
                },
            ),
        ).toThrow(
            'CORRECTION_INVALID_OUTPUT',
        );
    });

    it.each([
        '[emotional] عَلَمْ',
        '<phoneme>عَلَمْ</phoneme>',
        'عَلَمْ\nعَلَمْ',
        '12345',
        '',
        'a'.repeat(129),
    ])('rejects unsuitable pronunciation output %j', alias => {
        expect(() =>
            validateCorrectionOutput(
                targets().slice(0, 1),

                {
                    corrections: [
                        {
                            wordId: 'w0',

                            alias,
                        },
                    ],
                },
            ),
        ).toThrow(
            'CORRECTION_INVALID_OUTPUT',
        );
    });

    it('supports phonetic transliterations', () => {
        const result =
            validateCorrectionOutput(
                targets().slice(0, 1),

                {
                    corrections: [
                        {
                            wordId: 'w0',

                            alias: 'alam',
                        },
                    ],
                },
            );

        expect(result[0].alias)
            .toBe('alam');
    });
});