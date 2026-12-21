import {
    randomUUID,
} from 'node:crypto';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    withAccountLock,
} from '../../shared/concurrency/account-lock.ts';

import {
    getHistoryPage,
} from '../../shared/elevenlabs/elevenlabs.history.ts';

import {
    getSession,
    getSessionOwnerId,
} from '../sessions/session.store.ts';

import type {
    Session,
    HistorySaveState,
} from '../sessions/session.types.ts';

import {
    findSettings,
} from '../settings/settings.repository.ts';

import {
    decryptProviderKey,
} from '../settings/settings.service.ts';

import {
    findUserById,
} from '../users/user.repository.ts';

import {
    resolveHistoryIds,
} from './history.match.ts';

import {
    saveRecording,
    findRecording,
} from './recording.repository.ts';

const MAX_SAVE_ATTEMPTS = 3;

const SAVE_TIMEOUT_MS = 12_000;

const RETRY_DELAY_MS = 3_000;

function defaultTitle(
    date: Date,
): string {
    const formatted =
        new Intl.DateTimeFormat(
            'ar-EG',
            {
                dateStyle: 'medium',

                timeStyle: 'short',

                timeZone: 'Asia/Dubai',
            },
        ).format(date);

    return `تسجيل ${formatted}`;
}

function historyResponse(
    state: HistorySaveState,
) {
    return {
        status: state.status,

        recordingId:
            state.status === 'saved'
                ? state.recordingId
                : null,

        message: state.message,

        canRetry:
            state.status === 'failed' &&
            state.attempts <
            MAX_SAVE_ATTEMPTS,

        retryAt:
            state.status === 'failed'
                ? state.nextAttemptAt
                : undefined,
    };
}

export async function readApprovalHistory(
    token: string,
) {
    const session = getSession(token);

    const state = session.history;

    if (
        session.status !== 'approved' ||
        !state ||
        state.audioRevision !== session.audioRevision
    ) {
        return null;
    }

    if (state.status === 'saved') {
        try {
            await findRecording(
                getSessionOwnerId(token),
                state.recordingId,
            );
        } catch (error) {
            if (
                error instanceof AppError &&
                error.code === 'RECORDING_NOT_FOUND'
            ) {
                return {
                    status: 'removed' as const,

                    recordingId: null,

                    canRetry: false,

                    message:
                        'تم حذف التسجيل من السجل. لا يزال بإمكانك تنزيله من الجلسة الحالية.',
                };
            }

            throw error;
        }
    }

    return historyResponse(state);
}

export async function saveApprovedHistory(
    token: string,

    session: Session,

    signal: AbortSignal,

    title?: string,
) {
    const now = new Date();

    const state: HistorySaveState =
        session.history ?? {
            recordingId: randomUUID(),

            audioRevision:
                session.audioRevision,

            title:
                title ?? defaultTitle(now),

            createdAt: now,

            attempts: 0,

            status: 'pending',

            message:
                'جارٍ حفظ التسجيل في السجل.',
        };

    session.history = state;

    if (
        state.audioRevision !==
        session.audioRevision
    ) {
        throw new AppError(
            'RECORDING_REVISION_STALE',
        );
    }

    if (state.status === 'saved') {
        try {
            await findRecording(
                getSessionOwnerId(token),

                state.recordingId,
            );

            return historyResponse(state);
        } catch (error) {
            if (signal.aborted) {
                throw new AppError(
                    'SESSION_CLOSED',
                );
            }

            if (
                error instanceof AppError &&
                error.code === 'RECORDING_NOT_FOUND'
            ) {
                return {
                    status: 'removed' as const,

                    recordingId: null,

                    canRetry: false,

                    message:
                        'تم حذف التسجيل من السجل. لا يزال بإمكانك تنزيله من الجلسة الحالية.',
                };
            }

            return {
                status: 'failed' as const,

                recordingId: null,

                canRetry: true,

                message:
                    'تعذّر التحقق من سجل التسجيلات. لا يزال بإمكانك تنزيل التسجيل الحالي.',
            };
        }
    }

    if (
        state.attempts >= MAX_SAVE_ATTEMPTS ||
        (
            state.nextAttemptAt !== undefined &&
            state.nextAttemptAt > Date.now()
        )
    ) {
        return historyResponse(state);
    }

    state.attempts++;

    state.status = 'pending';

    const timeout =
        AbortSignal.timeout(
            SAVE_TIMEOUT_MS,
        );

    const active = AbortSignal.any([
        signal,
        timeout,
    ]);

    try {
        const ownerId =
            getSessionOwnerId(token);

        const settings =
            await findSettings(ownerId);

        active.throwIfAborted();

        if (
            session.credentialVersion &&
            settings.credentialVersion !==
            session.credentialVersion
        ) {
            throw new AppError(
                'PROVIDER_CREDENTIALS_CHANGED',
            );
        }

        const apiKey = decryptProviderKey(
            settings,
            'elevenLabsApiKey',
        );

        const requestIds =
            session.sentences.map(
                sentence => {
                    if (
                        !sentence.requestId ||
                        sentence.status !==
                        'completed'
                    ) {
                        throw new AppError(
                            'HISTORY_INCOMPLETE',
                        );
                    }

                    return sentence.requestId;
                },
            );

        const historyItemIds =
            await resolveHistoryIds(
                requestIds,

                cursor =>
                    getHistoryPage(
                        apiKey,
                        active,
                        cursor,
                    ),
            );

        active.throwIfAborted();

        await withAccountLock(
            ownerId,

            async () => {
                const [user, current] =
                    await Promise.all([
                        findUserById(ownerId),

                        findSettings(ownerId),
                    ]);

                active.throwIfAborted();

                if (!user || user.deleting) {
                    throw new AppError(
                        'ACCOUNT_DELETING',
                    );
                }

                const live =
                    getSession(token);

                if (
                    live !== session ||
                    live.status !== 'approved' ||
                    live.audioRevision !==
                    state.audioRevision
                ) {
                    throw new AppError(
                        'RECORDING_REVISION_STALE',
                    );
                }

                if (
                    current.credentialVersion !==
                    settings.credentialVersion
                ) {
                    throw new AppError(
                        'PROVIDER_CREDENTIALS_CHANGED',
                    );
                }

                await saveRecording({
                    _id: state.recordingId,

                    ownerId,

                    title: state.title,

                    createdAt:
                        state.createdAt,

                    historyItemIds,
                });
            },
        );

        state.status = 'saved';

        state.message =
            'تم حفظ التسجيل في السجل بنجاح.';

        delete state.nextAttemptAt;
    } catch (error) {
        if (signal.aborted) {
            throw new AppError(
                'SESSION_CLOSED',
            );
        }

        const failure = timeout.aborted
            ? new AppError('HISTORY_TIMEOUT')
            : error instanceof AppError
                ? error
                : new AppError(
                    'HISTORY_SAVE_FAILED',
                );

        state.status = 'failed';

        state.message =
            failure.publicMessage +
            ' يمكنك تنزيل التسجيل المعتمد الآن.';

        if (
            state.attempts < MAX_SAVE_ATTEMPTS
        ) {
            state.nextAttemptAt =
                Date.now() +
                Math.max(
                    RETRY_DELAY_MS,
                    failure.retryAfterMs,
                );
        } else {
            delete state.nextAttemptAt;
        }
    }

    return historyResponse(state);
}