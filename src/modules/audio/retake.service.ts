import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../../shared/errors/app-error.ts';
import { synthesizeSpeech } from '../../shared/elevenlabs/elevenlabs.tts.ts';
import {
    commitRetake,
    getFinalAudio,
    getSentenceAudio,
    getRemainingAudioBytes,
    runWorkflowExclusive,
} from '../sessions/session.store.ts';
import { getGenerationSettings } from '../settings/generation-settings.ts';
import { decryptProviderKey } from '../settings/settings.service.ts';
import { applyPronunciationContext } from '../corrections/pronunciation-context.ts';
import { parseTaggedScript } from '../scripts/script.review.ts';
import { toResponse } from '../scripts/script.service.ts';
import { getNextRequestIds, getPreviousRequestIds } from './audio.stitching.ts';
import { mergeMp3 } from './merge-mp3.ts';

const retake = z.strictObject({
    audioRevision: z.number().int().positive(),
    sentenceId: z.string().regex(/^s\d+$/),
    taggedText: z.string().min(1).max(40000),
});

export function retakeSentence(token: string, input: unknown) {
    const { audioRevision, sentenceId, taggedText } = retake.parse(input);
    return runWorkflowExclusive(token, async (session, signal) => {
        const snapshot = session.confirmedGeneration;
        const config = session.speechConfig;
        if (
            !config ||
            !snapshot?.sections ||
            session.status !== 'reviewing' ||
            session.failure ||
            session.correction ||
            session.audioRevision !== audioRevision
        )
            throw new AppError('SCRIPT_STALE');
        const target = session.sentences.find((s) => s.id === sentenceId);
        if (!target || taggedText.trim() === target.taggedText.trim())
            throw new AppError('VALIDATION');
        const parts = { title: '', hadeeth: '', text: '' };
        for (const sentence of session.sentences) {
            if (!sentence.section) throw new AppError('SCRIPT_STALE');
            parts[sentence.section] +=
                sentence === target
                    ? sentence.taggedText.replace(/\S[\s\S]*?(?=\s*$)/u, () => taggedText.trim())
                    : sentence.taggedText;
        }
        const next = parseTaggedScript(parts, snapshot.narration);
        if (
            next.sentences.length !== session.sentences.length ||
            next.sentences.some(
                (s, i) =>
                    s.originalText !== session.sentences[i].originalText ||
                    (s.id !== sentenceId && s.taggedText !== session.sentences[i].taggedText),
            )
        ) {
            throw new AppError('TAGS_ONLY');
        }
        const replacement = { ...target, taggedText: next.sentences[target.index].taggedText };
        const settings = await getGenerationSettings(token);
        const budget = getRemainingAudioBytes(token) + getSentenceAudio(token, target.id).length;
        const result = await synthesizeSpeech({
            apiKey: decryptProviderKey(settings, 'elevenLabsApiKey'),
            text: applyPronunciationContext(
                replacement,
                config.contextualPronunciations,
                replacement.protectedWordIds,
            ),
            config: target.isMatn
                ? { ...config, dictionaryId: null, dictionaryVersionId: null }
                : config,
            previousRequestIds: getPreviousRequestIds(session.sentences, target.index),
            nextRequestIds: getNextRequestIds(session.sentences, target.index),
            maxBytes: budget,
            signal,
        });
        signal.throwIfAborted();
        replacement.requestId = result.requestId;
        replacement.generatedAt = new Date();
        const sentences = session.sentences.map((s) => (s === target ? replacement : s));
        const clips = sentences.map((s) =>
            s.id === sentenceId ? result.audio : getSentenceAudio(token, s.id),
        );
        const finalAudio = await mergeMp3(
            clips,
            budget - result.audio.length + getFinalAudio(token).length,
            signal,
        );
        signal.throwIfAborted();
        commitRetake(token, {
            sourceRevision: audioRevision,
            confirmationId: randomUUID(),
            sentences,
            replacements: new Map([[sentenceId, result.audio]]),
            finalAudio,
            config,
        });
        session.generatedScript = next.generatedScript;
        return { ...toResponse(session), audioRevision: session.audioRevision };
    });
}
