import {
    createHash,
} from 'node:crypto';

import type {
    DictionaryRule,
} from '../../shared/elevenlabs/elevenlabs.resources.ts';

import {
    dictionaryKey,
} from './dictionary.match.ts';

import type {
    AliasMutation,
} from './dictionary.plan.ts';

/**
 * Stable representation for comparing provider
 * results independently of rule ordering.
 *
 * Missing rule options use their documented
 * ElevenLabs defaults.
 */
function serializeRule(
    rule: DictionaryRule,
): string {
    const shared = {
        type: rule.type,

        text:
            dictionaryKey(rule.text),

        caseSensitive:
            rule.caseSensitive ?? true,

        wordBoundaries:
            rule.wordBoundaries ?? true,
    };

    if (rule.type === 'alias') {
        return JSON.stringify({
            ...shared,

            alias:
                dictionaryKey(rule.alias),
        });
    }

    return JSON.stringify({
        ...shared,

        alphabet:
            rule.alphabet,

        phoneme:
            rule.phoneme,
    });
}

/**
 * Keep a compact representation of the expected
 * dictionary state during the current workflow.
 *
 * No raw dictionary data is persisted.
 */
export function dictionaryFingerprint(
    rules: readonly DictionaryRule[],
): string {
    const serialized = rules
        .map(serializeRule)
        .sort();

    return createHash('sha256')
        .update(JSON.stringify(serialized))
        .digest('hex');
}

/**
 * Calculate what the dictionary should contain
 * after applying the approved aliases.
 *
 * Unrelated entries are preserved exactly.
 */
export function expectedDictionaryFingerprint(
    existingRules: readonly DictionaryRule[],

    mutations: readonly AliasMutation[],
): string {
    const affected = new Set(
        mutations.map(
            mutation =>
                dictionaryKey(mutation.text),
        ),
    );

    const retained = existingRules.filter(
        rule =>
            !affected.has(
                dictionaryKey(rule.text),
            ),
    );

    const replacements: DictionaryRule[] =
        mutations.map(mutation => ({
            type: 'alias',

            text:
                mutation.text,

            alias:
                mutation.alias,

            caseSensitive:
                mutation.caseSensitive,

            wordBoundaries:
                mutation.wordBoundaries,
        }));

    return dictionaryFingerprint([
        ...retained,

        ...replacements,
    ]);
}

export function dictionaryMatches(
    rules: readonly DictionaryRule[],

    expectedFingerprint: string,
): boolean {
    return (
        dictionaryFingerprint(rules) ===
        expectedFingerprint
    );
}