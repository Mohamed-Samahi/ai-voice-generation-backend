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

export async function getGenerationSettings(
    token: string,
    expectedRevision?: number,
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

    // Ensure the session still exists after
    // asynchronous database operations.
    getSession(token);

    if (
        expectedRevision !== undefined &&
        settings.revision !== expectedRevision
    ) {
        throw new AppError(
            'PREVIEW_STALE',
        );
    }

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
        !session.confirmedGeneration &&
        !session.speechConfig
    ) {
        throw new AppError(
            'VOICE_NOT_SELECTED',
        );
    }

    return settings;
}