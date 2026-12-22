import {
    AppError,
    InvalidOutputError,
} from '../../shared/errors/app-error.ts';

import type { ScriptSentence, ScriptWord } from '../sessions/session.types.ts';

import type { TagPlan } from './script.ai.ts';

import {
    BUILT_IN_TAGS,
} from './narration.ts';

import type {
    EffectiveNarration,
} from './narration.ts';

const sentences = new Intl.Segmenter('ar', { granularity: 'sentence' });
const words = new Intl.Segmenter('ar', { granularity: 'word' });

export function indexScript(text: string): ScriptSentence[] {
    // Prevent pre-existing delivery instructions from bypassing the tag list.
    if (/\[[^\]\n]*[a-zA-Z][^\]\n]*\]/u.test(text)) {
        throw new AppError('DIRECTIONS');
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
    if (!last) throw new AppError('EMPTY_SCRIPT');
    last.originalText += prefix;
    return result;
}

interface InsertedSpan {
    start: number;
    end: number;
}

function restoreOriginal(
    generated: string,
    spans: InsertedSpan[],
): string {
    const parts: string[] = [];

    let cursor = 0;

    for (const span of spans) {
        parts.push(
            generated.slice(
                cursor,
                span.start,
            ),
        );

        cursor = span.end;
    }

    parts.push(
        generated.slice(cursor),
    );

    return parts.join('');
}

export function renderScript(
    text: string,
    indexed: ScriptSentence[],
    plan: TagPlan,

    narration: EffectiveNarration = {
        deliveryStyle: 'auto',

        catalog: BUILT_IN_TAGS,

        requiredTagIds: [],
    },
): string {
    const source = indexed.map(
        sentence => sentence.originalText,
    ).join('');

    if (source !== text) {
        throw new InvalidOutputError(
            'RENDER_SOURCE_MISMATCH',
        );
    }

    const wordIds = new Set(
        indexed.flatMap(
            sentence => sentence.words.map(
                word => word.id,
            ),
        ),
    );

    const catalog = new Map(
        narration.catalog.map(
            tag => [tag.id, tag.label],
        ),
    );

    const placements =
        new Map<string, string>();

    const usedTagIds =
        new Set<string>();

    for (const placement of plan.placements) {
        const { wordId, tag } = placement;

        const label = catalog.get(tag);

        if (
            !wordIds.has(wordId) ||
            placements.has(wordId) ||
            !label
        ) {
            throw new InvalidOutputError(
                'INVALID_TAG_PLACEMENT',
            );
        }

        if (
            wordId === 'w0' &&
            (tag === 'pause' || tag === 'short pause')
        ) {
            throw new InvalidOutputError(
                'OPENING_PAUSE',
            );
        }

        placements.set(
            wordId,
            label,
        );

        usedTagIds.add(tag);
    }

    if (!placements.has('w0')) {
        throw new InvalidOutputError(
            'MISSING_OPENING_TAG',
        );
    }

    for (const id of narration.requiredTagIds) {
        if (!usedTagIds.has(id)) {
            throw new AppError(
                'TAG_REQUIRED_MISSING',
            );
        }
    }

    const spans: InsertedSpan[] = [];

    const renderedSentences: string[] = [];

    let generatedOffset = 0;

    for (const sentence of indexed) {
        let cursor = 0;

        let output = '';

        for (const word of sentence.words) {
            const label = placements.get(
                word.id,
            );

            if (!label) continue;

            output += sentence.originalText.slice(
                cursor,
                word.start,
            );

            const insertion =
                `[${label}] `;

            const start =
                generatedOffset +
                output.length;

            spans.push({
                start,

                end:
                    start +
                    insertion.length,
            });

            output += insertion;

            cursor = word.start;
        }

        output += sentence.originalText.slice(
            cursor,
        );

        renderedSentences.push(output);

        generatedOffset += output.length;
    }

    const generated =
        renderedSentences.join('');

    const restored = restoreOriginal(
        generated,
        spans,
    );

    if (restored !== text) {
        throw new InvalidOutputError(
            'RENDER_INTEGRITY_FAILURE',
        );
    }

    // Commit only after every integrity and
    // required-tag validation has passed.
    indexed.forEach((sentence, index) => {
        sentence.taggedText =
            renderedSentences[index];
    });

    return generated;
}
