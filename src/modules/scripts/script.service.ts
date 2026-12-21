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
} from './script.text.ts';

import {
    prepareNarration,
} from './script.preparation.ts';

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

                    /**
                     * One Gemini request handles
                     * content classification,
                     * Tashkeel, conjunctions
                     * and delivery tags.
                     */
                    const plan = await planTags(
                        indexed,

                        snapshot.narration,

                        apiKey,

                        signal,
                        snapshot.sections,
                    );

                    signal.throwIfAborted();

                    const prepared =
                        prepareNarration(
                            snapshot.originalText,

                            indexed,

                            plan,

                            snapshot.narration,
                            snapshot.sections,
                        );

                    signal.throwIfAborted();

                    /**
                     * Commit only after every
                     * linguistic and structural
                     * validation has passed.
                     */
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
