import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    dictionaryKey,
} from '../dictionaries/dictionary.match.ts';

import type {
    ScriptSentence,
    ScriptWord,
} from '../sessions/session.types.ts';

export type ReadingMode = 'waqf' | 'wasl';

export interface PronunciationPair {
    word: string;

    waqf: string;

    wasl: string;
}

export type PronunciationMap =
    ReadonlyMap<string, PronunciationPair>;

/**
 * Locate an indexed word inside the tagged
 * narration without modifying the source.
 */
function locateWords(
    sentence: ScriptSentence,
) {
    const text =
        sentence.taggedText ||
        sentence.originalText;

    let offset = 0;

    return sentence.words.map(word => {
        let start = word.start + offset;

        const tag = text.slice(start).match(
            /^\[[a-z]+(?: [a-z]+){0,2}\] /u,
        );

        if (tag) {
            offset += tag[0].length;

            start += tag[0].length;
        }

        const end = start + word.text.length;

        if (
            text.slice(start, end) !== word.text
        ) {
            throw new AppError(
                'INVALID_OUTPUT',
            );
        }

        return {
            word,

            start,

            end,

            pauseBefore:
                tag?.[0] === '[pause] ' || tag?.[0] === '[short pause] ',
        };
    });
}

/**
 * Each sentence is synthesized independently.
 *
 * The final word and words preceding explicit
 * delivery pauses use the stopping pronunciation.
 */
export function getReadingMode(
    sentence: ScriptSentence,

    word: ScriptWord,
): ReadingMode {
    const nextIndex = word.index + 1;

    if (nextIndex >= sentence.words.length) {
        return 'waqf';
    }

    const positions = locateWords(sentence);

    return positions[nextIndex].pauseBefore
        ? 'waqf'
        : 'wasl';
}

/**
 * Apply contextual aliases only to the
 * temporary provider request.
 *
 * The original script, displayed text,
 * Tashkeel and word identifiers stay unchanged.
 */
export function applyPronunciationContext(
    sentence: ScriptSentence,

    rules?: PronunciationMap,

    protectedWordIds: readonly string[] = [],
): string {
    const text =
        sentence.taggedText ||
        sentence.originalText;

    if (!rules?.size) {
        return text;
    }

    const positions = locateWords(sentence);

    const protectedIds = new Set(
        protectedWordIds,
    );

    let output = '';

    let cursor = 0;

    for (
        let index = 0;
        index < positions.length;
        index++
    ) {
        const position = positions[index];

        if (protectedIds.has(position.word.id)) {
            continue;
        }

        const rule = rules.get(
            dictionaryKey(position.word.text),
        );

        if (!rule) continue;

        const next = positions[index + 1];

        const mode: ReadingMode =
            !next || next.pauseBefore
                ? 'waqf'
                : 'wasl';

        output += text.slice(
            cursor,

            position.start,
        );

        output += rule[mode];

        cursor = position.end;
    }

    output += text.slice(cursor);

    return output;
}

export function mergePronunciations(
    existing: PronunciationMap | undefined,

    additions: readonly PronunciationPair[],
): PronunciationMap {
    const result = new Map(existing);

    for (const pair of additions) {
        result.set(
            dictionaryKey(pair.word),

            pair,
        );
    }

    return result;
}
