import { z } from 'zod';

import {
    AppError,
} from '../errors/app-error.ts';

import {
    elevenLabsRequest,
} from './elevenlabs.client.ts';

const voiceSchema = z.object({
    voice_id: z.string().min(1),

    name: z.string(),

    category: z.string().nullish(),

    preview_url: z.string().nullish(),
});

const voicesResponseSchema = z.object({
    voices: z.array(voiceSchema),

    has_more: z.boolean(),

    next_page_token: z.string().nullish(),
});

const dictionarySchema = z.object({
    id: z.string().min(1),

    name: z.string(),

    description:
        z.string().nullish(),

    latest_version_id:
        z.string().min(1),

    latest_version_rules_num:
        z.number().int().nonnegative().optional(),
});

const dictionariesResponseSchema = z.object({
    pronunciation_dictionaries:
        z.array(dictionarySchema),

    has_more: z.boolean(),

    next_cursor: z.string().nullish(),
});

export interface Voice {
    id: string;
    name: string;
    category: string | null;
    previewUrl: string | null;
}

export interface PronunciationDictionary {
    id: string;

    name: string;

    versionId: string;

    totalRules?: number;

    description?: string | null;
}

/**
 * Retrieve all account voices through the paginated
 * ElevenLabs V2 voices endpoint.
 */
export async function listVoices(
    apiKey: string,
    signal?: AbortSignal,
): Promise<Voice[]> {
    const voices = new Map<string, Voice>();

    const visited = new Set<string>();

    let cursor: string | undefined;

    do {
        const query = new URLSearchParams({
            page_size: '100',
        });

        if (cursor) {
            query.set('next_page_token', cursor);
        }

        const page = await elevenLabsRequest(
            `/v2/voices?${query.toString()}`,

            { apiKey, signal },

            async response =>
                voicesResponseSchema.parse(
                    await response.json(),
                ),
        );

        for (const voice of page.voices) {
            voices.set(voice.voice_id, {
                id: voice.voice_id,

                name: voice.name,

                category: voice.category ?? null,

                previewUrl: voice.preview_url ?? null,
            });
        }

        if (!page.has_more) {
            break;
        }

        const next = page.next_page_token;

        if (!next || visited.has(next)) {
            throw new AppError('VOICE_SERVICE_ERROR');
        }

        visited.add(next);

        cursor = next;
    } while (cursor);

    return [...voices.values()];
}

/**
 * Retrieve available non-archived dictionaries.
 */
export async function listDictionaries(
    apiKey: string,
    signal?: AbortSignal,
): Promise<PronunciationDictionary[]> {
    const dictionaries =
        new Map<string, PronunciationDictionary>();

    const visited = new Set<string>();

    let cursor: string | undefined;

    do {
        const query = new URLSearchParams({
            page_size: '100',
            include_archived: 'false',
        });

        if (cursor) {
            query.set('cursor', cursor);
        }

        const page = await elevenLabsRequest(
            `/v1/pronunciation-dictionaries?${query}`,

            { apiKey, signal },

            async response =>
                dictionariesResponseSchema.parse(
                    await response.json(),
                ),
        );

        for (const dictionary of
            page.pronunciation_dictionaries) {
            dictionaries.set(dictionary.id, {
                id: dictionary.id,

                name: dictionary.name,

                versionId:
                    dictionary.latest_version_id,

                ...(dictionary.description !== undefined && {
                    description:
                        dictionary.description,
                }),
            });
        }

        if (!page.has_more) {
            break;
        }

        const next = page.next_cursor;

        if (!next || visited.has(next)) {
            throw new AppError('DICTIONARY_UNAVAILABLE');
        }

        visited.add(next);

        cursor = next;
    } while (cursor);

    return [...dictionaries.values()];
}

/**
 * Resolve the latest dictionary version before
 * starting a new generation workflow.
 */
export async function getDictionary(
    apiKey: string,
    dictionaryId: string,
    signal?: AbortSignal,
): Promise<PronunciationDictionary> {
    const dictionary = await elevenLabsRequest(
        `/v1/pronunciation-dictionaries/${encodeURIComponent(dictionaryId)
        }`,

        { apiKey, signal },

        async response =>
            dictionarySchema.parse(
                await response.json(),
            ),
    );

    if (dictionary.id !== dictionaryId) {
        throw new AppError('DICTIONARY_UNAVAILABLE');
    }

    return {
        id: dictionary.id,

        name: dictionary.name,

        versionId:
            dictionary.latest_version_id,

        totalRules:
            dictionary.latest_version_rules_num,
    };
}

const ruleOptions = {
    case_sensitive:
        z.boolean().optional(),

    word_boundaries:
        z.boolean().optional(),
};

const dictionaryRuleSchema =
    z.discriminatedUnion('type', [
        z.object({
            type: z.literal('alias'),

            string_to_replace:
                z.string().min(1),

            alias:
                z.string().min(1),

            ...ruleOptions,
        }),

        z.object({
            type: z.literal('phoneme'),

            string_to_replace:
                z.string().min(1),

            alphabet:
                z.string().min(1),

            phoneme:
                z.string().min(1),

            ...ruleOptions,
        }),
    ]);

const dictionaryDetailsSchema =
    dictionarySchema.extend({
        latest_version_rules_num:
            z.number().int().nonnegative(),

        permission_on_resource:
            z.enum([
                'admin',
                'editor',
                'commenter',
                'viewer',
            ]).nullish(),

        rules:
            z.array(dictionaryRuleSchema),
    });

export type DictionaryPermission =
    | 'admin'
    | 'editor'
    | 'commenter'
    | 'viewer'
    | null;

interface DictionaryRuleOptions {
    caseSensitive?: boolean;

    wordBoundaries?: boolean;
}

export type DictionaryRule =
    DictionaryRuleOptions & (
        | {
            type: 'alias';

            text: string;

            alias: string;
        }
        | {
            type: 'phoneme';

            text: string;

            alphabet: string;

            phoneme: string;
        }
    );

export interface DictionaryDetails
    extends PronunciationDictionary {
    permission: DictionaryPermission;

    rules: DictionaryRule[];
}

export async function getDictionaryWithRules(
    apiKey: string,

    dictionaryId: string,

    signal?: AbortSignal,
): Promise<DictionaryDetails> {
    const path =
        '/v1/pronunciation-dictionaries/' +
        encodeURIComponent(dictionaryId);

    const dictionary =
        await elevenLabsRequest(
            path,

            {
                apiKey,
                signal,
            },

            async response =>
                dictionaryDetailsSchema.parse(
                    await response.json(),
                ),
        );

    if (
        dictionary.id !== dictionaryId ||
        dictionary.latest_version_rules_num !==
        dictionary.rules.length
    ) {
        throw new AppError(
            'DICTIONARY_UNAVAILABLE',
        );
    }

    const rules: DictionaryRule[] =
        dictionary.rules.map(rule => {
            const options = {
                ...(rule.case_sensitive !==
                    undefined && {
                    caseSensitive:
                        rule.case_sensitive,
                }),

                ...(rule.word_boundaries !==
                    undefined && {
                    wordBoundaries:
                        rule.word_boundaries,
                }),
            };

            if (rule.type === 'alias') {
                return {
                    type: 'alias',

                    text:
                        rule.string_to_replace,

                    alias:
                        rule.alias,

                    ...options,
                };
            }

            return {
                type: 'phoneme',

                text:
                    rule.string_to_replace,

                alphabet:
                    rule.alphabet,

                phoneme:
                    rule.phoneme,

                ...options,
            };
        });

    return {
        id:
            dictionary.id,

        name:
            dictionary.name,

        description:
            dictionary.description ?? null,

        versionId:
            dictionary.latest_version_id,

        permission:
            dictionary.permission_on_resource ??
            null,

        rules,
    };
}