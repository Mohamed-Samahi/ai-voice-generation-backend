import {
    llm,
} from '../../config/env.ts';

import {
    runStep,
    startWorkflow,
} from '../workflow/workflow.ts';

import type {
    Session,
} from '../sessions/session.types.ts';

import {
    getGenerationSettings,
} from '../settings/generation-settings.ts';

import {
    decryptProviderKey,
} from '../settings/settings.service.ts';

import {
    indexScript,
    renderScript,
} from './script.text.ts';

import {
    planTags,
} from './script.ai.ts';

const toResponse = (session: Session) => ({
    sessionId: session.id,

    status: session.status,

    generatedScript: session.generatedScript,

    sentences: session.sentences.map(({
        id,
        index,
        originalText,
        words,
    }) => ({
        id,
        index,
        originalText,
        words,
    })),
});

export function prepareScript(token: string) {
    return startWorkflow(
        token,
        async (session, signal) => {
            // Reuse an already prepared script.
            if (session.generatedScript !== null) {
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
                    const indexed = indexScript(
                        session.originalText,
                    );

                    const settings =
                        await getGenerationSettings(
                            token,
                        );

                    const apiKey = decryptProviderKey(
                        settings,

                        'geminiApiKey',
                    );

                    signal.throwIfAborted();

                    const plan = await planTags(
                        indexed,

                        apiKey,

                        signal,
                    );

                    signal.throwIfAborted();

                    const script = renderScript(
                        session.originalText,
                        indexed,
                        plan,
                    );

                    session.sentences = indexed;

                    session.generatedScript = script;
                },
            );

            return toResponse(session);
        },
    );
}