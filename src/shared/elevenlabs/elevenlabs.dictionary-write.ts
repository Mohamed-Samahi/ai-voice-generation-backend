import { z } from 'zod';

import {
    AppError,
} from '../errors/app-error.ts';

import {
    elevenLabsRequest,
} from './elevenlabs.client.ts';

export interface ProviderAliasRule {
    text: string;

    alias: string;

    caseSensitive?: boolean;

    wordBoundaries?: boolean;
}

const mutationResponseSchema = z.object({
    id: z.string().min(1),

    version_id:
        z.string().min(1),

    version_rules_num:
        z.number().int().nonnegative(),
});

const creationResponseSchema =
    mutationResponseSchema.extend({
        name:
            z.string().min(1),

        permission_on_resource:
            z.enum([
                'admin',
                'editor',
                'commenter',
                'viewer',
            ]).nullable(),
    });

function toProviderRule(
    rule: ProviderAliasRule,
) {
    return {
        type: 'alias',

        string_to_replace:
            rule.text,

        alias:
            rule.alias,

        ...(rule.caseSensitive !==
            undefined && {
            case_sensitive:
                rule.caseSensitive,
        }),

        ...(rule.wordBoundaries !==
            undefined && {
            word_boundaries:
                rule.wordBoundaries,
        }),
    };
}

export function dictionaryCreationDescription(
    attemptId: string,
): string {
    return (
        'Arabic pronunciation corrections ' +
        `[creation:${attemptId}]`
    );
}

export async function createPronunciationDictionary(
    apiKey: string,

    rules: readonly ProviderAliasRule[],

    attemptId: string,

    signal?: AbortSignal,
) {
    const result = await elevenLabsRequest(
        '/v1/pronunciation-dictionaries/add-from-rules',

        {
            apiKey,

            signal,

            dictionaryWrite: true,

            body: {
                name:
                    'Arabic Narration',

                description:
                    dictionaryCreationDescription(
                        attemptId,
                    ),

                rules:
                    rules.map(toProviderRule),
            },
        },

        async response =>
            creationResponseSchema.parse(
                await response.json(),
            ),
    );

    if (
        result.version_rules_num !==
        rules.length
    ) {
        throw new AppError(
            'DICTIONARY_WRITE_UNKNOWN',
        );
    }

    return {
        id: result.id,

        name: result.name,

        versionId: result.version_id,

        totalRules:
            result.version_rules_num,

        permission:
            result.permission_on_resource,
    };
}

export async function upsertPronunciationRules(
    apiKey: string,

    dictionaryId: string,

    rules: readonly ProviderAliasRule[],

    signal?: AbortSignal,
) {
    if (!rules.length) {
        throw new AppError(
            'DICTIONARY_RULE_INVALID',
        );
    }

    const path =
        '/v1/pronunciation-dictionaries/' +
        encodeURIComponent(dictionaryId) +
        '/add-rules';

    const result = await elevenLabsRequest(
        path,

        {
            apiKey,

            signal,

            dictionaryWrite: true,

            body: {
                rules:
                    rules.map(toProviderRule),
            },
        },

        async response =>
            mutationResponseSchema.parse(
                await response.json(),
            ),
    );

    if (result.id !== dictionaryId) {
        throw new AppError(
            'DICTIONARY_WRITE_UNKNOWN',
        );
    }

    return {
        id: result.id,

        versionId: result.version_id,

        totalRules:
            result.version_rules_num,
    };
}