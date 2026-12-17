import type { UpdateFilter } from 'mongodb';

import { db } from '../../database/mongodb.ts';

import type {
    Settings,
    StoredApiKey,
} from './settings.types.ts';

import type {
    UpdateSettingsInput,
} from './settings.schema.ts';

const collection = db.collection<Settings>('settings');

const SETTINGS_ID = 'default' as const;

type SettingsUpdate = Omit<
    UpdateSettingsInput,
    'elevenLabsApiKey'
> & {
    elevenLabsApiKey?: StoredApiKey | null;
};

export const initializeSettings = async (): Promise<void> => {
    const now = new Date();

    const defaults: Settings = {
        _id: SETTINGS_ID,

        scriptTaggingPrompt: '',
        pronunciationFixerPrompt: '',

        selectedVoiceId: null,

        voiceSettings: {
            stability: 0.5,
            similarity_boost: 0.8,
        },

        elevenLabsApiKey: null,

        createdAt: now,
        updatedAt: now,
    };

    await collection.updateOne(
        { _id: SETTINGS_ID },
        {
            $setOnInsert: defaults,
        },
        { upsert: true },
    );
};

export const findSettings = async (): Promise<Settings> => {
    const settings = await collection.findOne(
        { _id: SETTINGS_ID },
        {
            projection: {
                llmApiKey: 0,
            },
        },
    );

    if (!settings) {
        throw new Error('Application settings are missing');
    }

    return settings;
};

export const updateSettings = async (
    input: SettingsUpdate,
): Promise<Settings> => {
    const { voiceSettings, ...fields } = input;

    const update: UpdateFilter<Settings> = {
        $set: {
            ...fields,

            ...(voiceSettings?.stability !== undefined && {
                'voiceSettings.stability':
                    voiceSettings.stability,
            }),

            ...(voiceSettings?.similarity_boost !== undefined && {
                'voiceSettings.similarity_boost':
                    voiceSettings.similarity_boost,
            }),

            updatedAt: new Date(),
        },
    };

    const settings = await collection.findOneAndUpdate(
        { _id: SETTINGS_ID },
        update,
        {
            returnDocument: 'after',

            projection: {
                llmApiKey: 0,
            },
        },
    );

    if (!settings) {
        throw new Error('Application settings are missing');
    }

    return settings;
};