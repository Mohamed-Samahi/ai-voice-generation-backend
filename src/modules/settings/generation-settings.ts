import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    getSession,
    getSessionOwnerId,
} from '../sessions/session.store.ts';

import {
    findSettings,
} from './settings.repository.ts';

import {
    findUserById,
} from '../users/user.repository.ts';

/**
 * Resolve current owner credentials without
 * retaining decrypted keys inside the workflow.
 *
 * Credential changes invalidate further paid
 * operations for an existing recording.
 */
export async function getGenerationSettings(
    token: string,
) {
    const session = getSession(token);

    const userId = getSessionOwnerId(
        token,
    );

    const [user, settings] =
        await Promise.all([
            findUserById(userId),

            findSettings(userId),
        ]);

    if (!user || user.deleting) {
        throw new AppError(
            'SESSION_CLOSED',
        );
    }

    // Ensure that deletion did not release
    // the session during database access.
    getSession(token);

    if (
        session.credentialVersion &&
        session.credentialVersion !==
        settings.credentialVersion
    ) {
        throw new AppError(
            'PROVIDER_CREDENTIALS_CHANGED',
        );
    }

    if (!settings.geminiApiKey) {
        throw new AppError(
            'GEMINI_KEY_REQUIRED',
        );
    }

    if (!settings.elevenLabsApiKey) {
        throw new AppError(
            'VOICE_KEY',
        );
    }

    if (
        !settings.selectedVoiceId &&
        !session.speechConfig
    ) {
        throw new AppError(
            'VOICE_NOT_SELECTED',
        );
    }

    session.credentialVersion ??=
        settings.credentialVersion;

    return settings;
}