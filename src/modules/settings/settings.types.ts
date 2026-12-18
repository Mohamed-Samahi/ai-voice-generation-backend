import type {
    EncryptedValue,
} from '../../shared/security/encryption.ts';

import type {
    DeliveryStyle,
    NarrationTag,
    PersonalTag,
} from '../scripts/narration.ts';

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

    dictionaryVersionId?: string | null;

    dictionaryCreationPending?: boolean;

    dictionaryCreationAttempt?: {
        id: string;

        startedAt: Date;
    } | null;

    voiceSettings: VoiceSettings;

    selectedVoiceName?: string | null;

    deliveryStyle?: DeliveryStyle;

    personalTags?: PersonalTag[];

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

    dictionaryVersionId: string | null;

    settingsRevision: number;

    dictionaryCreationPending: boolean;

    voiceSettings: VoiceSettings;

    selectedVoiceName: string | null;

    deliveryStyle: DeliveryStyle;

    deliveryStyles: {
        id: DeliveryStyle;
        label: string;
    }[];

    builtInTags: NarrationTag[];

    personalTags: PersonalTag[];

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