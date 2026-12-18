import {
    randomUUID,
} from 'node:crypto';

import {
    encrypt,
    decrypt,
} from '../../shared/security/encryption.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    withAccountLock,
} from '../../shared/concurrency/account-lock.ts';

import {
    getDictionary,
    listVoices,
} from '../../shared/elevenlabs/elevenlabs.resources.ts';

import {
    findUserById,
} from '../users/user.repository.ts';

import {
    verifyGeminiKey,
    verifyElevenLabsKey,
} from './provider-verification.ts';

import {
    findSettings,
    saveSettings,
} from './settings.repository.ts';

import type {
    ApiKeyField,
    Settings,
    SettingsResponse,
    StoredApiKey,
} from './settings.types.ts';

import type {
    UpdateSettingsInput,
} from './settings.schema.ts';

import {
    applyTagChange,
    BUILT_IN_TAGS,
    STYLE_OPTIONS,
} from '../scripts/narration.ts';

/**
 * Bind each encrypted credential to:
 *
 * 1. Its authenticated owner.
 * 2. Its specific provider.
 *
 * Copying encrypted data between accounts
 * or between providers invalidates decryption.
 */
function encryptionContext(
    userId: string,

    field: ApiKeyField,
): string {
    return JSON.stringify([
        'provider-key-v1',

        userId,

        field,
    ]);
}

function prepareKey(
    userId: string,

    field: ApiKeyField,

    value: string,
): StoredApiKey {
    return {
        encrypted: encrypt(
            value,

            encryptionContext(
                userId,
                field,
            ),
        ),

        lastFour: value.slice(-4),

        verifiedAt: new Date(),
    };
}

function maskKey(
    key: StoredApiKey | null,
): string | null {
    return key
        ? `********${key.lastFour}`
        : null;
}

export function decryptProviderKey(
    settings: Settings,

    field: ApiKeyField,
): string {
    const key = settings[field];

    if (!key) {
        throw new AppError(
            field === 'geminiApiKey'
                ? 'GEMINI_KEY_REQUIRED'
                : 'VOICE_KEY',
        );
    }

    return decrypt(
        key.encrypted,

        encryptionContext(
            settings._id,
            field,
        ),
    );
}

function toResponse(
    settings: Settings,
): SettingsResponse {
    const geminiConfigured =
        Boolean(settings.geminiApiKey);

    const elevenLabsConfigured =
        Boolean(settings.elevenLabsApiKey);

    const voiceSelected =
        Boolean(settings.selectedVoiceId);

    return {
        geminiApiKey:
            maskKey(settings.geminiApiKey),

        elevenLabsApiKey:
            maskKey(settings.elevenLabsApiKey),

        selectedVoiceId:
            settings.selectedVoiceId,

        dictionaryId:
            settings.dictionaryId,

        dictionaryVersionId:
            settings.dictionaryVersionId ?? null,

        settingsRevision:
            settings.revision,

        dictionaryCreationPending:
            settings.dictionaryCreationPending ??
            false,

        voiceSettings:
            settings.voiceSettings,

        onboarding: {
            geminiConfigured,

            elevenLabsConfigured,

            voiceSelected,

            dictionarySelected:
                Boolean(settings.dictionaryId),

            readyForGeneration:
                geminiConfigured &&
                elevenLabsConfigured &&
                voiceSelected,
        },

        verification: {
            geminiModelReadAt:
                settings.geminiApiKey?.verifiedAt ??
                null,

            elevenLabsVoicesReadAt:
                settings.elevenLabsApiKey?.verifiedAt ??
                null,
        },

        createdAt: settings.createdAt,

        updatedAt: settings.updatedAt,

        selectedVoiceName:
            settings.selectedVoiceName ?? null,

        deliveryStyle:
            settings.deliveryStyle ?? 'auto',

        deliveryStyles:
            STYLE_OPTIONS,

        builtInTags:
            BUILT_IN_TAGS,

        personalTags:
            settings.personalTags ?? [],
    };
}

export async function getSettings(
    userId: string,
): Promise<SettingsResponse> {
    const settings = await findSettings(
        userId,
    );

    return toResponse(settings);
}

export async function getProviderApiKey(
    userId: string,

    field: ApiKeyField,
): Promise<string> {
    const settings = await findSettings(
        userId,
    );

    return decryptProviderKey(
        settings,
        field,
    );
}

export async function updateSettings(
    userId: string,

    input: UpdateSettingsInput,
): Promise<SettingsResponse> {
    const current = await findSettings(
        userId,
    );

    const next: Settings = {
        ...current,

        voiceSettings: {
            ...current.voiceSettings,

            ...input.voiceSettings,
        },
    };

    if (input.deliveryStyle !== undefined) {
        next.deliveryStyle =
            input.deliveryStyle;
    }

    if (input.tagChange !== undefined) {
        next.personalTags = applyTagChange(
            current.personalTags ?? [],

            input.tagChange,
        );
    }

    /**
     * Validate every supplied key before
     * changing any database state.
     */
    if (input.geminiApiKey !== undefined) {
        const key = input.geminiApiKey;

        if (key !== null) {
            await verifyGeminiKey(key);
        }

        next.geminiApiKey = key === null
            ? null
            : prepareKey(
                userId,
                'geminiApiKey',
                key,
            );

        next.credentialVersion =
            randomUUID();
    }

    if (
        input.elevenLabsApiKey !== undefined
    ) {
        const key = input.elevenLabsApiKey;

        if (key !== null) {
            await verifyElevenLabsKey(key);
        }

        next.elevenLabsApiKey =
            key === null
                ? null
                : prepareKey(
                    userId,
                    'elevenLabsApiKey',
                    key,
                );

        next.credentialVersion =
            randomUUID();

        next.selectedVoiceId = null;

        next.selectedVoiceName = null;

        next.dictionaryId = null;

        next.dictionaryVersionId = null;

        next.dictionaryCreationPending = false;

        next.dictionaryCreationAttempt = null;
    }

    if (input.selectedVoiceId !== undefined) {
        const voiceId = input.selectedVoiceId;

        let voiceName: string | null = null;

        if (voiceId !== null) {
            const key = decryptProviderKey(
                next,
                'elevenLabsApiKey',
            );

            const voices = await listVoices(key);

            const selectedVoice = voices.find(
                voice => voice.id === voiceId,
            );

            if (!selectedVoice) {
                throw new AppError(
                    'VOICE_NOT_FOUND',
                );
            }

            voiceName = selectedVoice.name;
        }

        next.selectedVoiceId = voiceId;
        next.selectedVoiceName = voiceName;
    }

    if (input.dictionaryId !== undefined) {
        const dictionaryId =
            input.dictionaryId;

        let versionId: string | null = null;

        if (dictionaryId !== null) {
            const key = decryptProviderKey(
                next,

                'elevenLabsApiKey',
            );

            const dictionary =
                await getDictionary(
                    key,

                    dictionaryId,
                );

            versionId =
                dictionary.versionId;

            next.dictionaryCreationPending =
                false;

            next.dictionaryCreationAttempt = null;
        }

        next.dictionaryId =
            dictionaryId;

        next.dictionaryVersionId =
            versionId;
    }

    /**
     * Provider verification happens before acquiring
     * the short-lived database mutation lock.
     *
     * Recheck identity and revision inside the lock.
     */
    return withAccountLock(
        userId,

        async () => {
            const user = await findUserById(
                userId,
            );

            if (!user) {
                throw new AppError(
                    'AUTH_EXPIRED',
                );
            }

            if (user.deleting) {
                throw new AppError(
                    'ACCOUNT_DELETING',
                );
            }

            const latest =
                await findSettings(userId);

            if (
                latest.revision !==
                current.revision
            ) {
                throw new AppError(
                    'SETTINGS_CONFLICT',
                );
            }

            const saved = await saveSettings(
                next,
            );

            return toResponse(saved);
        },
    );
}