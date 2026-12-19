import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    getHistoryAudio,
} from '../../shared/elevenlabs/elevenlabs.history.ts';

import {
    findSettings,
} from '../settings/settings.repository.ts';

import {
    decryptProviderKey,
} from '../settings/settings.service.ts';

import {
    mergeMp3,
} from '../audio/merge-mp3.ts';

import {
    findRecording,
} from './recording.repository.ts';

import type {
    Recording,
} from './recording.repository.ts';

import {
    MAX_HISTORY_CLIPS,
} from './history.match.ts';

const MAX_ENTRIES = 2;

const MAX_CONSUMERS = 8;

const CACHE_TTL_MS = 60_000;

const REBUILD_TIMEOUT_MS = 90_000;

const MAX_AUDIO_BYTES =
    24 * 1024 * 1024;

interface PlaybackEntry {
    ownerId: string;

    loginId: string;

    recordingId: string;

    credentialVersion: string;

    controller: AbortController;

    promise: Promise<Buffer>;

    consumers: number;

    completed: boolean;

    timer?: NodeJS.Timeout;
}

const entries = new Map<
    string,
    PlaybackEntry
>();

function releaseEntry(
    key: string,
    entry: PlaybackEntry,
): void {
    if (entries.get(key) !== entry) {
        return;
    }

    entries.delete(key);

    if (entry.timer) {
        clearTimeout(entry.timer);
    }

    entry.controller.abort();
}

export function clearRecordingPlayback(
    ownerId: string,

    recordingId?: string,
): void {
    for (const [key, entry] of entries) {
        if (
            entry.ownerId === ownerId &&
            (
                recordingId === undefined ||
                entry.recordingId === recordingId
            )
        ) {
            releaseEntry(key, entry);
        }
    }
}

export function clearLoginPlayback(
    loginId: string,
): void {
    for (const [key, entry] of entries) {
        if (entry.loginId === loginId) {
            releaseEntry(key, entry);
        }
    }
}

export function shutdownPlayback(): void {
    for (const [key, entry] of entries) {
        releaseEntry(key, entry);
    }
}

async function reconstruct(
    recording: Recording,

    apiKey: string,

    signal: AbortSignal,
): Promise<Buffer> {
    const ids = recording.historyItemIds;

    if (
        !ids.length ||
        ids.length > MAX_HISTORY_CLIPS
    ) {
        throw new AppError(
            'HISTORY_LIMIT',
        );
    }

    const timeout = AbortSignal.timeout(
        REBUILD_TIMEOUT_MS,
    );

    const active = AbortSignal.any([
        signal,
        timeout,
    ]);

    const clips: Buffer[] = [];

    let total = 0;

    try {
        // Sequential reads bound provider pressure
        // and preserve the original clip order.
        for (const id of ids) {
            active.throwIfAborted();

            const remaining =
                MAX_AUDIO_BYTES - total;

            if (remaining <= 0) {
                throw new AppError(
                    'HISTORY_LIMIT',
                );
            }

            const clip = await getHistoryAudio(
                apiKey,

                id,

                remaining,

                active,
            );

            clips.push(clip);

            total += clip.length;
        }

        active.throwIfAborted();

        try {
            return await mergeMp3(
                clips,
                MAX_AUDIO_BYTES,
                active,
            );
        } catch (error) {
            if (
                error instanceof AppError &&
                error.code === 'AUDIO_LIMIT'
            ) {
                throw new AppError(
                    'HISTORY_LIMIT',
                );
            }

            throw new AppError(
                'HISTORY_MERGE_FAILED',
            );
        }
    } catch (error) {
        if (timeout.aborted) {
            throw new AppError(
                'HISTORY_TIMEOUT',
            );
        }

        if (signal.aborted) {
            throw new AppError(
                'SESSION_CLOSED',
            );
        }

        if (error instanceof AppError) {
            if (
                error.code === 'UNAVAILABLE' ||
                error.code === 'CONNECT_TIMEOUT' ||
                error.code === 'VOICE_SERVICE_ERROR'
            ) {
                throw new AppError(
                    'HISTORY_UNAVAILABLE',
                );
            }

            throw error;
        }

        throw new AppError(
            'HISTORY_UNAVAILABLE',
        );
    } finally {
        clips.length = 0;
    }
}

function createEntry(
    key: string,

    recording: Recording,

    loginId: string,

    credentialVersion: string,

    apiKey: string,
): PlaybackEntry {
    // Discard an idle cached recording when
    // the same user opens a different one.
    for (const [oldKey, old] of entries) {
        if (old.ownerId !== recording.ownerId) {
            continue;
        }

        if (old.completed && !old.consumers) {
            releaseEntry(oldKey, old);

            continue;
        }

        throw new AppError('HISTORY_BUSY');
    }

    if (entries.size >= MAX_ENTRIES) {
        for (const [oldKey, old] of entries) {
            if (old.completed && !old.consumers) {
                releaseEntry(oldKey, old);

                break;
            }
        }
    }

    if (entries.size >= MAX_ENTRIES) {
        throw new AppError(
            'HISTORY_BUSY',
        );
    }

    const controller = new AbortController();

    const entry: PlaybackEntry = {
        ownerId: recording.ownerId,

        loginId,

        recordingId: recording._id,

        credentialVersion,

        controller,

        consumers: 0,

        completed: false,

        promise: reconstruct(
            recording,
            apiKey,
            controller.signal,
        ),
    };

    entries.set(key, entry);

    entry.promise = entry.promise
        .then(audio => {
            if (
                entries.get(key) !== entry ||
                controller.signal.aborted
            ) {
                throw new AppError(
                    'SESSION_CLOSED',
                );
            }

            entry.completed = true;

            entry.timer = setTimeout(
                () => releaseEntry(key, entry),
                CACHE_TTL_MS,
            );

            entry.timer.unref();

            return audio;
        })
        .catch(error => {
            releaseEntry(key, entry);

            throw error;
        });

    return entry;
}

export async function getSavedRecordingAudio(
    ownerId: string,

    loginId: string,

    recordingId: string,

    signal: AbortSignal,
): Promise<Buffer> {
    // Ownership is verified before any
    // cache access or provider requests.
    const recording = await findRecording(
        ownerId,
        recordingId,
    );

    const settings =
        await findSettings(ownerId);

    signal.throwIfAborted();

    const apiKey = decryptProviderKey(
        settings,
        'elevenLabsApiKey',
    );

    const key = JSON.stringify([
        ownerId,

        loginId,

        recordingId,

        settings.credentialVersion,
    ]);

    const entry =
        entries.get(key) ??
        createEntry(
            key,
            recording,
            loginId,
            settings.credentialVersion,
            apiKey,
        );

    if (entry.consumers >= MAX_CONSUMERS) {
        throw new AppError(
            'HISTORY_BUSY',
        );
    }

    entry.consumers++;

    let onAbort:
        (() => void) | undefined;

    try {
        const disconnected =
            new Promise<never>((_, reject) => {
                onAbort = () => {
                    reject(
                        new AppError(
                            'SESSION_CLOSED',
                        ),
                    );
                };

                signal.addEventListener(
                    'abort',

                    onAbort,

                    { once: true },
                );

                if (signal.aborted) {
                    onAbort();
                }
            });

        const audio = await Promise.race([
            entry.promise,
            disconnected,
        ]);

        signal.throwIfAborted();

        // Prevent a removed recording or changed
        // key from being served after a long rebuild.
        const [current] = await Promise.all([
            findSettings(ownerId),

            findRecording(
                ownerId,
                recordingId,
            ),
        ]);

        if (
            current.credentialVersion !==
            entry.credentialVersion
        ) {
            releaseEntry(key, entry);

            throw new AppError(
                'PROVIDER_CREDENTIALS_CHANGED',
            );
        }

        if (
            entry.controller.signal.aborted ||
            entries.get(key) !== entry
        ) {
            throw new AppError(
                'SESSION_CLOSED',
            );
        }

        signal.throwIfAborted();

        return audio;
    } finally {
        if (onAbort) {
            signal.removeEventListener(
                'abort',
                onAbort,
            );
        }

        entry.consumers--;

        if (
            entry.consumers === 0 &&
            !entry.completed
        ) {
            releaseEntry(key, entry);
        }
    }
}