import {
    encrypt,
    decrypt,
} from '../../shared/security/encryption.ts';

import { AppError } from '../../shared/errors/app-error.ts';

import * as settingsRepository from './settings.repository.ts';

import type {
    Settings,
    SettingsResponse,
    StoredApiKey,
    ApiKeyField,
} from './settings.types.ts';

import type {
    UpdateSettingsInput,
} from './settings.schema.ts';

const prepareApiKey = (
    value: string | null,
    field: ApiKeyField,
): StoredApiKey | null => {
    if (value === null) {
        return null;
    }

    return {
        encrypted: encrypt(value, field),
        lastFour: value.slice(-4),
    };
};

const maskApiKey = (
    apiKey: StoredApiKey | null,
): string | null => {
    if (!apiKey) {
        return null;
    }

    return `********${apiKey.lastFour}`;
};

/**
 * Explicitly maps the database document to its public response.
 *
 * Encrypted credentials, initialization vectors and authentication
 * tags must never be exposed through the HTTP API.
 */
const toSettingsResponse = (
    settings: Settings,
): SettingsResponse => ({
    scriptTaggingPrompt: settings.scriptTaggingPrompt,
    pronunciationFixerPrompt: settings.pronunciationFixerPrompt,

    selectedVoiceId: settings.selectedVoiceId,
    voiceSettings: settings.voiceSettings,

    elevenLabsApiKey: maskApiKey(settings.elevenLabsApiKey),
    llmApiKey: maskApiKey(settings.llmApiKey),

    createdAt: settings.createdAt,
    updatedAt: settings.updatedAt,
});

export const getSettings = async (): Promise<SettingsResponse> => {
    const settings = await settingsRepository.findSettings();

    return toSettingsResponse(settings);
};

export const updateSettings = async (
    input: UpdateSettingsInput,
): Promise<SettingsResponse> => {
    const {
        elevenLabsApiKey,
        llmApiKey,
        ...settings
    } = input;

    const updatedSettings = await settingsRepository.updateSettings({
        ...settings,

        ...(elevenLabsApiKey !== undefined && {
            elevenLabsApiKey: prepareApiKey(
                elevenLabsApiKey,
                'elevenLabsApiKey',
            ),
        }),

        ...(llmApiKey !== undefined && {
            llmApiKey: prepareApiKey(
                llmApiKey,
                'llmApiKey',
            ),
        }),
    });

    return toSettingsResponse(updatedSettings);
};

/**
 * Internal use only.
 *
 * Provider integrations retrieve decrypted credentials when
 * executing authorized server-side API operations.
 *
 * Never expose this function through an HTTP endpoint.
 */
export const getProviderApiKey = async (
    field: ApiKeyField,
): Promise<string> => {
    const settings = await settingsRepository.findSettings();

    const apiKey = settings[field];

    if (!apiKey) {
        throw new AppError(
            409,
            `${field} has not been configured`,
        );
    }

    return decrypt(apiKey.encrypted, field);
};

export const getScriptConfig = async () => {
    const { scriptTaggingPrompt, llmApiKey } =
        await settingsRepository.findSettings();

    if (!scriptTaggingPrompt.trim()) {
        throw new AppError(
            409,
            'Configure the script tagging prompt first.',
        );
    }

    if (!llmApiKey) {
        throw new AppError(
            409,
            'Configure the OpenAI API key first.',
        );
    }

    return {
        scriptTaggingPrompt,
        apiKey: decrypt(llmApiKey.encrypted, 'llmApiKey'),
    };
};