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

import {
    confirmGeneration,
} from './generation-preview.service.ts';

const toResponse = (
    session: Session,
) => ({
    sessionId: session.id,

    status: session.status,

    generatedScript:
        session.generatedScript,

    sentences: session.sentences.map(
        ({
            id,
            index,
            originalText,
            words,
        }) => ({
            id,
            index,
            originalText,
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

            // Repeated confirmation returns the
            // existing prepared script.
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
                    const indexed = indexScript(
                        snapshot.originalText,
                    );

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

                    const plan = await planTags(
                        indexed,

                        snapshot.narration,

                        apiKey,

                        signal,
                    );

                    signal.throwIfAborted();

                    const generated =
                        renderScript(
                            snapshot.originalText,

                            indexed,

                            plan,

                            snapshot.narration,
                        );

                    session.sentences =
                        indexed;

                    session.generatedScript =
                        generated;
                },
            );

            return toResponse(session);
        },
    );
}