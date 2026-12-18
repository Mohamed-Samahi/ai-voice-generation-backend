import type {
    DictionaryRule,
} from '../../shared/elevenlabs/elevenlabs.resources.ts';

export type DictionaryMatch =
    | {
        status: 'missing';

        rules: [];
    }
    | {
        status: 'existing';

        rules: [DictionaryRule];
    }
    | {
        status: 'multiple';

        rules: DictionaryRule[];
    };

/**
 * Normalize canonically equivalent Unicode
 * sequences while preserving Arabic diacritics.
 *
 * Never remove Tashkeel, Tatweel, punctuation,
 * spaces or any original Arabic characters.
 *
 * Normalization is exclusively for comparison.
 * Original values remain untouched.
 */
export function dictionaryKey(
    text: string,
): string {
    return text.normalize('NFC');
}

/**
 * Build an index once when processing multiple
 * selected words from the same dictionary.
 *
 * Multiple rules are preserved to prevent
 * accidental replacement of conflicting entries.
 */
export function buildDictionaryIndex(
    rules: readonly DictionaryRule[],
): Map<string, DictionaryRule[]> {
    const index =
        new Map<string, DictionaryRule[]>();

    for (const rule of rules) {
        const key = dictionaryKey(
            rule.text,
        );

        const existing = index.get(key);

        if (existing) {
            existing.push(rule);

            continue;
        }

        index.set(key, [rule]);
    }

    return index;
}

/**
 * Resolve an exact pronunciation entry.
 *
 * Multiple matches must be handled explicitly
 * before any future provider mutation.
 */
export function matchDictionaryWord(
    index: ReadonlyMap<
        string,
        readonly DictionaryRule[]
    >,

    text: string,
): DictionaryMatch {
    const matches =
        index.get(dictionaryKey(text));

    if (!matches?.length) {
        return {
            status: 'missing',

            rules: [],
        };
    }

    if (matches.length === 1) {
        return {
            status: 'existing',

            rules: [matches[0]],
        };
    }

    return {
        status: 'multiple',

        rules: [...matches],
    };
}