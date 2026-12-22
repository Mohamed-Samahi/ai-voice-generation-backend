import { AppError, InvalidOutputError, type InvalidOutputReason } from '../../shared/errors/app-error.ts';
import { logger } from '../../shared/logger/logger.ts';
import type { GenerationSnapshot } from './generation.types.ts';

import {
    llm,
} from '../../config/env.ts';

import {
    runStep,
    startWorkflow,
} from '../workflow/workflow.ts';

import type {
    Session,
    ScriptSentence,
} from '../sessions/session.types.ts';

import {
    getGenerationSettings,
} from '../settings/generation-settings.ts';

import {
    decryptProviderKey,
} from '../settings/settings.service.ts';

import {
    indexScript,
} from './script.text.ts';

import {
    prepareNarration,
} from './script.preparation.ts';

import {
    planTags,
    type NarrationPlan,
} from './script.ai.ts';

import {
    confirmGeneration,
} from './generation-preview.service.ts';

// Only recover from a rejected *suggestion* for an already reviewed draft.
// Safety blocks, provider failures and local integrity checks still stop the workflow.
const recoverable = new Set<InvalidOutputReason | 'TAG_REQUIRED_MISSING'>([
    'TAG_REQUIRED_MISSING',
    'GEMINI_INVALID_JSON', 'GEMINI_SCHEMA_MISMATCH', 'GEMINI_EMPTY_OUTPUT',
    'GEMINI_MAX_TOKENS', 'UNKNOWN_IDENTIFIER', 'DUPLICATE_IDENTIFIER',
    'INVALID_ADJUSTMENT_ID', 'INVALID_WORD',
    'INVALID_CONJUNCTION', 'EMPTY_CONJUNCTION', 'INVALID_TAG_TARGET',
    'INVALID_TAG_PLACEMENT', 'MISSING_OPENING_TAG', 'OPENING_PAUSE',
]);

function localPlan(sentences: ScriptSentence[], { narration }: GenerationSnapshot): NarrationPlan {
    const required = narration.requiredTagIds;
    const styleTag = {
        auto: 'calm', calm: 'calm', balanced: 'measured',
        emotional: 'emotional', energetic: 'firm',
    }[narration.deliveryStyle];
    const opening = required.find(id => id !== 'pause' && id !== 'short pause') ?? styleTag;
    const tags = [opening, ...required.filter(id => id !== opening)];
    // Prefer sentence boundaries. Preview has already checked capacity.
    const targets = [
        ...sentences.map(sentence => sentence.words[0]),
        ...sentences.flatMap(sentence => sentence.words.slice(1)),
    ];
    return {
        placements: tags.map((tag, index) => ({ tag, wordId: targets[index].id })),
        excludedSentenceIds: [],
        commentarySentenceIds: [],
        protectedWordIds: [],
        tashkeelAdjustments: [],
        conjunctionWordIds: [],
    };
}

async function prepareReviewedScript(
    snapshot: GenerationSnapshot, apiKey: string, signal: AbortSignal,
) {
    const { originalText, narration, sections } = snapshot;
    const indexed = indexScript(originalText);
    const render = (plan: NarrationPlan) =>
        prepareNarration(originalText, indexed, plan, narration, sections);
    try {
        const plan = await planTags(indexed, narration, apiKey, signal, sections);
        signal.throwIfAborted();
        return { ...render(plan), notice: undefined };
    } catch (error) {
        signal.throwIfAborted();
        const reason = error instanceof InvalidOutputError ? error.reason
            : error instanceof AppError && error.code === 'TAG_REQUIRED_MISSING' ? error.code
            : undefined;
        if (!sections || !reason || !recoverable.has(reason)) {
            throw error;
        }
        logger.warn('Using reviewed narration with local delivery tags', { reason });
        return {
            ...render(localPlan(indexed, snapshot)),
            notice: 'تعذّر تطبيق اقتراحات Gemini. استُخدم النص الذي راجعته بتشكيله الأصلي مع توجيهات إلقاء أساسية.',
        };
    }
}

export const toResponse = (
    session: Session,
) => ({
    sessionId: session.id,

    status: session.status,
    preparationNotice: session.preparationNotice,
    scriptRevision: session.scriptRevision ?? 0,
    catalog: session.confirmedGeneration?.narration.catalog,

    generatedScript:
        session.generatedScript,

    sentences: session.sentences.map(
        ({
            id,
            index,
            originalText,
            taggedText,
            section,
            words,
        }) => ({
            id,
            index,
            originalText,
            taggedText,
            section,
            words,
        }),
    ),
});

export function prepareScript(
    token: string,

    confirmationId: string,
) {
    return startWorkflow(
        token,

        async (session, signal) => {
            const snapshot =
                await confirmGeneration(
                    token,

                    session,

                    confirmationId,

                    signal,
                );

            // Avoid repeating paid AI preparation.
            if (
                session.generatedScript !== null
            ) {
                return toResponse(session);
            }

            await runStep(
                session,

                signal,

                {
                    step: 'script_preparation',

                    provider: llm.provider,

                    nextStatus: 'prepared',
                },

                async () => {
                    const settings =
                        await getGenerationSettings(
                            token,
                        );

                    const apiKey =
                        decryptProviderKey(
                            settings,

                            'geminiApiKey',
                        );

                    signal.throwIfAborted();

                    const prepared = await prepareReviewedScript(snapshot, apiKey, signal);
                    signal.throwIfAborted();

                    session.scriptRevision = 1;
                    session.preparationNotice = prepared.notice;
                    session.sentences =
                        prepared.sentences;

                    session.generatedScript =
                        prepared.generatedScript;
                },
            );

            return toResponse(session);
        },
    );
}
