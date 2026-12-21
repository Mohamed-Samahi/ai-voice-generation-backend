import { joinSections, type NarrationSections } from './narration-sections.ts';

import {
    InvalidOutputError,
    type InvalidOutputReason,
} from '../../shared/errors/app-error.ts';

import type {
    ScriptSentence,
} from '../sessions/session.types.ts';

import type {
    NarrationPlan,
} from './script.ai.ts';

import type {
    EffectiveNarration,
} from './narration.ts';

import {
    indexScript,
    renderScript,
} from './script.text.ts';

/**
 * Only ordinary Arabic vowel marks,
 * Shadda and Sukun may be modified.
 *
 * Hamza, Arabic letters and other marks
 * remain part of the immutable spelling.
 */
const TASHKEEL = /[\u064B-\u0652]/gu;

const ARABIC_WORD =
    /^(?=[\s\S]*\p{L})[\p{Script=Arabic}\p{M}]+$/u;

function invalid(
    reason: InvalidOutputReason,
): never {
    throw new InvalidOutputError(reason);
}

function removeTashkeel(
    text: string,
): string {
    return text.replace(TASHKEEL, '');
}

/**
 * Prevent Gemini from referencing invented
 * or duplicated identifiers.
 */
function validateIds(
    values: readonly string[],
    allowed: ReadonlySet<string>,
): Set<string> {
    const result = new Set<string>();

    for (const value of values) {
        if (!allowed.has(value)) {
            invalid('UNKNOWN_IDENTIFIER');
        }

        if (result.has(value)) {
            invalid('DUPLICATE_IDENTIFIER');
        }

        result.add(value);
    }

    return result;
}

/**
 * Protect explicitly quoted religious passages.
 *
 * The original text is never normalized,
 * rewritten or reconstructed from memory.
 */
function findProtectedWords(
    text: string,

    sentences: readonly ScriptSentence[],
    legacy = true,
): Set<string> {
    const protectedIds = new Set<string>();

    const ranges: {
        start: number;
        end: number;
    }[] = [];

    const pairs = new Map<string, string>([
        ['«', '»'],
        ['“', '”'],
        ['"', '"'],
    ]);

    const stack: {
        start: number;
        closing: string;
    }[] = [];

    for (let index = 0; index < text.length; index++) {
        const character = text[index];

        const current = stack.at(-1);

        if (
            current &&
            character === current.closing
        ) {
            ranges.push({
                start: current.start,

                end: index + 1,
            });

            stack.pop();

            continue;
        }

        const closing = pairs.get(character);

        if (closing) {
            stack.push({
                start: index,

                closing,
            });
        }
    }

    // An unclosed quotation remains protected.
    for (const opening of stack) {
        ranges.push({
            start: opening.start,

            end: text.length,
        });
    }

    /**
     * In the standard Hadeeth format, protect
     * the title, narrator chain and first Hadeeth
     * through the first closing Arabic quotation.
     */
    const firstOpening = text.indexOf('«');

    if (legacy && firstOpening !== -1) {
        const firstClosing = text.indexOf(
            '»',

            firstOpening + 1,
        );

        ranges.push({
            start: 0,

            end:
                firstClosing === -1
                    ? text.length
                    : firstClosing + 1,
        });
    }

    ranges.sort(
        (left, right) => left.start - right.start,
    );

    let offset = 0;

    let rangeIndex = 0;

    for (const sentence of sentences) {
        for (const word of sentence.words) {
            const start = offset + word.start;

            const end = offset + word.end;

            while (
                rangeIndex < ranges.length &&
                ranges[rangeIndex].end <= start
            ) {
                rangeIndex++;
            }

            const range = ranges[rangeIndex];

            if (
                range &&
                range.start < end &&
                range.end > start
            ) {
                protectedIds.add(word.id);
            }
        }

        offset += sentence.originalText.length;
    }

    return protectedIds;
}

/**
 * Determine which words are immutable before
 * sending the narration to Gemini.
 *
 * The backend owns these protection rules.
 * Gemini may extend them but cannot remove them.
 */
export function getNarrationProtection(
    sentences: readonly ScriptSentence[],
    sections?: NarrationSections,
) {
    const source = sentences
        .map(sentence => sentence.originalText)
        .join('');

    const roles = new Map<string, 'title' | 'hadeeth' | 'commentary'>();
    if (sections) {
        if (source !== joinSections(sections)) invalid('SOURCE_MISMATCH');
        const matnStart = sections.title ? sections.title.length + 1 : 0;
        const matnEnd = matnStart + sections.hadeeth.length;
        const readOnlyWordIds = new Set<string>();
        const commentary: ScriptSentence[] = [];
        let offset = 0;
        for (const sentence of sentences) {
            const first = offset + sentence.words[0].start;
            const role = first < matnStart ? 'title' : first < matnEnd ? 'hadeeth' : 'commentary';
            roles.set(sentence.id, role);
            if (role === 'commentary') {
                commentary.push(sentence);
            } else {
                for (const word of sentence.words) readOnlyWordIds.add(word.id);
            }
            offset += sentence.originalText.length;
        }
        const explanation = commentary.map(sentence => sentence.originalText).join('');
        for (const id of findProtectedWords(explanation, commentary, false)) {
            readOnlyWordIds.add(id);
        }
        return { readOnlyWordIds, roles, allowTashkeelEditing: commentary.length > 0 };
    }

    const readOnlyWordIds = findProtectedWords(
        source,
        sentences,
    );

    /**
     * Without a recognizable main Hadeeth boundary,
     * automatic vocalization is unsafe.
     *
     * Delivery tags remain available.
     */
    const opening = source.indexOf('«');

    const closing =
        opening === -1
            ? -1
            : source.indexOf('»', opening + 1);

    const allowTashkeelEditing =
        opening !== -1 &&
        closing > opening + 1 &&
        /\p{Script=Arabic}/u.test(
            source.slice(opening + 1, closing),
        );

    return {
        readOnlyWordIds,
        roles,
        allowTashkeelEditing,
    };
}

/**
 * Ensure that Gemini only modifies Arabic
 * diacritics, without changing source letters.
 */
function validateTashkeel(
    original: string,
    proposed: string,
): void {
    /**
     * Gemini may return an already vocalized word
     * without changing any of its characters.
     *
     * An identical adjustment has no effect and
     * should not invalidate the complete narration.
     */
    if (proposed === original) {
        return;
    }

    if (
        !proposed ||
        proposed.length > original.length * 3 + 4 ||
        !ARABIC_WORD.test(original) ||
        !ARABIC_WORD.test(proposed) ||
        /^\p{M}/u.test(proposed) ||
        removeTashkeel(original) !==
        removeTashkeel(proposed)
    ) {
        invalid('INVALID_TASHKEEL');
    }

    for (
        const match of
        proposed.matchAll(/[\u064B-\u0652]+/gu)
    ) {
        const marks = match[0];

        const vowels = marks.replace(
            /\u0651/gu,
            '',
        );

        if (
            vowels.length > 1 ||
            new Set(marks).size !== marks.length
        ) {
            invalid('CONFLICTING_TASHKEEL');
        }
    }
}

/**
 * Gemini identifies the grammatical conjunction.
 *
 * The backend inserts the space while preserving
 * every existing character and diacritic.
 */
function separateConjunction(
    word: string,
): string {
    const match =
        /^(وَ?)(?=\p{L})/u.exec(word);

    if (
        !match ||
        !ARABIC_WORD.test(word)
    ) {
        invalid('INVALID_CONJUNCTION');
    }

    const prefix = match[1];

    const remaining = word.slice(
        prefix.length,
    );

    if (!remaining) {
        invalid('EMPTY_CONJUNCTION');
    }

    return `${prefix} ${remaining}`;
}

/**
 * Construct the narration copy using validated
 * word-level decisions.
 *
 * The original session input remains untouched.
 */
export function prepareNarration(
    source: string,

    indexed: ScriptSentence[],

    plan: NarrationPlan,

    narration?: EffectiveNarration,
    sections?: NarrationSections,
) {
    const original = indexed.map(
        sentence => sentence.originalText,
    ).join('');

    if (original !== source) {
        invalid('SOURCE_MISMATCH');
    }

    const sentenceIds = new Set(
        indexed.map(
            sentence => sentence.id,
        ),
    );

    const wordIds = new Set(
        indexed.flatMap(
            sentence => sentence.words.map(
                word => word.id,
            ),
        ),
    );

    const excluded = validateIds(
        plan.excludedSentenceIds,

        sentenceIds,
    );

    const commentary = validateIds(
        plan.commentarySentenceIds,

        sentenceIds,
    );

    const protectedWords = validateIds(
        plan.protectedWordIds,

        wordIds,
    );

    const conjunctions = validateIds(
        plan.conjunctionWordIds,

        wordIds,
    );

    const protection =
        getNarrationProtection(indexed, sections);

    // The reviewed title and matn cannot be reclassified or dropped by Gemini.
    for (const [id, role] of protection.roles) {
        if (role !== 'commentary') {
            excluded.delete(id);
            commentary.delete(id);
        }
    }

    /**
     * Merge backend-detected protection with any
     * additional religious words identified by Gemini.
     *
     * Gemini cannot remove backend protection.
     */
    for (const wordId of protection.readOnlyWordIds) {
        protectedWords.add(wordId);
    }

    const adjustments = new Map<string, string>();

    const seenAdjustments = new Set<string>();

    const editableWordIds = new Set<string>();

    if (protection.allowTashkeelEditing) {
        for (const sentence of indexed) {
            if (
                !commentary.has(sentence.id) ||
                excluded.has(sentence.id)
            ) {
                continue;
            }

            for (const word of sentence.words) {
                if (!protectedWords.has(word.id)) {
                    editableWordIds.add(word.id);
                }
            }
        }
    }

    for (const adjustment of plan.tashkeelAdjustments) {
        const { wordId, text } = adjustment;

        /**
         * Invented and duplicate identifiers remain
         * invalid provider output.
         */
        if (
            !wordIds.has(wordId) ||
            seenAdjustments.has(wordId)
        ) {
            invalid('INVALID_ADJUSTMENT_ID');
        }

        seenAdjustments.add(wordId);

        /**
         * Ignore unauthorized linguistic suggestions.
         *
         * The source word remains untouched.
         * Valid commentary adjustments can continue.
         */
        if (!editableWordIds.has(wordId)) {
            continue;
        }

        adjustments.set(wordId, text);
    }

    /**
     * Never insert conjunction spacing inside
     * protected religious content.
     */
    for (const wordId of protectedWords) {
        conjunctions.delete(wordId);
    }

    const retained: string[] = [];

    const expectedWords: string[] = [];

    const remappedIds =
        new Map<string, string>();

    /**
* Expected original values for protected words
* after exclusions and word reindexing.
*/
    const protectedOriginals =
        new Map<string, string>();

    for (const sentence of indexed) {
        const isExcluded = excluded.has(
            sentence.id,
        );

        const isCommentary = commentary.has(
            sentence.id,
        );

        if (isExcluded && isCommentary) {
            invalid('CONFLICTING_SENTENCE_CLASSIFICATION');
        }

        if (isExcluded) {
            for (const word of sentence.words) {
                if (
                    protectedWords.has(word.id) ||

                    adjustments.has(word.id) ||

                    conjunctions.has(word.id)
                ) {
                    invalid('EXCLUDED_SENTENCE_CONFLICT');
                }
            }

            continue;
        }

        let output = '';

        let cursor = 0;

        for (const word of sentence.words) {
            const originalWord =
                sentence.originalText.slice(
                    word.start,

                    word.end,
                );

            if (originalWord !== word.text) {
                invalid('WORD_OFFSET_MISMATCH');
            }

            output += sentence.originalText.slice(
                cursor,

                word.start,
            );

            let spokenWord = originalWord;

            const adjustment = adjustments.get(
                word.id,
            );

            if (
                adjustment !== undefined &&
                adjustment !== originalWord
            ) {
                /**
                 * Defensive invariant.
                 *
                 * Unauthorized provider suggestions have
                 * already been discarded above.
                 *
                 * Reaching this condition would indicate
                 * an internal protection failure.
                 */
                if (
                    !protection.allowTashkeelEditing ||
                    !isCommentary ||
                    protectedWords.has(word.id) ||
                    !editableWordIds.has(word.id)
                ) {
                    invalid('PROTECTED_WORD_ADJUSTMENT');
                }

                validateTashkeel(
                    originalWord,
                    adjustment,
                );

                spokenWord = adjustment;
            }

            const finalWordId =
                `w${expectedWords.length}`;

            remappedIds.set(
                word.id,
                finalWordId,
            );

            if (protectedWords.has(word.id)) {
                protectedOriginals.set(
                    finalWordId,
                    originalWord,
                );
            }

            if (conjunctions.has(word.id)) {
                spokenWord = separateConjunction(
                    spokenWord,
                );

                expectedWords.push(
                    ...spokenWord.split(' '),
                );
            } else {
                expectedWords.push(spokenWord);
            }

            output += spokenWord;

            cursor = word.end;
        }

        output += sentence.originalText.slice(
            cursor,
        );

        retained.push(output);
    }

    if (!retained.length) {
        invalid('NO_RETAINED_SENTENCES');
    }

    const narrationText = retained.join('');
    if (sections) {
        const original = joinSections({ ...sections, text: '' });
        if (narrationText !== original && !narrationText.startsWith(original + '\n')) {
            invalid('PROTECTED_WORD_ADJUSTMENT');
        }
    }

    /**
     * Re-index the actual spoken text.
     *
     * This keeps playback, word selection,
     * sentence regeneration and dictionary
     * corrections aligned with ElevenLabs.
     */
    const sentences = indexScript(
        narrationText,
    );

    const actualWords = sentences.flatMap(
        sentence => sentence.words,
    );

    if (
        actualWords.length !== expectedWords.length ||

        actualWords.some(
            (word, index) =>
                word.text !== expectedWords[index],
        )
    ) {
        invalid('REINDEX_MISMATCH');
    }

    /**
 * Final religious text integrity verification.
 *
 * Compare the reindexed narration against the
 * original protected words character-for-character.
 *
 * No normalization, trimming or diacritic removal
 * is permitted during this comparison.
 */
    const finalWords = new Map(
        actualWords.map(word => [
            word.id,
            word.text,
        ] as const),
    );

    for (
        const [wordId, originalWord]
        of protectedOriginals
    ) {
        if (finalWords.get(wordId) !== originalWord) {
            invalid('PROTECTED_WORD_ADJUSTMENT');
        }
    }

    for (const sentence of sentences) {
        if (protection.roles.get(sentence.id) === 'hadeeth') {
            sentence.isMatn = true;
        }
        const lockedIds = sentence.words
            .filter(word =>
                protectedOriginals.has(word.id) ||
                !protection.allowTashkeelEditing,
            )
            .map(word => word.id);

        if (lockedIds.length > 0) {
            sentence.protectedWordIds = lockedIds;
        }
    }

    /**
     * Translate Gemini's original word IDs
     * into the final narration word IDs.
     */
    const placements = plan.placements.map(
        placement => {
            const wordId = remappedIds.get(
                placement.wordId,
            );

            if (!wordId) {
                invalid('INVALID_TAG_TARGET');
            }

            return {
                wordId,

                tag: placement.tag,
            };
        },
    );

    /**
     * Retain all existing tag validation,
     * required-tag validation and integrity
     * checks from the original renderer.
     */
    const generatedScript = renderScript(
        narrationText,

        sentences,

        { placements },

        narration,
    );

    return {
        sentences,

        generatedScript,
    };
}
