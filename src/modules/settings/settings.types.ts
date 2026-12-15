import type {
    EncryptedValue,
} from '../../shared/security/encryption.ts';

export interface VoiceSettings {
    stability: number;
    similarity_boost: number;
}

export interface StoredApiKey {
    encrypted: EncryptedValue;
    lastFour: string;
}

export interface Settings {
    _id: 'default';

    scriptTaggingPrompt: string;
    pronunciationFixerPrompt: string;

    selectedVoiceId: string | null;
    voiceSettings: VoiceSettings;

    elevenLabsApiKey: StoredApiKey | null;
    llmApiKey: StoredApiKey | null;

    createdAt: Date;
    updatedAt: Date;
}

export type ApiKeyField =
    | 'elevenLabsApiKey'
    | 'llmApiKey';

export interface SettingsResponse {
    scriptTaggingPrompt: string;
    pronunciationFixerPrompt: string;

    selectedVoiceId: string | null;
    voiceSettings: VoiceSettings;

    elevenLabsApiKey: string | null;
    llmApiKey: string | null;

    createdAt: Date;
    updatedAt: Date;
}