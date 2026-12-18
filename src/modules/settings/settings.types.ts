import type {
    EncryptedValue,
} from '../../shared/security/encryption.ts';

export interface VoiceSettings {
    stability: number;

    similarity_boost: number;
}

export type ApiKeyField =
    | 'geminiApiKey'
    | 'elevenLabsApiKey';

export interface StoredApiKey {
    encrypted: EncryptedValue;

    lastFour: string;

    verifiedAt: Date;
}

export interface Settings {
    /**
     * The authenticated user's ID.
     *
     * MongoDB automatically enforces uniqueness.
     */
    _id: string;

    geminiApiKey: StoredApiKey | null;

    elevenLabsApiKey: StoredApiKey | null;

    selectedVoiceId: string | null;

    dictionaryId: string | null;

    voiceSettings: VoiceSettings;

    /**
     * Changes whenever provider credentials change.
     * Prevents mixing provider accounts within workflows.
     */
    credentialVersion: string;

    /**
     * Optimistic concurrency control.
     */
    revision: number;

    createdAt: Date;

    updatedAt: Date;
}

export interface SettingsResponse {
    geminiApiKey: string | null;

    elevenLabsApiKey: string | null;

    selectedVoiceId: string | null;

    dictionaryId: string | null;

    voiceSettings: VoiceSettings;

    onboarding: {
        geminiConfigured: boolean;

        elevenLabsConfigured: boolean;

        voiceSelected: boolean;

        dictionarySelected: boolean;

        readyForGeneration: boolean;
    };

    verification: {
        geminiModelReadAt: Date | null;

        elevenLabsVoicesReadAt: Date | null;
    };

    createdAt: Date;

    updatedAt: Date;
}