import { AppError } from '../../shared/errors/app-error.ts';
import type { ScriptSentence, ScriptWord } from '../sessions/session.types.ts';
import type { TagPlan } from './script.ai.ts';

const sentences = new Intl.Segmenter('ar', { granularity: 'sentence' });
const words = new Intl.Segmenter('ar', { granularity: 'word' });

export function indexScript(text: string): ScriptSentence[] {
    // Prevent pre-existing delivery instructions from bypassing the tag list.
    if (/\[[^\]\n]*[a-zA-Z][^\]\n]*\]/u.test(text)) {
        throw new AppError(422, 'Submit the original text without English bracketed directions.');
    }

    const result: ScriptSentence[] = [];
    let wordId = 0;
    let prefix = '';

    for (const { segment } of sentences.segment(text)) {
        const tokens: ScriptWord[] = [];

        for (const part of words.segment(segment)) {
            if (!part.isWordLike) continue;

            tokens.push({
                id: 'w' + wordId++,
                index: tokens.length,
                text: part.segment,
                start: prefix.length + part.index,
                end: prefix.length + part.index + part.segment.length,
            });
        }

        if (!tokens.length) {
            prefix += segment;
            continue;
        }

        const originalText = prefix + segment;
        prefix = '';
        result.push({
            id: 's' + result.length,
            index: result.length,
            originalText,
            taggedText: '',
            words: tokens,
            status: 'pending',
            requestId: null,
            generatedAt: null,
            correctionAttempts: [],
        });
    }

    const last = result.at(-1);
    if (!last) throw new AppError(422, 'No readable words found.');
    last.originalText += prefix;
    return result;
}

export function renderScript(
    text: string,
    indexed: ScriptSentence[],
    plan: TagPlan,
) {
    const ids = new Set(indexed.flatMap(s => s.words.map(w => w.id)));
    const tags = new Map<string, string>();

    for (const { wordId, tag } of plan.placements) {
        if (!ids.has(wordId) || tags.has(wordId)) {
            throw new AppError(502, 'Invalid or repeated tag position.');
        }
        tags.set(wordId, tag);
    }

    if (indexed.map(s => s.originalText).join('') !== text) {
        throw new Error('Script segmentation changed the original text');
    }

    // Copy untouched source slices. Never reconstruct Arabic by joining words.
    for (const sentence of indexed) {
        let cursor = 0;
        let output = '';

        for (const word of sentence.words) {
            const tag = tags.get(word.id);
            if (!tag) continue;
            output += sentence.originalText.slice(cursor, word.start);
            output += '[' + tag + '] ';
            cursor = word.start;
        }

        sentence.taggedText = output + sentence.originalText.slice(cursor);
    }

    const generated = indexed.map(s => s.taggedText).join('');
    if (generated.replace(/\[[a-z]+\] /g, '') !== text) {
        throw new Error('Tag rendering changed the original text');
    }
    return generated;
}