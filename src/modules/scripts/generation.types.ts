import type { NarrationSections } from './narration-sections.ts';

import type {
    EffectiveNarration,
} from './narration.ts';

import type {
    VoiceSettings,
} from '../settings/settings.types.ts';

export interface GenerationSnapshot {
    confirmationId: string;

    settingsRevision: number;

    credentialVersion: string;

    sections?: NarrationSections;
    originalText: string;

    narration: EffectiveNarration;

    voice: {
        id: string;

        name: string | null;

        settings: VoiceSettings;
    };

    dictionaryId: string | null;
    customDictionary?: boolean;

    counts: {
        words: number;

        characters: number;

        sentences: number;
    };
}
