import {
    removeUserRecordings,
} from '../recordings/recording.repository.ts';

import {
    clearRecordingPlayback,
} from '../recordings/recording.playback.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    withAccountLock,
} from '../../shared/concurrency/account-lock.ts';

import {
    revokeAllLoginSessions,
} from '../auth/auth.repository.ts';

import {
    releaseUserSessions,
} from '../sessions/session.store.ts';

import {
    deleteSettings,
} from './settings.repository.ts';

import {
    markUserDeleting,
    deleteUser,
    findPendingDeletions,
} from '../users/user.repository.ts';

import {
    deletePronunciations,
} from '../corrections/pronunciation.repository.ts';

const RECENT_LOGIN_MS =
    5 * 60 * 1000;

/**
 * Each cleanup operation is idempotent.
 *
 * If the server restarts during deletion,
 * startup recovery can safely repeat it.
 */
async function cleanupAccount(
    userId: string,
): Promise<void> {
    releaseUserSessions(userId);

    clearRecordingPlayback(userId);

    await revokeAllLoginSessions(userId);

    await deletePronunciations(userId);

    await deleteSettings(userId);

    await removeUserRecordings(userId);

    await deleteUser(userId);
}

export async function deleteAccount(
    userId: string,

    loginCreatedAt: Date,
): Promise<void> {
    const age =
        Date.now() - loginCreatedAt.getTime();

    if (
        age < 0 ||
        age > RECENT_LOGIN_MS
    ) {
        throw new AppError(
            'REAUTH_REQUIRED',
        );
    }

    await withAccountLock(
        userId,

        async () => {
            await markUserDeleting(userId);

            await cleanupAccount(userId);
        },
    );
}

export async function resumeAccountDeletions():
    Promise<void> {
    const pending = findPendingDeletions();

    for await (const user of pending) {
        await withAccountLock(
            user._id,

            () => cleanupAccount(
                user._id,
            ),
        );
    }
}