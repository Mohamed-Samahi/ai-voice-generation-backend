import type {
    ScriptSentence,
} from '../sessions/session.types.ts';

const MAX_REQUEST_IDS = 3;

const REQUEST_ID_TTL_MS =
    2 * 60 * 60 * 1000;

/**
 * Retrieve valid neighboring generation requests
 * in chronological order.
 *
 * ElevenLabs recommends using recent request IDs,
 * with the closest previous sentence appearing last.
 */
export function getPreviousRequestIds(
    sentences: ScriptSentence[],
    currentIndex: number,
): string[] {
    const now = Date.now();

    const requestIds: string[] = [];

    for (
        let index = currentIndex - 1;
        index >= 0 &&
        requestIds.length < MAX_REQUEST_IDS;
        index--
    ) {
        const sentence = sentences[index];

        if (
            sentence.status !== 'completed' ||
            !sentence.requestId ||
            !sentence.generatedAt
        ) {
            break;
        }

        const age =
            now - sentence.generatedAt.getTime();

        if (
            age < 0 ||
            age >= REQUEST_ID_TTL_MS
        ) {
            break;
        }

        requestIds.unshift(sentence.requestId);
    }

    return requestIds;
}

export function getNextRequestIds(sentences: ScriptSentence[], index: number): string[] {
    const ids: string[] = [];
    const now = Date.now();
    for (const sentence of sentences.slice(index + 1, index + 1 + MAX_REQUEST_IDS)) {
        if (sentence.status !== 'completed' || !sentence.requestId || !sentence.generatedAt) break;
        const age = now - sentence.generatedAt.getTime();
        if (age < 0 || age >= REQUEST_ID_TTL_MS) break;
        ids.push(sentence.requestId);
    }
    return ids;
}
