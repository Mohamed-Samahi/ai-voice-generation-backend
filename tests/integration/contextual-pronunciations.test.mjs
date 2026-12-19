import {
    describe,
    it,
    expect,
    beforeAll,
} from 'vitest';

import '../helpers/app.mjs';

let savePronunciations;
let getPronunciations;
let deletePronunciations;

beforeAll(async () => {
    const repository = await import(
        '../../src/modules/corrections/pronunciation.repository.ts'
    );

    savePronunciations =
        repository.savePronunciations;

    getPronunciations =
        repository.getPronunciations;

    deletePronunciations =
        repository.deletePronunciations;
});

const pair = {
    word: 'عُمُرِكَ',

    waqf: 'ʿumurik',

    wasl: 'ʿumurika',
};

describe('Contextual pronunciation persistence', () => {
    it('persists approved pronunciation pairs', async () => {
        await savePronunciations(
            'user-a',

            'dictionary-a',

            'voice-a',

            [pair],
        );

        const result = await getPronunciations(
            'user-a',

            'dictionary-a',

            'voice-a',
        );

        expect(result.size).toBe(1);

        expect(
            [...result.values()][0],
        ).toEqual(pair);
    });

    it('isolates pronunciation rules between users', async () => {
        await savePronunciations(
            'user-a',

            'dictionary-a',

            'voice-a',

            [pair],
        );

        const result = await getPronunciations(
            'user-b',

            'dictionary-a',

            'voice-a',
        );

        expect(result.size).toBe(0);
    });

    it('isolates pronunciation rules between voices', async () => {
        await savePronunciations(
            'user-a',

            'dictionary-a',

            'voice-a',

            [pair],
        );

        const result = await getPronunciations(
            'user-a',

            'dictionary-a',

            'voice-b',
        );

        expect(result.size).toBe(0);
    });

    it('isolates pronunciation rules between dictionaries', async () => {
        await savePronunciations(
            'user-a',

            'dictionary-a',

            'voice-a',

            [pair],
        );

        const result = await getPronunciations(
            'user-a',

            'dictionary-b',

            'voice-a',
        );

        expect(result.size).toBe(0);
    });

    it('updates an existing pair without duplicating it', async () => {
        await savePronunciations(
            'user-a',

            'dictionary-a',

            'voice-a',

            [pair],
        );

        await savePronunciations(
            'user-a',

            'dictionary-a',

            'voice-a',

            [
                {
                    ...pair,

                    waqf: 'umur-ik',
                },
            ],
        );

        const result = await getPronunciations(
            'user-a',

            'dictionary-a',

            'voice-a',
        );

        expect(result.size).toBe(1);

        expect(
            [...result.values()][0].waqf,
        ).toBe('umur-ik');
    });

    it('removes pronunciation data during account deletion', async () => {
        await savePronunciations(
            'user-a',

            'dictionary-a',

            'voice-a',

            [pair],
        );

        await deletePronunciations('user-a');

        const result = await getPronunciations(
            'user-a',

            'dictionary-a',

            'voice-a',
        );

        expect(result.size).toBe(0);
    });
});