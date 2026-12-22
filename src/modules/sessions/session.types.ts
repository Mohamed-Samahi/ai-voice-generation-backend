import type { NarrationSections } from '../scripts/narration-sections.ts';

import type {
    ErrorCode,
    Recovery,
} from '../../shared/errors/app-error.ts';

import type {
    SpeechConfig,
} from '../../shared/elevenlabs/elevenlabs.tts.ts';

import type {
    GenerationSnapshot,
} from '../scripts/generation.types.ts';

import type {
    CorrectionSnapshot,
} from '../corrections/correction.types.ts';

export type SessionStatus =
    | 'idle'
    | 'processing'
    | 'prepared'
    | 'generated'
    | 'reviewing'
    | 'failed'
    | 'approved';

export type WorkflowStep =
    | 'script_preparation'
    | 'audio_generation'
    | 'audio_merging'
    | 'pronunciation_correction'
    | 'dictionary_update'
    | 'audio_regeneration';

export type SentenceStatus =
    | 'pending'
    | 'processing'
    | 'completed'
    | 'failed';

export interface ScriptWord {
    id: string;
    text: string;
    index: number;
    start: number;
    end: number;
}

export interface PronunciationAttempt {
    wordId: string;
    originalWord: string;
    suggestedPronunciation: string;
    createdAt: Date;
}

export interface ScriptSentence {
    id: string;
    index: number;

    originalText: string;
    taggedText: string;

    words: ScriptWord[];

    /**
         * Internal metadata for immutable religious words.
         * Never persisted or exposed in the public script.
    */
    protectedWordIds?: string[];
    isMatn?: boolean;
    section?: 'title' | 'hadeeth' | 'text';

    status: SentenceStatus;

    requestId: string | null;
    generatedAt: Date | null;

    correctionAttempts: PronunciationAttempt[];
}

export interface WorkflowFailure {
    id: string;

    code: ErrorCode;

    recovery: Recovery;

    step: WorkflowStep;

    sentenceId: string | null;

    message: string;

    retryable: boolean;

    retryAt?: number;
}

export interface AppliedCorrection {
    confirmationId: string;

    sourceRevision: number;

    audioRevision: number;

    affectedSentenceIds: string[];
}

export interface HistorySaveState {
    recordingId: string;

    audioRevision: number;

    title: string;

    createdAt: Date;

    attempts: number;

    status:
    | 'pending'
    | 'saved'
    | 'failed';

    message: string;

    nextAttemptAt?: number;
}

export interface Session {
    id: string;

    sections?: NarrationSections;
    originalText: string;
    generatedScript: string | null;
    preparationNotice?: string;
    scriptRevision?: number;

    sentences: ScriptSentence[];

    dictionaryVersionId: string | null;

    speechConfig: SpeechConfig | null;

    status: SessionStatus;
    currentStep: WorkflowStep | null;

    failure: WorkflowFailure | null;
    progress: Progress;

    credentialVersion?: string;

    pendingGeneration?: GenerationSnapshot;

    confirmedGeneration?: GenerationSnapshot;

    audioRevision: number;

    correction?: CorrectionSnapshot;

    lastAppliedCorrection?: AppliedCorrection;

    history?: HistorySaveState;

    createdAt: Date;
    lastActivityAt: Date;
    expiresAt: Date;
}

export interface SessionResponse {
    sessionId: string;

    audioRevision: number;

    status: SessionStatus;
    currentStep: WorkflowStep | null;

    totalSentences: number;
    completedSentences: number;

    hasFinalAudio: boolean;

    failure: WorkflowFailure | null;
    progress: Progress;

    createdAt: Date;
    expiresAt: Date;
}

export interface CreateSessionResponse extends SessionResponse {
    sessionToken: string;
}

export interface Progress {
    stage:
    | 'idle'
    | 'running'
    | 'waiting'
    | 'completed'
    | 'failed';

    step: WorkflowStep | null;

    attempt: number;

    sentenceNumber: number | null;

    totalSentences: number;

    message: string;

    retryAt?: number;
}
