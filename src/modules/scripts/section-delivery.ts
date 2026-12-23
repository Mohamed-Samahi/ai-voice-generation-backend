import type { ScriptSentence } from '../sessions/session.types.ts';
import type { EffectiveNarration } from './narration.ts';
import type { NarrationSections } from './narration-sections.ts';
import type { NarrationPlan, TagPlan } from './script.ai.ts';
import { getNarrationProtection } from './script.preparation.ts';
import { indexScript } from './script.text.ts';

const isPause = (tag: string) => tag === 'pause' || tag === 'short pause';

type Role = 'title' | 'hadeeth' | 'commentary';

// Direction placement and commentary vocalization are independent. A bad model
// placement must not invalidate other placements or discard the spoken text.
export function completeDirections(
    sentences: ScriptSentence[],
    roles: ReadonlyMap<string, Role>,
    narration: EffectiveNarration,
    suggestions: TagPlan['placements'],
): TagPlan['placements'] {
    const labels = new Map(
        narration.catalog.flatMap(
            (t) =>
                [
                    [t.label, t.id],
                    [t.id, t.id],
                ] as const,
        ),
    );
    const firstWords = sentences.map((s) => s.words[0].id);
    const targets = [...firstWords, ...sentences.flatMap((s) => s.words.slice(1).map((w) => w.id))];
    const valid = new Set(targets);
    const picked = new Map<string, string>();
    for (const { wordId, tag } of suggestions) {
        const id = labels.get(tag.trim().replace(/^\[|\]$/g, ''));
        if (!id || !valid.has(wordId) || picked.has(wordId) || (wordId === 'w0' && isPause(id)))
            continue;
        picked.set(wordId, id);
    }

    // Reserve one position for each required direction before filling uncovered
    // sentence openings. Preview has already checked the total capacity.
    const reserved = new Set<string>();
    const required = [...narration.requiredTagIds].sort(
        (a, b) => Number(isPause(a)) - Number(isPause(b)),
    );
    // If every slot is required, a non-pause must own the opening position.
    if (required.length === targets.length && required.length && !isPause(required[0])) {
        const opening = picked.get('w0');
        const index = opening && required.includes(opening) ? required.indexOf(opening) : 0;
        picked.set('w0', required.splice(index, 1)[0]);
        reserved.add('w0');
    }
    const innerWords = targets.slice(firstWords.length);
    for (const tag of required) {
        const available = (id: string) => !reserved.has(id) && !(id === 'w0' && isPause(tag));
        const target =
            targets.find((id) => available(id) && picked.get(id) === tag) ??
            (isPause(tag) ? innerWords.find((id) => available(id) && !picked.has(id)) : undefined) ??
            targets.find((id) => available(id) && !picked.has(id)) ??
            targets.find(available);
        if (target) {
            picked.set(target, tag);
            reserved.add(target);
        }
    }
    const style = {
        auto: 'reflective',
        calm: 'calm',
        balanced: 'measured',
        emotional: 'emotional',
        energetic: 'firm',
    }[narration.deliveryStyle];
    for (const sentence of sentences) {
        const first = sentence.words[0].id;
        if (picked.has(first)) continue;
        const role = roles.get(sentence.id);
        const label = role === 'hadeeth' ? 'calm' : role === 'title' ? 'measured' : style;
        picked.set(first, labels.get(label) ?? label);
    }
    return [...picked].map(([wordId, tag]) => ({ wordId, tag }));
}

interface Suggestion {
    vocalizedCommentary?: string;
    placements?: TagPlan['placements'];
    conjunctionWordIds?: string[];
}

// Resolve the model's continuous Arabic commentary against original word offsets.
// Punctuation, line breaks, quotations and the complete Hadeeth stay in our copy.
export function reviewedPlan(
    sentences: ScriptSentence[],
    sections: NarrationSections,
    narration: EffectiveNarration,
    suggestion: Suggestion,
): NarrationPlan {
    const { roles, readOnlyWordIds } = getNarrationProtection(sentences, sections);
    const commentary = sentences.filter((s) => roles.get(s.id) === 'commentary');
    const words = commentary.flatMap((s) => s.words);
    const adjustments: NarrationPlan['tashkeelAdjustments'] = [];
    const text = suggestion.vocalizedCommentary?.trim();
    const letters = (value: string) => value.match(/\p{L}/gu)?.join('');
    if (words.length && text && /(?=\p{L})\p{Script=Arabic}/u.test(text) && !/[\[\]]/u.test(text)) {
        const proposed = indexScript(text).flatMap((s) => s.words);
        if (proposed.length === words.length) {
            words.forEach((word, i) => {
                const next = proposed[i].text;
                if (
                    !readOnlyWordIds.has(word.id) &&
                    next !== word.text &&
                    /^[\p{Script=Arabic}\p{M}]+$/u.test(next) &&
                    letters(next) &&
                    letters(next) === letters(word.text)
                ) {
                    adjustments.push({ wordId: word.id, text: next });
                }
            });
        }
    }
    const conjunctions = new Set(suggestion.conjunctionWordIds);
    const spoken = new Map(adjustments.map((item) => [item.wordId, item.text]));
    return {
        commentarySentenceIds: commentary.map((s) => s.id),
        excludedSentenceIds: [],
        protectedWordIds: [],
        conjunctionWordIds: words
            .filter(
                (w) =>
                    conjunctions.has(w.id) &&
                    !readOnlyWordIds.has(w.id) &&
                    /^وَ?\p{L}[\p{Script=Arabic}\p{M}]*$/u.test(spoken.get(w.id) ?? w.text),
            )
            .map((w) => w.id),
        placements: completeDirections(sentences, roles, narration, suggestion.placements ?? []),
        tashkeelAdjustments: adjustments,
    };
}
