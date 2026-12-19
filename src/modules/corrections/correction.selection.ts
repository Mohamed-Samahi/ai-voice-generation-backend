import {
    AppError,
} from '../../shared/errors/app-error.ts';

import type {
    ScriptSentence,
} from '../sessions/session.types.ts';

import {
    dictionaryKey,
} from '../dictionaries/dictionary.match.ts';

import type {
    CorrectionSelection,
    CorrectionTarget,
    CorrectionSentence,
} from './correction.types.ts';

import {
    getReadingMode,
} from './pronunciation-context.ts';

import type {
    PronunciationMap,
} from './pronunciation-context.ts';

export const MAX_CORRECTION_WORDS = 100;

export function selectCorrectionTargets(
    sentences: readonly ScriptSentence[],

    wordIds: readonly string[],

    contextualRules?: PronunciationMap,
): CorrectionSelection {
    const selected = new Set(wordIds);

    if (!selected.size) {
        throw new AppError(
            'CORRECTION_SELECTION_INVALID',
        );
    }

    if (selected.size > MAX_CORRECTION_WORDS) {
        throw new AppError(
            'CORRECTION_SELECTION_LIMIT',
        );
    }

    const targets: CorrectionTarget[] = [];

    const affected: CorrectionSentence[] = [];

    const previous = new Map<
        string,
        Set<string>
    >();

    /**
     * Existing pronunciation attempts are grouped
     * by the exact vocalized dictionary key.
     */
    for (const sentence of sentences) {
        for (
            const attempt of
            sentence.correctionAttempts
        ) {
            const attemptedWord = sentence.words.find(
                word => word.id === attempt.wordId,
            );

            if (!attemptedWord) continue;

            const attemptedMode = getReadingMode(
                sentence,

                attemptedWord,
            );

            const key =
                dictionaryKey(attempt.originalWord) +
                ':' +
                attemptedMode;

            const aliases =
                previous.get(key) ??
                new Set<string>();

            aliases.add(
                attempt.suggestedPronunciation,
            );

            previous.set(key, aliases);
        }
    }

    for (const sentence of sentences) {
        let affectedSentence = false;

        for (const word of sentence.words) {
            if (!selected.has(word.id)) {
                continue;
            }

            if (
                !/\p{Script=Arabic}/u.test(
                    word.text,
                ) ||
                !/\p{L}/u.test(word.text) ||
                word.text.length > 256
            ) {
                throw new AppError(
                    'CORRECTION_SELECTION_INVALID',
                );
            }

            const originalWord =
                sentence.originalText.slice(
                    word.start,

                    word.end,
                );

            if (originalWord !== word.text) {
                throw new AppError(
                    'CORRECTION_WORD_NOT_FOUND',
                );
            }

            const readingMode = getReadingMode(
                sentence,

                word,
            );

            const key = dictionaryKey(word.text);

            const existingVariants =
                contextualRules?.get(key);

            const aliases = new Set(
                previous.get(
                    `${key}:${readingMode}`,
                ),
            );

            if (existingVariants) {
                aliases.add(
                    existingVariants[readingMode],
                );
            }

            targets.push({
                wordId:
                    word.id,

                sentenceId:
                    sentence.id,

                sentenceNumber:
                    sentence.index + 1,

                wordIndex:
                    word.index,

                text:
                    word.text,

                start:
                    word.start,

                end:
                    word.end,

                previousAliases:
                    aliases
                        ? [...aliases]
                        : [],

                readingMode,

                existingVariants,
            });

            selected.delete(word.id);

            affectedSentence = true;
        }

        if (affectedSentence) {
            affected.push({
                sentenceId:
                    sentence.id,

                sentenceNumber:
                    sentence.index + 1,

                originalText:
                    sentence.originalText,
            });
        }
    }

    if (selected.size > 0) {
        throw new AppError(
            'CORRECTION_WORD_NOT_FOUND',
        );
    }

    return {
        targets,

        sentences:
            affected,

        sentenceIds:
            affected.map(
                sentence =>
                    sentence.sentenceId,
            ),

        totalSentences:
            sentences.length,

        unchangedSentences:
            sentences.length -
            affected.length,
    };
}