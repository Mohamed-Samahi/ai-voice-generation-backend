import {
    AppError,
} from '../../shared/errors/app-error.ts';

export interface HistoryItem {
    history_item_id: string;

    request_id?: string | null;

    source?: string | null;
}

export interface HistoryPage {
    history: HistoryItem[];

    has_more: boolean;

    last_history_item_id?: string | null;
}

export const MAX_HISTORY_CLIPS = 200;

const MAX_HISTORY_PAGES = 5;

export async function resolveHistoryIds(
    requestIds: readonly string[],

    fetchPage: (
        cursor?: string,
    ) => Promise<HistoryPage>,
): Promise<string[]> {
    if (
        !requestIds.length ||
        requestIds.length > MAX_HISTORY_CLIPS
    ) {
        throw new AppError(
            'HISTORY_LIMIT',
        );
    }

    if (
        requestIds.some(id => !id.trim()) ||
        new Set(requestIds).size !==
        requestIds.length
    ) {
        throw new AppError(
            'HISTORY_INCOMPLETE',
        );
    }

    const required = new Set(requestIds);

    const matches = new Map<
        string,
        string
    >();

    const visited = new Set<string>();

    let cursor: string | undefined;

    for (
        let pageNumber = 0;
        pageNumber < MAX_HISTORY_PAGES;
        pageNumber++
    ) {
        const page = await fetchPage(cursor);

        for (const item of page.history) {
            const requestId = item.request_id;

            if (
                !requestId ||
                !required.has(requestId) ||
                (
                    item.source != null &&
                    item.source !== 'TTS'
                )
            ) {
                continue;
            }

            const existing =
                matches.get(requestId);

            if (
                existing &&
                existing !== item.history_item_id
            ) {
                throw new AppError(
                    'HISTORY_INCOMPLETE',
                );
            }

            matches.set(
                requestId,
                item.history_item_id,
            );
        }

        if (matches.size === required.size) {
            break;
        }

        if (!page.has_more) {
            break;
        }

        const next =
            page.last_history_item_id;

        if (!next || visited.has(next)) {
            throw new AppError(
                'HISTORY_INCOMPLETE',
            );
        }

        visited.add(next);

        cursor = next;
    }

    if (matches.size !== required.size) {
        throw new AppError(
            'HISTORY_INCOMPLETE',
        );
    }

    // Preserve the original sentence order,
    // regardless of ElevenLabs history ordering.
    const ordered = requestIds.map(
        requestId => matches.get(requestId)!,
    );

    if (
        new Set(ordered).size !==
        ordered.length
    ) {
        throw new AppError(
            'HISTORY_INCOMPLETE',
        );
    }

    return ordered;
}