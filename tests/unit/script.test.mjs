import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    indexScript,
    renderScript,
} from '../../src/modules/scripts/script.text.ts';

describe('Arabic script integrity', () => {
    it('preserves every original character', () => {
        const text =
            'عَلَمٌ عَلَمٌ عِلْمٌ.\nعُلِمَ الْخَبَرُ؟';

        const indexed = indexScript(text);

        const generated = renderScript(
            text,
            indexed,
            {
                placements: [
                    {
                        wordId: 'w0',
                        tag: 'solemn',
                    },
                    {
                        wordId: 'w2',
                        tag: 'calm',
                    },
                    {
                        wordId: 'w3',
                        tag: 'measured',
                    },
                ],
            },
        );

        expect(generated).toBe(
            '[solemn] عَلَمٌ عَلَمٌ [calm] عِلْمٌ.\n' +
            '[measured] عُلِمَ الْخَبَرُ؟',
        );

        const restored = generated.replace(
            /\[[a-z]+\] /g,
            '',
        );

        expect(restored).toBe(text);
    });

    it('distinguishes repeated identical words', () => {
        const text = 'عَلَمٌ عَلَمٌ عَلَمٌ.';

        const indexed = indexScript(text);

        const generated = renderScript(
            text,

            indexed,

            {
                placements: [
                    {
                        wordId: 'w0',
                        tag: 'calm',
                    },

                    {
                        wordId: 'w1',
                        tag: 'serious',
                    },
                ],
            },
        );

        expect(generated).toBe(
            '[calm] عَلَمٌ [serious] عَلَمٌ عَلَمٌ.',
        );
    });

    it('rejects invented word IDs', () => {
        const text = 'الْحَمْدُ لِلَّهِ.';

        expect(() =>
            renderScript(
                text,
                indexScript(text),
                {
                    placements: [
                        {
                            wordId: 'w999',
                            tag: 'calm',
                        },
                    ],
                },
            ),
        ).toThrow();
    });

    it('rejects duplicate tag placements', () => {
        const text = 'الْحَمْدُ لِلَّهِ.';

        expect(() =>
            renderScript(
                text,
                indexScript(text),
                {
                    placements: [
                        {
                            wordId: 'w0',
                            tag: 'serious',
                        },
                        {
                            wordId: 'w0',
                            tag: 'calm',
                        },
                    ],
                },
            ),
        ).toThrow();
    });

    it('rejects injected narration instructions', () => {
        expect(() =>
            indexScript(
                '[whispering] الْحَمْدُ لِلَّهِ.',
            ),
        ).toThrow();
    });
});