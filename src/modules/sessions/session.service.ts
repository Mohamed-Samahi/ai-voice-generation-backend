import { joinSections, prepareSections } from '../scripts/narration-sections.ts';

import * as sessionStore from './session.store.ts';

import type {
    Session,
    SessionResponse,
    CreateSessionResponse,
} from './session.types.ts';

import type {
    CreateSessionInput,
} from './session.schema.ts';

/**
 * Maps internal workflow state into a safe HTTP response.
 *
 * Session tokens, original scripts, provider request IDs
 * and binary audio buffers are excluded.
 */
const toSessionResponse = (
    session: Session,
    hasFinalAudio: boolean,
): SessionResponse => ({
    sessionId: session.id,

    audioRevision:
        session.audioRevision,

    status: session.status,
    currentStep: session.currentStep,

    totalSentences: session.sentences.length,

    completedSentences: session.sentences.filter(
        (sentence) => sentence.status === 'completed',
    ).length,

    hasFinalAudio,

    failure: session.failure,

    progress: session.progress,

    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
});

export const createSession = (
    input: CreateSessionInput,

    ownerId: string,
): CreateSessionResponse => {
    const sections = 'hadeeth' in input ? prepareSections(input) : undefined;
    const { session, token } =
        sessionStore.createSession(
            sections ? joinSections(sections) : input.text,
            ownerId,
        );

    if (sections) session.sections = sections;

    return {
        ...toSessionResponse(session, false),

        sessionToken: token,
    };
};

export const getSession = (
    token: string,
): SessionResponse => {
    const session = sessionStore.getSession(token);

    return toSessionResponse(
        session,
        sessionStore.hasFinalAudio(token),
    );
};

export const deleteSession = (
    token: string,
): void => {
    sessionStore.deleteSession(token);
};
