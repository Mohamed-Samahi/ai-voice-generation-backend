import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    saveSentenceAudio,
} from '../sessions/session.store.ts';

import type {
    ScriptSentence,
} from '../sessions/session.types.ts';

import {
    runStep,
    startWorkflow,
} from './workflow.ts';

/**
 * Dependency Injection
 *
 * Phase 7 will supply the actual ElevenLabs client.
 * The workflow remains independent of the TTS provider.
 */
type Synthesize = (
    sentence: Readonly<ScriptSentence>,
    signal: AbortSignal,
) => Promise<{
    audio: Buffer;
    requestId: string;
}>;

export function generateSentences(
    token: string,
    synthesize: Synthesize,
) {
    return startWorkflow(
        token,
        async (session, signal) => {
            if (
                !session.generatedScript ||
                !session.sentences.length
            ) {
                throw new AppError('NO_SCRIPT');
            }

            for (const sentence of session.sentences) {
                /**
                 * Checkpoint Pattern
                 *
                 * Successfully generated sentences
                 * are skipped during recovery.
                 */
                if (sentence.status === 'completed') {
                    continue;
                }

                await runStep(
                    session,
                    signal,
                    {
                        step: 'audio_generation',

                        sentence,

                        provider: 'elevenlabs',

                        nextStatus:
                            sentence.index ===
                                session.sentences.length - 1
                                ? 'generated'
                                : 'processing',
                    },

                    async () => {
                        const result = await synthesize(
                            sentence,
                            signal,
                        );

                        signal.throwIfAborted();

                        if (
                            !result.audio.length ||
                            !result.requestId
                        ) {
                            throw new AppError(
                                'INVALID_OUTPUT',
                            );
                        }

                        saveSentenceAudio(
                            token,
                            sentence.id,
                            result.audio,
                        );

                        sentence.requestId =
                            result.requestId;

                        sentence.generatedAt =
                            new Date();
                    },
                );
            }

            return {
                sessionId: session.id,

                status: session.status,

                completedSentences:
                    session.sentences.length,
            };
        },
    );
}