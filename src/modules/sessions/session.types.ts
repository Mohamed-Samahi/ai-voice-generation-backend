export type SessionStatus =
    | 'idle'
    | 'processing'
    | 'prepared'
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

    status: SentenceStatus;

    requestId: string | null;
    generatedAt: Date | null;

    correctionAttempts: PronunciationAttempt[];
}

export interface WorkflowFailure {
    step: WorkflowStep;
    sentenceId: string | null;
    message: string;
    retryable: boolean;
}

export interface Session {
    id: string;

    originalText: string;
    generatedScript: string | null;

    sentences: ScriptSentence[];

    dictionaryVersionId: string | null;

    status: SessionStatus;
    currentStep: WorkflowStep | null;

    failure: WorkflowFailure | null;

    createdAt: Date;
    lastActivityAt: Date;
    expiresAt: Date;
}

export interface SessionResponse {
    sessionId: string;

    status: SessionStatus;
    currentStep: WorkflowStep | null;

    totalSentences: number;
    completedSentences: number;

    hasFinalAudio: boolean;

    failure: WorkflowFailure | null;

    createdAt: Date;
    expiresAt: Date;
}

export interface CreateSessionResponse extends SessionResponse {
    sessionToken: string;
}