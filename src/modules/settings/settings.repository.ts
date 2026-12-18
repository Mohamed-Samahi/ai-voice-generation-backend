import {
    randomUUID,
} from 'node:crypto';

import {
    db,
} from '../../database/mongodb.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import type {
    Settings,
} from './settings.types.ts';

const collection =
    db.collection<Settings>('user_settings');

/**
 * Preserve the previous singleton configuration
 * as an isolated legacy backup.
 *
 * It is never used as a credential fallback.
 */
export async function initializeSettings():
    Promise<void> {
    const legacy = await db
        .listCollections({
            name: 'settings',
        })
        .hasNext();

    if (!legacy) {
        return;
    }

    const backupExists = await db
        .listCollections({
            name: 'settings_legacy_phase9',
        })
        .hasNext();

    if (backupExists) {
        throw new Error(
            'Legacy settings backup already exists',
        );
    }

    await db.collection('settings').rename(
        'settings_legacy_phase9',

        {
            dropTarget: false,
        },
    );
}

export function defaultSettings(
    userId: string,
): Settings {
    const now = new Date();

    return {
        _id: userId,

        geminiApiKey: null,

        elevenLabsApiKey: null,

        selectedVoiceId: null,

        selectedVoiceName: null,

        deliveryStyle: 'auto',

        personalTags: [],

        dictionaryId: null,

        dictionaryVersionId: null,

        dictionaryCreationPending: false,

        dictionaryCreationAttempt: null,

        voiceSettings: {
            stability: 0.5,

            similarity_boost: 0.8,
        },

        credentialVersion: randomUUID(),

        revision: 0,

        createdAt: now,

        updatedAt: now,
    };
}

export async function findSettings(
    userId: string,
): Promise<Settings> {
    const settings = await collection.findOne({
        _id: userId,
    });

    return settings ?? defaultSettings(userId);
}

/**
 * The revision is checked before replacing
 * the existing settings document.
 */
export async function saveSettings(
    settings: Settings,
): Promise<Settings> {
    const updated: Settings = {
        ...settings,

        revision: settings.revision + 1,

        updatedAt: new Date(),
    };

    if (settings.revision === 0) {
        await collection.insertOne(updated);

        return updated;
    }

    const result = await collection.replaceOne(
        {
            _id: settings._id,

            revision: settings.revision,
        },

        updated,
    );

    if (!result.matchedCount) {
        throw new AppError(
            'SETTINGS_CONFLICT',
        );
    }

    return updated;
}

export async function deleteSettings(
    userId: string,
): Promise<void> {
    await collection.deleteOne({
        _id: userId,
    });
}