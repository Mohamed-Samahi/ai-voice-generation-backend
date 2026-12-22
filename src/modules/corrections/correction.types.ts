import type {
    ConfirmedDictionaryUpdate,
} from '../dictionaries/dictionary.mutation.service.ts';

import type {
    ReadingMode,
    PronunciationPair,
} from './pronunciation-context.ts';

export interface CorrectionTarget {
    wordId: string;

    sentenceId: string;

    sentenceNumber: number;

    wordIndex: number;

    text: string;

    start: number;

    end: number;

    previousAliases: string[];

    readingMode: ReadingMode;

    existingVariants?: PronunciationPair;
}

export interface CorrectionSentence {
    sentenceId: string;

    sentenceNumber: number;

    originalText: string;
}

export interface CorrectionSelection {
    targets: CorrectionTarget[];

    sentences: CorrectionSentence[];

    sentenceIds: string[];

    totalSentences: number;

    unchangedSentences: number;
}

export interface ProposedAlias {
    wordId: string;

    sentenceId: string;

    originalWord: string;

    alias: string;

    contextual?: PronunciationPair;
}

export interface CorrectionProposal {
    aliases: ProposedAlias[];

    dictionaryUpdate: ConfirmedDictionaryUpdate;

    contextualRules: PronunciationPair[];
}

export interface CorrectionSnapshot {
    confirmationId: string;

    audioRevision: number;

    settingsRevision: number;

    credentialVersion: string;

    dictionaryId: string | null;

    dictionaryVersionId: string | null;

    dictionaryAction:
    | 'create'
    | 'update'
        | 'session';

    selection: CorrectionSelection;

    allowCreation?: boolean;

    proposal?: CorrectionProposal;
}
