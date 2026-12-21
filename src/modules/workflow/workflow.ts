import { randomUUID } from 'node:crypto';

import {
    setTimeout as sleep,
} from 'node:timers/promises';

import {
    AppError,
    InvalidOutputError,
} from '../../shared/errors/app-error.ts';

import {
    logger,
} from '../../shared/logger/logger.ts';

import {
    runWorkflowExclusive,
} from '../sessions/session.store.ts';

import type {
    Session,
    ScriptSentence,
    SessionStatus,
    WorkflowStep,
    WorkflowFailure,
} from '../sessions/session.types.ts';

import { publish } from './progress.ts';

type Job<T> = (
    session: Session,
    signal: AbortSignal,
) => Promise<T>;

/**
 * Command Pattern
 *
 * Retain the failed operation within its active session.
 * The frontend cannot select arbitrary workflow operations
 * or manipulate checkpoint positions.
 */
const pending = new WeakMap<
    Session,
    Job<unknown>
>();

const maxAttempts = 3;

const maxWaitMs = 15_000;

const labels: Record<WorkflowStep, string> = {
    script_preparation:
        'إعداد النص وإضافة توجيهات الإلقاء',

    audio_generation:
        'توليد الصوت',

    audio_merging:
        'دمج المقاطع الصوتية',

    pronunciation_correction:
        'تصحيح النطق',

    dictionary_update:
        'تحديث قاموس النطق',

    audio_regeneration:
        'إعادة توليد الصوت',
};

export class WorkflowError extends AppError {
    readonly failure: WorkflowFailure;

    constructor(
        error: AppError,
        failure: WorkflowFailure,
    ) {
        super(error.code, {
            retryAfterMs: error.retryAfterMs,
        });

        this.failure = failure;
    }
}

interface StepOptions {
    step: WorkflowStep;

    sentence?: ScriptSentence;

    provider?: string;

    nextStatus: SessionStatus;
}

/**
 * Execute an individual workflow operation.
 *
 * Responsibilities:
 * - Progress publication
 * - Retry classification
 * - Exponential backoff
 * - Cancellation
 * - Structured logging
 * - Failure checkpoints
 */
export async function runStep<T>(
    session: Session,
    signal: AbortSignal,
    options: StepOptions,
    operation: () => Promise<T>,
): Promise<T> {
    const {
        step,
        sentence,
        provider,
        nextStatus,
    } = options;

    const sentenceNumber = sentence
        ? sentence.index + 1
        : null;

    const totalSentences = session.sentences.length;

    const label =
        labels[step] +
        (
            sentenceNumber
                ? ` للجملة ${sentenceNumber} من ${totalSentences}`
                : ''
        );

    session.currentStep = step;
    session.status = 'processing';
    session.failure = null;

    if (sentence) {
        sentence.status = 'processing';
    }

    for (let attempt = 1; ; attempt++) {
        if (signal.aborted) {
            throw new AppError('SESSION_CLOSED');
        }

        const position = {
            step,
            attempt,
            sentenceNumber,
            totalSentences,
        };

        const meta = {
            ...position,

            sessionId: session.id,

            sentenceId: sentence?.id,

            provider,
        };

        publish(session, {
            ...position,

            stage: 'running',

            message: 'جارٍ ' + label + '…',
        });

        logger.info(
            'Workflow step started',
            meta,
        );

        const started = Date.now();

        try {
            const result = await operation();

            if (signal.aborted) {
                throw new AppError('SESSION_CLOSED');
            }

            if (sentence) {
                sentence.status = 'completed';
            }

            session.status = nextStatus;
            session.currentStep = null;

            publish(session, {
                ...position,

                totalSentences: session.sentences.length,

                stage: 'completed',

                message: 'اكتمل ' + label + '.',
            });

            logger.info('Workflow step completed', {
                ...meta,

                durationMs: Date.now() - started,
            });

            return result;
        } catch (cause) {
            if (signal.aborted) {
                throw new AppError('SESSION_CLOSED');
            }

            const error = cause instanceof AppError
                ? cause
                : new AppError('INTERNAL');

            // Exponential backoff with randomized jitter.
            const backoff =
                500 * 2 ** (attempt - 1);

            const delay = Math.max(
                error.retryAfterMs,

                backoff +
                Math.floor(Math.random() * backoff),
            );

            const retry =
                error.recovery === 'auto' &&
                attempt < maxAttempts &&
                delay <= maxWaitMs;

            logger.warn('Workflow step failed', {
                ...meta,

                code: error.code,

                reason:
                    error instanceof InvalidOutputError
                        ? error.reason
                        : undefined,

                durationMs: Date.now() - started,

                willRetry: retry,

                delayMs: retry ? delay : undefined,
            });

            if (retry) {
                publish(session, {
                    ...position,

                    stage: 'waiting',

                    retryAt: Date.now() + delay,

                    message:
                        `تعذّر ${label} مؤقتًا. ` +
                        `ستبدأ المحاولة ${attempt + 1} ` +
                        `من ${maxAttempts} تلقائيًا.`,
                });

                try {
                    await sleep(
                        delay,
                        undefined,
                        { signal },
                    );
                } catch {
                    throw new AppError('SESSION_CLOSED');
                }

                continue;
            }

            // Automatic retries have been exhausted
            // or the failure requires manual intervention.

            if (sentence) {
                sentence.status = 'failed';
            }

            const correctionInProgress =
                Boolean(session.correction?.proposal);

            session.status =
                step === 'pronunciation_correction' ||
                    correctionInProgress
                    ? 'reviewing'
                    : 'failed';

            session.currentStep = null;

            const preserved =
                sentence &&
                    session.sentences.some(
                        item => item.status === 'completed',
                    )
                    ? ' احتفظنا بالمقاطع المكتملة في هذه الجلسة.'
                    : '';

            const correctionNotice =
                correctionInProgress
                    ? (
                        ' التسجيل السابق ما زال متاحًا.' +
                        ' قد تكون تعديلات القاموس قد حُفظت بالفعل.'
                    )
                    : '';

            const message =
                `تعذّر ${label}. ` +
                error.publicMessage +
                preserved +
                correctionNotice;

            const failure: WorkflowFailure = {
                id: randomUUID(),

                step,

                sentenceId: sentence?.id ?? null,

                code: error.code,

                message,

                recovery: error.recovery,

                retryable: error.recovery === 'auto',

                retryAt: error.retryAfterMs
                    ? Date.now() + error.retryAfterMs
                    : undefined,
            };

            session.failure = failure;

            publish(session, {
                ...position,

                stage: 'failed',

                message,

                retryAt: failure.retryAt,
            });

            throw new WorkflowError(
                error,
                failure,
            );
        }
    }
}

/**
 * Maintain the executable recovery checkpoint
 * for failed workflow operations.
 */
async function execute<T>(
    session: Session,
    signal: AbortSignal,
    job: Job<T>,
): Promise<T> {
    try {
        const result = await job(session, signal);

        pending.delete(session);

        return result;
    } catch (error) {
        if (
            !signal.aborted &&
            error instanceof WorkflowError &&
            error.recovery !== 'stop'
        ) {
            pending.set(session, job);
        }

        throw error;
    }
}

/**
 * Entry point for new workflow executions.
 *
 * Reuses the existing session execution lock.
 */
export function startWorkflow<T>(
    token: string,
    job: Job<T>,
): Promise<T> {
    return runWorkflowExclusive(
        token,
        async (session, signal) => {
            if (session.failure) {
                if (
                    session.failure.recovery === 'stop'
                ) {
                    throw new AppError(
                        session.failure.code,
                    );
                }

                throw new AppError('RETRY_REQUIRED');
            }

            return execute(
                session,
                signal,
                job,
            );
        },
    );
}

/**
 * Resume the failed operation associated with
 * the supplied single-use failure ID.
 */
export function retryWorkflow(
    token: string,
    failureId: string,
    usageChecked = false,
) {
    return runWorkflowExclusive(
        token,
        async (session, signal) => {
            const failure = session.failure;

            const job = pending.get(session);

            if (
                !failure ||
                !job ||
                failure.id !== failureId
            ) {
                throw new AppError('STALE_RETRY');
            }

            if (
                failure.recovery === 'review' &&
                !usageChecked
            ) {
                throw new AppError('REVIEW_REQUIRED');
            }

            const remaining =
                (failure.retryAt ?? 0) - Date.now();

            if (remaining > 0) {
                throw new AppError('TOO_EARLY', {
                    retryAfterMs: remaining,
                });
            }

            // Consume the checkpoint before execution
            // to prevent duplicate retry submissions.
            pending.delete(session);

            logger.info('Manual workflow retry', {
                sessionId: session.id,

                step: failure.step,

                sentenceId: failure.sentenceId,

                code: failure.code,

                usageChecked,
            });

            return execute(
                session,
                signal,
                job,
            );
        },
    );
}

/**
 * Discard only an AI correction checkpoint.
 *
 * The previously generated audio remains
 * available throughout correction recovery.
 */
export function discardCorrectionFailure(
    session: Session,
): void {
    const failure = session.failure;

    if (!failure || !session.correction) {
        return;
    }

    const correctionStep =
        failure.step ===
        'pronunciation_correction' ||
        failure.step ===
        'dictionary_update' ||
        failure.step ===
        'audio_regeneration' ||
        (
            failure.step === 'audio_merging' &&
            Boolean(session.correction.proposal)
        );

    if (!correctionStep) {
        return;
    }

    pending.delete(session);

    session.failure = null;

    session.currentStep = null;

    session.status = 'reviewing';

    publish(session, {
        stage: 'completed',

        step: null,

        attempt: 0,

        sentenceNumber: null,

        totalSentences:
            session.sentences.length,

        message:
            'تم الاحتفاظ بالتسجيل السابق. قد تبقى تعديلات القاموس المحفوظة سارية.',
    });
}