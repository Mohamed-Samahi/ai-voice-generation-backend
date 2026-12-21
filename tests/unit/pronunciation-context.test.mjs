import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    indexScript,
    renderScript,
} from '../../src/modules/scripts/script.text.ts';

import {
    getReadingMode,
    applyPronunciationContext,
    mergePronunciations,
} from '../../src/modules/corrections/pronunciation-context.ts';

import {
    selectCorrectionTargets,
} from '../../src/modules/corrections/correction.selection.ts';

import {
    validateCorrectionOutput,
} from '../../src/modules/corrections/correction.validation.ts';

const pair = {
    word: 'عُمُرِكَ',

    waqf: 'ʿumurik',

    wasl: 'ʿumurika',
};

const rules = mergePronunciations(
    undefined,

    [pair],
);

function prepare(text, placements = [
    {
        wordId: 'w0',
        tag: 'calm',
    },
]) {
    const indexed = indexScript(text);

    renderScript(
        text,

        indexed,

        { placements },
    );

    return indexed;
}

describe('Arabic WAQF and WASL pronunciation', () => {
    it('uses WAQF at the end of a sentence', () => {
        const [sentence] = prepare(
            'فِي عُمُرِكَ؟',
        );

        expect(
            getReadingMode(
                sentence,

                sentence.words[1],
            ),
        ).toBe('waqf');

        expect(
            applyPronunciationContext(
                sentence,

                rules,
            ),
        ).toBe('[calm] فِي ʿumurik؟');
    });

    it('uses WASL inside continuous speech', () => {
        const [sentence] = prepare(
            'فِي عُمُرِكَ مِنْ خَيْرٍ؟',
        );

        expect(
            applyPronunciationContext(
                sentence,

                rules,
            ),
        ).toBe(
            '[calm] فِي ʿumurika مِنْ خَيْرٍ؟',
        );
    });

    it('uses WAQF before an explicit pause', () => {
        const [sentence] = prepare(
            'فِي عُمُرِكَ مِنْ خَيْرٍ؟',
            [
                {
                    wordId: 'w0',
                    tag: 'calm',
                },
                {
                    wordId: 'w2',
                    tag: 'pause',
                },
            ],
        );

        expect(
            applyPronunciationContext(
                sentence,

                rules,
            ),
        ).toBe(
            '[calm] فِي ʿumurik [pause] مِنْ خَيْرٍ؟',
        );
    });

    it('handles both pronunciations within the same sentence', () => {
        const [sentence] = prepare(
            'عُمُرِكَ ثُمَّ عُمُرِكَ.',
        );

        expect(
            applyPronunciationContext(
                sentence,

                rules,
            ),
        ).toBe(
            '[calm] ʿumurika ثُمَّ ʿumurik.',
        );
    });

    it('does not treat emotional tags as pauses', () => {
        const [sentence] = prepare(
            'عُمُرِكَ مِنْ خَيْرٍ.',
            [
                {
                    wordId: 'w0',
                    tag: 'calm',
                },
                {
                    wordId: 'w1',
                    tag: 'emotional',
                },
            ],
        );

        expect(
            applyPronunciationContext(
                sentence,

                rules,
            ),
        ).toBe(
            '[calm] ʿumurika [emotional] مِنْ خَيْرٍ.',
        );
    });

    it('preserves the original Arabic script and Tashkeel', () => {
        const [sentence] = prepare(
            '«فِي عُمُرِكَ؟»',
        );

        const original = structuredClone(sentence);

        applyPronunciationContext(
            sentence,

            rules,
        );

        expect(sentence).toEqual(original);
    });

    it('does not apply aliases to differently vocalized words', () => {
        const [sentence] = prepare(
            'عُمُرَكَ.',
        );

        expect(
            applyPronunciationContext(
                sentence,

                rules,
            ),
        ).toBe('[calm] عُمُرَكَ.');
    });

    it('retains normal narration when there are no contextual rules', () => {
        const [sentence] = prepare(
            'الْحَمْدُ لِلَّهِ.',
        );

        expect(
            applyPronunciationContext(sentence),
        ).toBe(sentence.taggedText);
    });

    it('accepts different readings for identical words in different positions', () => {
        const sentences = prepare(
            'عُمُرِكَ ثُمَّ عُمُرِكَ.',
        );

        const selection =
            selectCorrectionTargets(
                sentences,

                ['w0', 'w2'],
            );

        const result = validateCorrectionOutput(
            selection.targets,
            {
                corrections: [
                    {
                        wordId: 'w0',

                        waqf: 'ʿumurik',

                        wasl: 'ʿumurika',
                    },
                    {
                        wordId: 'w2',

                        waqf: 'ʿumurik',

                        wasl: 'ʿumurika',
                    },
                ],
            },
        );

        expect(result[0].alias)
            .toBe('ʿumurika');

        expect(result[1].alias)
            .toBe('ʿumurik');
    });

    it('rejects contradictory pronunciation pairs', () => {
        const sentences = prepare(
            'عُمُرِكَ ثُمَّ عُمُرِكَ.',
        );

        const selection =
            selectCorrectionTargets(
                sentences,

                ['w0', 'w2'],
            );

        expect(() =>
            validateCorrectionOutput(
                selection.targets,

                {
                    corrections: [
                        {
                            wordId: 'w0',

                            waqf: 'ʿumurik',

                            wasl: 'ʿumurika',
                        },
                        {
                            wordId: 'w2',

                            waqf: 'ʿomorik',

                            wasl: 'ʿumurika',
                        },
                    ],
                },
            ),
        ).toThrow('CORRECTION_CONFLICT');
    });

    it('accepts phonetic spelling from the successful dictionary', () => {
        const sentences = prepare(
            'تَصْدُقُ.',
        );

        const selection =
            selectCorrectionTargets(
                sentences,

                ['w0'],
            );

        const result = validateCorrectionOutput(
            selection.targets,

            {
                corrections: [
                    {
                        wordId: 'w0',

                        alias: 'tɑsˤ.du.qu',
                    },
                ],
            },
        );

        expect(result[0].alias)
            .toBe('tɑsˤ.du.qu');
    });

    it('rejects previously failed contextual pronunciations', () => {
        const sentences = prepare(
            'عُمُرِكَ.',
        );

        const selection =
            selectCorrectionTargets(
                sentences,

                ['w0'],

                rules,
            );

        expect(() =>
            validateCorrectionOutput(
                selection.targets,

                {
                    corrections: [
                        {
                            wordId: 'w0',

                            waqf: 'ʿumurik',

                            wasl: 'ʿumurika',
                        },
                    ],
                },
            ),
        ).toThrow('CORRECTION_REPEATED_ALIAS');
    });

    it('skips automatic contextual aliases for protected words', () => {
        const [sentence] = prepare(
            'فِي عُمُرِكَ؟',
        );

        const protectedWord = sentence.words[1];

        const result = applyPronunciationContext(
            sentence,
            rules,
            [protectedWord.id],
        );

        expect(result).toBe(
            '[calm] فِي عُمُرِكَ؟',
        );

        expect(result).not.toContain('ʿumurik');
    });

    it('applies aliases to editable words independently of protected occurrences', () => {
        const [sentence] = prepare(
            'عُمُرِكَ عُمُرِكَ.',
        );

        const result = applyPronunciationContext(
            sentence,
            rules,
            [sentence.words[0].id],
        );

        expect(result).toBe(
            '[calm] عُمُرِكَ ʿumurik.',
        );
    });
});