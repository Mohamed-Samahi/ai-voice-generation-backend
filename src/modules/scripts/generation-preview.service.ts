import { listVoices, listDictionaries } from '../../shared/elevenlabs/elevenlabs.resources.ts';
import { decryptProviderKey } from '../settings/settings.service.ts';
import type { Settings } from '../settings/settings.types.ts';
import type { z } from 'zod';
import type { studioVoiceSchema } from '../sessions/session.schema.ts';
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

import { LONG_SENTENCE_WORDS } from './section-delivery.ts';

// Resolve overrides against this owner's provider, without updating saved settings.
export async function recordingVoice(settings: Settings, input?: z.infer<typeof studioVoiceSchema>) {
    const id = input?.selectedVoiceId ?? settings.selectedVoiceId;
    if (!id) throw new AppError('VOICE_NOT_SELECTED');
    const dictionaryId = input ? input.dictionaryId : settings.dictionaryId;
    let name = settings.selectedVoiceName ?? null;
    if (id !== settings.selectedVoiceId || (dictionaryId && dictionaryId !== settings.dictionaryId)) {
        const key = decryptProviderKey(settings, 'elevenLabsApiKey');
        const [voices, dictionaries] = await Promise.all([
            id !== settings.selectedVoiceId ? listVoices(key) : null,
            dictionaryId && dictionaryId !== settings.dictionaryId ? listDictionaries(key) : null,
        ]);
        if (voices) {
            const voice = voices.find(item => item.id === id);
            if (!voice) throw new AppError('VOICE_NOT_SELECTED');
            name = voice.name;
        }
        if (dictionaries && !dictionaries.some(item => item.id === dictionaryId)) {
            throw new AppError('VALIDATION');
        }
    }
    return {
        voice: { id, name, settings: { ...settings.voiceSettings, ...input?.voiceSettings } },
        dictionaryId,
        customDictionary: dictionaryId !== settings.dictionaryId,
    };
}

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
            'مراجعة النص قبل الإعداد',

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
            'سيُعدّ Gemini النص أولًا. لن يبدأ ElevenLabs بتوليد الصوت حتى تراجع النص وتؤكّد التوليد.',

        actions: {
            confirm: 'إعداد النص',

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

            const tagCapacity = sections
                ? indexed.reduce(
                    (total, sentence) =>
                        total +
                        (sentence.words.length >= LONG_SENTENCE_WORDS ? 2 : 1),
                    0,
                )
                : wordCount;

            const narration = resolveNarration(
                settings,
                selection,
                tagCapacity,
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

                ...await recordingVoice(settings, 'voice' in selection ? selection.voice : undefined),

                counts: {
                    words:
                        wordCount,

                    characters:
                        Array.from(text).length,

                    sentences:
                        indexed.length,
                },
            };

            signal.throwIfAborted();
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
