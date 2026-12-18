import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    getPreviousRequestIds,
} from '../../src/modules/audio/audio.stitching.ts';

function sentence(
    id,
    age = 0,
    status = 'completed',
) {
    return {
        status,

        requestId: id,

        generatedAt: new Date(
            Date.now() - age,
        ),
    };
}

describe('ElevenLabs request stitching', () => {
    it('uses only the latest three requests in order', () => {
        const sentences = [
            sentence('r1'),
            sentence('r2'),
            sentence('r3'),
            sentence('r4'),
            sentence('r5'),
        ];

        expect(
            getPreviousRequestIds(sentences, 5),
        ).toEqual([
            'r3',
            'r4',
            'r5',
        ]);
    });

    it('does not reuse expired request IDs', () => {
        const twoHours = 2 * 60 * 60 * 1000;

        const sentences = [
            sentence('r1', twoHours + 1000),
            sentence('r2'),
        ];

        expect(
            getPreviousRequestIds(sentences, 2),
        ).toEqual(['r2']);
    });

    it('stops stitching at a failed sentence', () => {
        const sentences = [
            sentence('r1'),
            sentence('r2', 0, 'failed'),
            sentence('r3'),
        ];

        expect(
            getPreviousRequestIds(sentences, 3),
        ).toEqual(['r3']);
    });

    it('does not stitch the first sentence', () => {
        expect(
            getPreviousRequestIds([], 0),
        ).toEqual([]);
    });
});