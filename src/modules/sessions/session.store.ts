import {
    randomBytes,
    randomUUID,
} from 'node:crypto';

import { env } from '../../config/env.ts';
import { AppError } from '../../shared/errors/app-error.ts';
import { logger } from '../../shared/logger/logger.ts';

import type { Session } from './session.types.ts';

import {
    closeStreams,
} from '../workflow/progress.ts';

import {
    WorkflowLimiter,
} from '../workflow/workflow-limiter.ts';

import type {
    ScriptSentence,
    AppliedCorrection,
} from './session.types.ts';

import type {
    SpeechConfig,
} from '../../shared/elevenlabs/elevenlabs.tts.ts';

const SESSION_TTL_MS =
    env.SESSION_TTL_MINUTES * 60_000;

const CLEANUP_INTERVAL_MS =
    env.SESSION_CLEANUP_INTERVAL_SECONDS * 1_000;

const MAX_AUDIO_BYTES =
    env.MAX_SESSION_AUDIO_MB * 1024 * 1024;

const FINAL_AUDIO_KEY = 'final';

interface SessionEntry {
    ownerId: string;

    session: Session;

    audioBuffers: Map<string, Buffer>;
    audioBytes: number;

    execution: AbortController | null;
}

/**
 * In-memory session store.
 *
 * Session tokens are used as private lookup keys.
 * Public session IDs are reserved for tracking and logging.
 *
 * Nothing stored here is persisted across server restarts.
 */
const sessions = new Map<string, SessionEntry>();

const workflowLimiter = new WorkflowLimiter(
    env.WORKFLOW_REQUESTS_PER_MINUTE,
);

let cleanupTimer: NodeJS.Timeout | undefined;

const touchSession = (session: Session): void => {
    const now = new Date();

    session.lastActivityAt = now;

    session.expiresAt = new Date(
        now.getTime() + SESSION_TTL_MS,
    );
};

const releaseSession = (
    token: string,
    entry: SessionEntry,
): void => {
    sessions.delete(token);

    entry.execution?.abort();

    closeStreams(entry.session);

    entry.audioBuffers.clear();
    entry.audioBytes = 0;

    logger.info('Session released', {
        sessionId: entry.session.id,
    });
};

const cleanupExpiredSessions = (): void => {
    const now = Date.now();

    let expiredCount = 0;

    for (const [token, entry] of sessions) {
        // Active executions manage their own operation deadlines.
        if (entry.execution) {
            continue;
        }

        if (entry.session.expiresAt.getTime() <= now) {
            releaseSession(token, entry);

            expiredCount++;
        }
    }

    if (expiredCount > 0) {
        logger.info('Expired sessions cleaned up', {
            expiredCount,
            activeSessions: sessions.size,
        });
    }
};

const getEntry = (token: string): SessionEntry => {
    const entry = sessions.get(token);

    if (!entry) {
        throw new AppError('SESSION_MISSING');
    }

    const expired =
        entry.session.expiresAt.getTime() <= Date.now();

    if (expired && !entry.execution) {
        releaseSession(token, entry);

        throw new AppError('SESSION_MISSING');
    }

    touchSession(entry.session);

    return entry;
};

export const createSession = (
    originalText: string,

    ownerId: string,
): {
    session: Session;
    token: string;
} => {
    cleanupExpiredSessions();

    if (sessions.size >= env.MAX_ACTIVE_SESSIONS) {
        throw new AppError('SESSION_LIMIT');
    }

    const token = randomBytes(32).toString('hex');

    const now = new Date();

    const session: Session = {
        id: randomUUID(),

        originalText,
        generatedScript: null,

        audioRevision: 0,

        sentences: [],

        dictionaryVersionId: null,

        speechConfig: null,

        status: 'idle',
        currentStep: null,

        failure: null,

        progress: {
            stage: 'idle',
            step: null,
            attempt: 0,
            sentenceNumber: null,
            totalSentences: 0,
            message: 'الجلسة جاهزة.',
        },

        createdAt: now,
        lastActivityAt: now,

        expiresAt: new Date(
            now.getTime() + SESSION_TTL_MS,
        ),
    };

    sessions.set(token, {
        ownerId,
        session,

        audioBuffers: new Map(),
        audioBytes: 0,

        execution: null,
    });

    logger.info('Session created', {
        sessionId: session.id,
        activeSessions: sessions.size,
    });

    return { session, token };
};

export const getSession = (
    token: string,
): Session => {
    return getEntry(token).session;
};

/**
 * Authorization boundary for generation sessions.
 *
 * Check ownership before touching a session's
 * expiration timer or accessing its contents.
 *
 * Missing and foreign sessions return the same
 * error to avoid exposing their existence.
 */
export function assertSessionOwner(
    token: string,
    userId: string,
): void {
    const entry = sessions.get(token);

    if (
        !entry ||
        entry.ownerId !== userId
    ) {
        throw new AppError(
            'SESSION_MISSING',
        );
    }

    // Validate expiration and refresh activity.
    getEntry(token);
}

export const deleteSession = (
    token: string,
): void => {
    const entry = getEntry(token);

    releaseSession(token, entry);
};

/**
 * Centralized session audio storage.
 *
 * Replacing any sentence invalidates the previously
 * assembled recording.
 *
 * Approved recordings remain immutable.
 */
const saveAudio = (
    token: string,
    key: string,
    buffer: Buffer,
): void => {
    const entry = getEntry(token);

    const previousSize =
        entry.audioBuffers.get(key)?.length ?? 0;

    const isClip = key !== FINAL_AUDIO_KEY;

    if (
        isClip &&
        entry.session.status === 'approved'
    ) {
        throw new AppError('ALREADY_APPROVED');
    }

    const staleBytes = isClip
        ? entry.audioBuffers
            .get(FINAL_AUDIO_KEY)?.length ?? 0
        : 0;

    const nextSize =
        entry.audioBytes -
        previousSize -
        staleBytes +
        buffer.length;

    if (nextSize > MAX_AUDIO_BYTES) {
        throw new AppError('AUDIO_LIMIT');
    }

    entry.audioBuffers.set(
        key,
        Buffer.from(buffer),
    );

    if (isClip) {
        entry.audioBuffers.delete(FINAL_AUDIO_KEY);
    }

    entry.audioBytes = nextSize;
};

export const saveSentenceAudio = (
    token: string,
    sentenceId: string,
    buffer: Buffer,
): void => {
    saveAudio(
        token,
        `sentence:${sentenceId}`,
        buffer,
    );
};

export const getSentenceAudio = (
    token: string,
    sentenceId: string,
): Buffer => {
    const entry = getEntry(token);

    const buffer = entry.audioBuffers.get(
        `sentence:${sentenceId}`,
    );

    if (!buffer) {
        throw new AppError('CLIP_MISSING');
    }

    return buffer;
};

export const saveFinalAudio = (
    token: string,

    buffer: Buffer,
): void => {
    const entry = getEntry(token);

    saveAudio(
        token,

        FINAL_AUDIO_KEY,

        buffer,
    );

    /**
     * Advance the revision only after a successful
     * final recording replacement.
     */
    entry.session.audioRevision++;

    delete entry.session.correction;
};

export const getFinalAudio = (
    token: string,
): Buffer => {
    const entry = getEntry(token);

    const buffer = entry.audioBuffers.get(
        FINAL_AUDIO_KEY,
    );

    if (!buffer) {
        throw new AppError('FINAL_MISSING');
    }

    return buffer;
};

export const hasFinalAudio = (
    token: string,
): boolean => {
    return getEntry(token)
        .audioBuffers
        .has(FINAL_AUDIO_KEY);
};

export const getRemainingAudioBytes = (
    token: string,
): number => {
    const entry = getEntry(token);

    return MAX_AUDIO_BYTES - entry.audioBytes;
};

/**
 * Ensures that only one workflow execution can modify
 * a session at any given time.
 *
 * The lock is acquired synchronously before awaiting
 * the supplied asynchronous operation.
 */
export const runExclusive = async <T>(
    token: string,
    operation: (
        session: Session,
        signal: AbortSignal,
    ) => Promise<T>,
): Promise<T> => {
    const entry = getEntry(token);

    if (entry.execution) {
        throw new AppError('BUSY');
    }

    const controller = new AbortController();

    entry.execution = controller;

    try {
        return await operation(
            entry.session,
            controller.signal,
        );
    } finally {
        entry.execution = null;

        if (sessions.get(token) === entry) {
            touchSession(entry.session);
        }
    }
};

/**
 * Combines two independent locks.
 *
 * 1. The existing generation-session lock.
 * 2. The authenticated user's workflow lock.
 *
 * Approval and playback remain independent
 * of expensive-operation rate limits.
 */
export function runWorkflowExclusive<T>(
    token: string,

    operation: (
        session: Session,
        signal: AbortSignal,
    ) => Promise<T>,
): Promise<T> {
    const { ownerId } = getEntry(token);

    return runExclusive(
        token,

        (session, signal) =>
            workflowLimiter.run(
                ownerId,

                () => operation(
                    session,
                    signal,
                ),
            ),
    );
}

export const startSessionCleanup = (): void => {
    if (cleanupTimer) {
        return;
    }

    cleanupTimer = setInterval(
        cleanupExpiredSessions,
        CLEANUP_INTERVAL_MS,
    );

    cleanupTimer.unref();

    logger.info('Session cleanup scheduler started', {
        ttlMinutes: env.SESSION_TTL_MINUTES,
        cleanupIntervalSeconds:
            env.SESSION_CLEANUP_INTERVAL_SECONDS,
    });
};

export const shutdownSessionStore = (): void => {
    if (cleanupTimer) {
        clearInterval(cleanupTimer);

        cleanupTimer = undefined;
    }

    const sessionCount = sessions.size;

    for (const [token, entry] of sessions) {
        releaseSession(token, entry);
    }

    logger.info('Session store shutdown completed', {
        releasedSessions: sessionCount,
    });
};

/**
 * Internal ownership lookup.
 *
 * Used by provider adapters to resolve the
 * correct authenticated account.
 */
export function getSessionOwnerId(
    token: string,
): string {
    return getEntry(token).ownerId;
}

/**
 * Release every temporary generation workflow
 * belonging to a deleted account.
 *
 * Aborts active requests, closes streams
 * and clears audio buffers.
 */
export function releaseUserSessions(
    userId: string,
): void {
    for (const [token, entry] of sessions) {
        if (entry.ownerId === userId) {
            releaseSession(token, entry);
        }
    }
}

interface AudioRevisionInput {
    sourceRevision: number;

    confirmationId: string;

    sentences: ScriptSentence[];

    replacements: ReadonlyMap<string, Buffer>;

    finalAudio: Buffer;

    config: SpeechConfig;
}

export function commitAudioRevision(
    token: string,
    input: AudioRevisionInput,
): AppliedCorrection {
    const entry = getEntry(token);

    const { session } = entry;

    const snapshot = session.correction;

    if (
        !snapshot?.proposal ||
        snapshot.confirmationId !==
        input.confirmationId ||
        snapshot.audioRevision !==
        input.sourceRevision ||
        session.audioRevision !==
        input.sourceRevision
    ) {
        throw new AppError(
            'CORRECTION_PREVIEW_STALE',
        );
    }

    return replaceRevision(entry, input, new Set(snapshot.selection.sentenceIds));
}

export function commitRetake(token: string, input: AudioRevisionInput) {
    const entry = getEntry(token);
    const { session } = entry;
    if (session.status !== 'reviewing' || session.correction || session.audioRevision !== input.sourceRevision ||
        input.replacements.size !== 1) throw new AppError('SCRIPT_STALE');
    return replaceRevision(entry, input, new Set(input.replacements.keys()));
}

function replaceRevision(entry: SessionEntry, input: AudioRevisionInput, expected: Set<string>) {
    const { session } = entry;
    if (session.status === 'approved') throw new AppError('ALREADY_APPROVED');

    if (
        !input.finalAudio.length ||
        expected.size === 0 ||
        expected.size !== input.replacements.size ||
        input.sentences.length !==
        session.sentences.length
    ) {
        throw new AppError(
            'INVALID_OUTPUT',
        );
    }

    // Build the next revision independently.
    // Existing audio remains untouched until
    // every validation has succeeded.
    const nextBuffers = new Map(
        entry.audioBuffers,
    );

    for (
        let index = 0;
        index < input.sentences.length;
        index++
    ) {
        const sentence = input.sentences[index];

        if (
            sentence.id !==
            session.sentences[index].id ||
            sentence.status !== 'completed'
        ) {
            throw new AppError(
                'INVALID_OUTPUT',
            );
        }

        const key = `sentence:${sentence.id}`;

        if (expected.has(sentence.id)) {
            const replacement =
                input.replacements.get(
                    sentence.id,
                );

            if (!replacement?.length) {
                throw new AppError(
                    'CLIP_MISSING',
                );
            }

            nextBuffers.set(
                key,
                replacement,
            );
        }

        if (!nextBuffers.get(key)?.length) {
            throw new AppError(
                'CLIP_MISSING',
            );
        }
    }

    for (const id of input.replacements.keys()) {
        if (
            !expected.has(id) ||
            !input.sentences.some(
                sentence => sentence.id === id,
            )
        ) {
            throw new AppError(
                'CORRECTION_PREVIEW_STALE',
            );
        }
    }

    nextBuffers.set(
        FINAL_AUDIO_KEY,
        input.finalAudio,
    );

    let nextBytes = 0;

    for (const buffer of nextBuffers.values()) {
        nextBytes += buffer.length;
    }

    if (nextBytes > MAX_AUDIO_BYTES) {
        throw new AppError(
            'AUDIO_LIMIT',
        );
    }

    const applied: AppliedCorrection = {
        confirmationId:
            input.confirmationId,

        sourceRevision:
            input.sourceRevision,

        audioRevision:
            input.sourceRevision + 1,

        affectedSentenceIds:
            input.sentences
                .filter(sentence =>
                    expected.has(sentence.id),
                )
                .map(sentence => sentence.id),
    };

    // Atomic in-process commit.
    // No asynchronous work is allowed below.
    entry.audioBuffers = nextBuffers;

    entry.audioBytes = nextBytes;

    session.sentences = input.sentences;

    session.speechConfig = Object.freeze({
        ...input.config,
    });

    session.dictionaryVersionId =
        input.config.dictionaryVersionId;

    session.audioRevision =
        applied.audioRevision;

    session.lastAppliedCorrection = applied;

    session.status = 'reviewing';

    delete session.correction;

    delete session.history;

    return applied;
}
