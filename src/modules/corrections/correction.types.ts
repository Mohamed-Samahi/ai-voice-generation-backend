import type {
    ConfirmedDictionaryUpdate,
} from '../dictionaries/dictionary.mutation.service.ts';

export interface CorrectionTarget {
    wordId: string;

    sentenceId: string;

    sentenceNumber: number;

    wordIndex: number;

    text: string;

    start: number;

    end: number;

    previousAliases: string[];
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
}

export interface CorrectionProposal {
    aliases: ProposedAlias[];

    dictionaryUpdate:
    ConfirmedDictionaryUpdate;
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
    | 'update';

    selection: CorrectionSelection;

    allowCreation?: boolean;

    proposal?: CorrectionProposal;
}