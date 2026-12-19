import {
    describe,
    it,
    expect,
    vi,
} from 'vitest';

import {
    resolveHistoryIds,
} from '../../src/modules/recordings/history.match.ts';

describe('Recording history matching', () => {
    it('restores sentence order from paginated, out-of-order provider history', async () => {
        const fetchPage = vi.fn()
            .mockResolvedValueOnce({
                history: [
                    {
                        history_item_id: 'h3',
                        request_id: 'r3',
                        source: 'TTS',
                    },
                    {
                        history_item_id: 'h1',
                        request_id: 'r1',
                        source: 'TTS',
                    },
                ],

                has_more: true,

                last_history_item_id: 'h1',
            })
            .mockResolvedValueOnce({
                history: [
                    {
                        history_item_id: 'h2',
                        request_id: 'r2',
                        source: 'TTS',
                    },
                ],

                has_more: false,
            });

        const result = await resolveHistoryIds(
            ['r1', 'r2', 'r3'],
            fetchPage,
        );

        expect(result).toEqual([
            'h1',
            'h2',
            'h3',
        ]);

        expect(fetchPage)
            .toHaveBeenCalledTimes(2);

        expect(fetchPage)
            .toHaveBeenLastCalledWith('h1');
    });

    it('never matches identical Arabic text without an exact request ID', async () => {
        const fetchPage = vi.fn()
            .mockResolvedValue({
                history: [
                    {
                        history_item_id: 'wrong',
                        request_id: 'different',
                        text: 'الْحَمْدُ لِلَّهِ.',
                    },
                ],

                has_more: false,
            });

        await expect(
            resolveHistoryIds(
                ['required'],
                fetchPage,
            ),
        ).rejects.toMatchObject({
            code: 'HISTORY_INCOMPLETE',
        });
    });

    it('saves only the final corrected takes', async () => {
        const fetchPage = vi.fn()
            .mockResolvedValue({
                history: [
                    {
                        history_item_id: 'old-1',
                        request_id: 'r1',
                    },
                    {
                        history_item_id: 'old-3',
                        request_id: 'r3',
                    },
                    {
                        history_item_id: 'new-3',
                        request_id: 'r5',
                    },
                    {
                        history_item_id: 'unchanged',
                        request_id: 'r2',
                    },
                    {
                        history_item_id: 'new-1',
                        request_id: 'r4',
                    },
                ],

                has_more: false,
            });

        const result = await resolveHistoryIds(
            ['r4', 'r2', 'r5'],
            fetchPage,
        );

        expect(result).toEqual([
            'new-1',
            'unchanged',
            'new-3',
        ]);
    });

    it('rejects ambiguous provider matches', async () => {
        const fetchPage = vi.fn()
            .mockResolvedValue({
                history: [
                    {
                        history_item_id: 'h1',
                        request_id: 'r1',
                    },
                    {
                        history_item_id: 'h2',
                        request_id: 'r1',
                    },
                ],

                has_more: false,
            });

        await expect(
            resolveHistoryIds(
                ['r1'],
                fetchPage,
            ),
        ).rejects.toMatchObject({
            code: 'HISTORY_INCOMPLETE',
        });
    });

    it('accepts repeated identical history entries without duplicating the clip', async () => {
        const fetchPage = vi.fn()
            .mockResolvedValue({
                history: [
                    {
                        history_item_id: 'h1',
                        request_id: 'r1',
                    },
                    {
                        history_item_id: 'h1',
                        request_id: 'r1',
                    },
                ],

                has_more: false,
            });

        await expect(
            resolveHistoryIds(
                ['r1'],
                fetchPage,
            ),
        ).resolves.toEqual(['h1']);
    });

    it('rejects incomplete recordings', async () => {
        const fetchPage = vi.fn()
            .mockResolvedValue({
                history: [
                    {
                        history_item_id: 'h1',
                        request_id: 'r1',
                    },
                    {
                        history_item_id: 'h2',
                        request_id: null,
                    },
                ],

                has_more: false,
            });

        await expect(
            resolveHistoryIds(
                ['r1', 'r2'],
                fetchPage,
            ),
        ).rejects.toMatchObject({
            code: 'HISTORY_INCOMPLETE',
        });
    });

    it('stops a broken pagination loop', async () => {
        const fetchPage = vi.fn()
            .mockResolvedValue({
                history: [],

                has_more: true,

                last_history_item_id: 'same-cursor',
            });

        await expect(
            resolveHistoryIds(
                ['missing'],
                fetchPage,
            ),
        ).rejects.toMatchObject({
            code: 'HISTORY_INCOMPLETE',
        });

        expect(fetchPage)
            .toHaveBeenCalledTimes(2);
    });

    it('does not reuse one provider item for different requests', async () => {
        const fetchPage = vi.fn()
            .mockResolvedValue({
                history: [
                    {
                        history_item_id: 'same',
                        request_id: 'r1',
                    },
                    {
                        history_item_id: 'same',
                        request_id: 'r2',
                    },
                ],

                has_more: false,
            });

        await expect(
            resolveHistoryIds(
                ['r1', 'r2'],
                fetchPage,
            ),
        ).rejects.toMatchObject({
            code: 'HISTORY_INCOMPLETE',
        });
    });
});