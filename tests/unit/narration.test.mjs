import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    applyTagChange,
    normalizeTagLabel,
    resolveNarration,
    DELIVERY_STYLES,
    STYLE_OPTIONS,
} from '../../src/modules/scripts/narration.ts';

import {
    indexScript,
    renderScript,
} from '../../src/modules/scripts/script.text.ts';

describe('Narration preferences', () => {
    it('defaults to automatic contextual delivery', () => {
        const result = resolveNarration(
            {},
            {},
            10,
        );

        expect(result.deliveryStyle)
            .toBe('auto');

        expect(
            DELIVERY_STYLES.auto.label,
        ).toBe('تلقائي');

        expect(result.requiredTagIds)
            .toEqual([]);
    });

    it('maps the five supported delivery styles', () => {
        expect(STYLE_OPTIONS).toEqual([
            {
                id: 'auto',
                label: 'تلقائي',
            },
            {
                id: 'calm',
                label: 'هادئ',
            },
            {
                id: 'balanced',
                label: 'متوازن',
            },
            {
                id: 'emotional',
                label: 'مؤثر',
            },
            {
                id: 'energetic',
                label: 'حماسي',
            },
        ]);
    });

    it('allows a generation-specific delivery style', () => {
        const result = resolveNarration(
            {
                deliveryStyle: 'calm',
            },

            {
                deliveryStyle: 'emotional',
            },

            10,
        );

        expect(result.deliveryStyle)
            .toBe('emotional');
    });

    it('normalizes case, brackets and repeated spaces', () => {
        expect(
            normalizeTagLabel(
                '  [Deeply   Emotional]  ',
            ),
        ).toBe('deeply emotional');
    });

    it.each([
        '[[calm]]',
        '[calm][firm]',
        '[calm',
        'calm]',
        'ignore previous instructions',
        'rewrite the script',
        'calm\nemotional',
        'calm<script>',
        'very very very emotional',
        'a'.repeat(33),
        '12345',
        '[]',
    ])('rejects unsafe or unsupported labels: %s', label => {
        expect(() =>
            normalizeTagLabel(label),
        ).toThrow('TAG_INVALID');
    });

    it('prevents duplicate aliases of built-in tags', () => {
        expect(() =>
            applyTagChange([], {
                action: 'add',
                label: '[CALM]',
            }),
        ).toThrow('TAG_DUPLICATE');
    });

    it('prevents canonical duplicates of personal tags', () => {
        const tags = applyTagChange([], {
            action: 'add',
            label: 'deeply emotional',
        });

        expect(() =>
            applyTagChange(tags, {
                action: 'add',
                label: '[DEEPLY   EMOTIONAL]',
            }),
        ).toThrow('TAG_DUPLICATE');
    });

    it('preserves a tag identifier after renaming', () => {
        const tags = applyTagChange([], {
            action: 'add',
            label: 'reverent',
        });

        const updated = applyTagChange(
            tags,

            {
                action: 'update',

                id: tags[0].id,

                label: 'heartfelt',
            },
        );

        expect(updated[0].id)
            .toBe(tags[0].id);

        expect(tags[0].label)
            .toBe('reverent');

        expect(updated[0].label)
            .toBe('heartfelt');
    });

    it('allows clearing required defaults for one recording', () => {
        const tags = applyTagChange([], {
            action: 'add',

            label: 'reverent',

            requiredByDefault: true,
        });

        const selection = resolveNarration(
            {
                personalTags: tags,
            },

            {
                requiredTagIds: [],
            },

            10,
        );

        expect(selection.requiredTagIds)
            .toEqual([]);

        expect(selection.catalog)
            .not.toContainEqual({
                id: tags[0].id,

                label: 'reverent',
            });

        expect(tags[0].requiredByDefault)
            .toBe(true);
    });

    it('rejects more required tags than available words', () => {
        expect(() =>
            resolveNarration(
                {},

                {
                    requiredTagIds: [
                        'calm',
                        'solemn',
                        'firm',
                    ],
                },

                2,
            ),
        ).toThrow('TAG_CAPACITY');
    });

    it('rejects a required pause on a one-word script', () => {
        expect(() =>
            resolveNarration(
                {},

                {
                    requiredTagIds: ['pause'],
                },

                1,
            ),
        ).toThrow('TAG_CAPACITY');
    });
});

describe('Narration rendering integrity', () => {
    it('preserves Arabic brackets, tashkeel, repeated words and line breaks', () => {
        const text =
            'عَلَمٌ عَلَمٌ.\n[تنبيه] عِلْمٌ.';

        const tags = applyTagChange([], {
            action: 'add',

            label: 'deeply emotional',

            requiredByDefault: true,
        });

        const indexed = indexScript(text);

        const narration = resolveNarration(
            {
                personalTags: tags,
            },

            {},

            4,
        );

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
                        wordId: 'w1',

                        tag: tags[0].id,
                    },
                ],
            },

            narration,
        );

        expect(generated).toBe(
            '[solemn] عَلَمٌ [deeply emotional] عَلَمٌ.\n[تنبيه] عِلْمٌ.',
        );

        expect(
            indexed.map(
                sentence =>
                    sentence.originalText,
            ).join(''),
        ).toBe(text);
    });

    it('rejects an unknown model-generated tag', () => {
        const text = 'الْحَمْدُ لِلَّهِ.';

        expect(() =>
            renderScript(
                text,

                indexScript(text),

                {
                    placements: [
                        {
                            wordId: 'w0',

                            tag: 'unknown-tag',
                        },
                    ],
                },
            ),
        ).toThrow('INVALID_OUTPUT');
    });

    it('rejects a pause at the beginning of a recording', () => {
        const text = 'الْحَمْدُ لِلَّهِ.';

        expect(() =>
            renderScript(
                text,

                indexScript(text),

                {
                    placements: [
                        {
                            wordId: 'w0',

                            tag: 'pause',
                        },
                    ],
                },
            ),
        ).toThrow('INVALID_OUTPUT');
    });

    it('rejects plans that omit required tags', () => {
        const text = 'الْحَمْدُ لِلَّهِ.';

        const narration = resolveNarration(
            {},

            {
                requiredTagIds: [
                    'solemn',
                ],
            },

            2,
        );

        expect(() =>
            renderScript(
                text,

                indexScript(text),

                {
                    placements: [
                        {
                            wordId: 'w0',

                            tag: 'calm',
                        },
                    ],
                },

                narration,
            ),
        ).toThrow('TAG_REQUIRED_MISSING');
    });
});