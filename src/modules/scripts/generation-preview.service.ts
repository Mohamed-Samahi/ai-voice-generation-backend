import { joinSections, prepareSections } from './narration-sections.ts';

import { randomUUID } from 'node:crypto';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    withAccountLock,
} from '../../shared/concurrency/account-lock.ts';

import {
    getSessionOwnerId,
    runExclusive,
} from '../sessions/session.store.ts';

import type {
    Session,
} from '../sessions/session.types.ts';

import {
    generationPreviewSchema,
} from '../sessions/session.schema.ts';

import {
    getGenerationSettings,
} from '../settings/generation-settings.ts';

import {
    DELIVERY_STYLES,
    resolveNarration,
} from './narration.ts';

import {
    indexScript,
} from './script.text.ts';

import type {
    GenerationSnapshot,
} from './generation.types.ts';

function assertEditable(
    session: Session,
): void {
    if (
        session.confirmedGeneration ||
        session.generatedScript !== null ||
        session.status !== 'idle'
    ) {
        throw new AppError(
            'GENERATION_LOCKED',
        );
    }
}

function toResponse(
    snapshot: GenerationSnapshot,
) {
    const narration = snapshot.narration;

    const requiredIds = new Set(
        narration.requiredTagIds,
    );

    return {
        confirmationId:
            snapshot.confirmationId,

        title:
            'تأكيد توليد التسجيل الصوتي',

        ...(snapshot.sections && { sections: snapshot.sections }),
        counts:
            snapshot.counts,

        voice:
            snapshot.voice,

        deliveryStyle: {
            id: narration.deliveryStyle,

            label:
                DELIVERY_STYLES[
                    narration.deliveryStyle
                ].label,
        },

        requiredTags:
            narration.catalog.filter(
                tag => requiredIds.has(tag.id),
            ),

        dictionary: {
            enabled:
                Boolean(snapshot.dictionaryId),

            id:
                snapshot.dictionaryId,
        },

        usageNotice:
            'سيتم احتساب الاستخدام على حساباتك الشخصية لدى Gemini وElevenLabs.',

        actions: {
            confirm: 'بدء التوليد',

            cancel: 'إلغاء',
        },
    };
}

export function previewGeneration(
    token: string,
    input: unknown,
) {
    return runExclusive(
        token,

        async (session, signal) => {
            assertEditable(session);

            // A new preview attempt invalidates
            // the previous confirmation immediately.
            delete session.pendingGeneration;

            const selection =
                generationPreviewSchema.parse(
                    input,
                );

            // Never silently downgrade a structured draft to unprotected text.
            if (session.sections && !('hadeeth' in selection) && selection.text !== undefined) {
                throw new AppError('VALIDATION');
            }
            const sections = 'hadeeth' in selection
                ? prepareSections(selection)
                : session.sections;
            const text = sections ? joinSections(sections) : selection.text ?? session.originalText;

            const indexed = indexScript(
                text,
            );

            const wordCount = indexed.reduce(
                (total, sentence) =>
                    total + sentence.words.length,

                0,
            );

            const settings =
                await getGenerationSettings(
                    token,
                );

            signal.throwIfAborted();

            if (!settings.selectedVoiceId) {
                throw new AppError(
                    'VOICE_NOT_SELECTED',
                );
            }

            const narration = resolveNarration(
                settings,

                selection,

                wordCount,
            );

            const snapshot: GenerationSnapshot = {
                confirmationId:
                    randomUUID(),

                settingsRevision:
                    settings.revision,

                credentialVersion:
                    settings.credentialVersion,

                sections,
                originalText: text,

                narration,

                voice: {
                    id:
                        settings.selectedVoiceId,

                    name:
                        settings.selectedVoiceName ??
                        null,

                    settings: {
                        ...settings.voiceSettings,
                    },
                },

                dictionaryId:
                    settings.dictionaryId,

                counts: {
                    words:
                        wordCount,

                    characters:
                        Array.from(text).length,

                    sentences:
                        indexed.length,
                },
            };

            session.sections = sections;
            session.originalText = text;

            session.pendingGeneration =
                snapshot;

            return toResponse(snapshot);
        },
    );
}

export function dismissPreview(
    token: string,
    confirmationId: string,
) {
    return runExclusive(
        token,

        async session => {
            assertEditable(session);

            if (
                session.pendingGeneration
                    ?.confirmationId !==
                confirmationId
            ) {
                throw new AppError(
                    'PREVIEW_STALE',
                );
            }

            delete session.pendingGeneration;
        },
    );
}

/**
 * Must run inside the existing workflow lock.
 *
 * The account lock prevents settings mutations
 * between revision validation and confirmation.
 */
export async function confirmGeneration(
    token: string,
    session: Session,
    confirmationId: string,
    signal: AbortSignal,
): Promise<GenerationSnapshot> {
    const confirmed =
        session.confirmedGeneration;

    if (confirmed) {
        if (
            confirmed.confirmationId !==
            confirmationId
        ) {
            throw new AppError(
                'PREVIEW_STALE',
            );
        }

        return confirmed;
    }

    const pending =
        session.pendingGeneration;

    if (
        !pending ||
        pending.confirmationId !==
        confirmationId ||
        pending.originalText !==
        session.originalText
    ) {
        throw new AppError(
            'PREVIEW_STALE',
        );
    }

    return withAccountLock(
        getSessionOwnerId(token),

        async () => {
            const settings =
                await getGenerationSettings(
                    token,

                    pending.settingsRevision,
                );

            signal.throwIfAborted();

            if (
                settings.credentialVersion !==
                pending.credentialVersion
            ) {
                throw new AppError(
                    'PREVIEW_STALE',
                );
            }

            session.credentialVersion =
                pending.credentialVersion;

            session.confirmedGeneration =
                pending;

            delete session.pendingGeneration;

            return pending;
        },
    );
}
