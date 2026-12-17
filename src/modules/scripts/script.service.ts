import { AppError } from '../../shared/errors/app-error.ts';
import { runExclusive } from '../sessions/session.store.ts';
import type { Session } from '../sessions/session.types.ts';
import { getScriptConfig } from '../settings/settings.service.ts';
import { indexScript, renderScript } from './script.text.ts';
import { planTags } from './script.ai.ts';

const toResponse = (session: Session) => ({
    sessionId: session.id,
    status: session.status,
    generatedScript: session.generatedScript,
    sentences: session.sentences.map(({ id, index, originalText, words }) => ({
        id, index, originalText, words,
    })),
});

export function prepareScript(token: string) {
    return runExclusive(token, async (session, signal) => {
        if (session.generatedScript !== null) return toResponse(session);

        session.status = 'processing';
        session.currentStep = 'script_preparation';
        session.failure = null;

        try {
            const indexed = indexScript(session.originalText);
            const { scriptTaggingPrompt } = await getScriptConfig();
            signal.throwIfAborted();

            const plan = await planTags(
                indexed,
                scriptTaggingPrompt,
                signal,
            );
            signal.throwIfAborted();

            const script = renderScript(session.originalText, indexed, plan);

            session.sentences = indexed;
            session.generatedScript = script;
            session.status = 'prepared';

            return toResponse(session);
        } catch (error) {
            if (signal.aborted) throw new AppError(409, 'Session closed.');

            session.status = 'failed';
            session.failure = {
                step: 'script_preparation',
                sentenceId: null,
                message: error instanceof AppError
                    ? error.message
                    : 'Script preparation failed.',
                retryable: error instanceof AppError && error.statusCode === 429,
            };

            throw error;
        } finally {
            session.currentStep = null;
        }
    });
}