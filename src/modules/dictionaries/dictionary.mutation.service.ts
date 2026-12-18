import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    withAccountLock,
} from '../../shared/concurrency/account-lock.ts';

import {
    getDictionaryWithRules,
    listDictionaries,
} from '../../shared/elevenlabs/elevenlabs.resources.ts';

import {
    createPronunciationDictionary,
    upsertPronunciationRules,
} from '../../shared/elevenlabs/elevenlabs.dictionary-write.ts';

import {
    findUserById,
} from '../users/user.repository.ts';

import {
    findSettings,
    saveSettings,
} from '../settings/settings.repository.ts';

import {
    decryptProviderKey,
} from '../settings/settings.service.ts';

import type {
    Settings,
} from '../settings/settings.types.ts';

import {
    planDictionaryMutations,
} from './dictionary.plan.ts';

import type {
    PronunciationCorrection,
    AliasMutation,
} from './dictionary.plan.ts';

export interface ConfirmedDictionaryUpdate {
    credentialVersion: string;

    dictionaryId: string | null;

    versionId: string | null;

    allowCreation: boolean;

    corrections:
    readonly PronunciationCorrection[];
}

async function getActiveSettings(
    userId: string,
): Promise<Settings> {
    const [user, settings] =
        await Promise.all([
            findUserById(userId),

            findSettings(userId),
        ]);

    if (!user) {
        throw new AppError(
            'AUTH_EXPIRED',
        );
    }

    if (user.deleting) {
        throw new AppError(
            'ACCOUNT_DELETING',
        );
    }

    return settings;
}

function canWrite(
    permission: string | null,
): boolean {
    return (
        permission === 'admin' ||
        permission === 'editor'
    );
}

/**
 * Must be invoked inside the account lock.
 *
 * Reserve creation before sending the request.
 * An interrupted operation therefore cannot
 * silently create a second dictionary.
 */
async function createAndSelectDictionary(
    settings: Settings,

    rules: readonly AliasMutation[],

    signal?: AbortSignal,
) {
    if (settings.dictionaryId) {
        throw new AppError(
            'DICTIONARY_ALREADY_SELECTED',
        );
    }

    const apiKey = decryptProviderKey(
        settings,

        'elevenLabsApiKey',
    );

    const available = await listDictionaries(
        apiKey,

        signal,
    );

    if (available.length > 0) {
        throw new AppError(
            'DICTIONARY_SELECTION_REQUIRED',
        );
    }

    if (settings.dictionaryCreationPending) {
        throw new AppError(
            'DICTIONARY_CREATION_PENDING',
        );
    }

    signal?.throwIfAborted();

    const reserved = await saveSettings({
        ...settings,

        dictionaryCreationPending: true,
    });

    let created;

    try {
        created =
            await createPronunciationDictionary(
                apiKey,

                rules,

                signal,
            );
    } catch (error) {
        /**
         * Clear the reservation only for a
         * definite provider rejection.
         *
         * An uncertain outcome remains protected.
         */
        const definiteRejection =
            error instanceof AppError &&
            [
                'DICTIONARY_WRITE_REJECTED',
                'DICTIONARY_WRITE_PERMISSION',
                'PROVIDER_AUTH',
                'QUOTA',
                'PROVIDER_REQUEST',
            ].includes(error.code);

        if (definiteRejection) {
            await saveSettings({
                ...reserved,

                dictionaryCreationPending:
                    false,
            });

            if (
                rules.length === 0 &&
                error instanceof AppError &&
                error.code ===
                'DICTIONARY_WRITE_REJECTED'
            ) {
                throw new AppError(
                    'DICTIONARY_FIRST_RULE_REQUIRED',
                );
            }
        }

        throw error;
    }

    if (!canWrite(created.permission)) {
        throw new AppError(
            'DICTIONARY_WRITE_PERMISSION',
        );
    }

    try {
        const saved = await saveSettings({
            ...reserved,

            dictionaryId:
                created.id,

            dictionaryVersionId:
                created.versionId,

            dictionaryCreationPending:
                false,
        });

        return {
            id: created.id,

            name: created.name,

            versionId: created.versionId,

            totalRules: created.totalRules,

            permission: created.permission,

            settingsRevision:
                saved.revision,
        };
    } catch (cause) {
        throw new AppError(
            'DICTIONARY_WRITE_UNKNOWN',

            { cause },
        );
    }
}

/**
 * Explicit user-confirmed creation during
 * onboarding or settings configuration.
 */
export function createUserDictionary(
    userId: string,

    expectedRevision: number,
) {
    return withAccountLock(
        userId,

        async () => {
            const settings =
                await getActiveSettings(
                    userId,
                );

            if (settings.dictionaryId) {
                throw new AppError(
                    'DICTIONARY_ALREADY_SELECTED',
                );
            }

            if (
                settings.revision !==
                expectedRevision
            ) {
                throw new AppError(
                    'SETTINGS_CONFLICT',
                );
            }

            return createAndSelectDictionary(
                settings,

                [],
            );
        },
    );
}

/**
 * Internal correction operation.
 *
 * Phase 12/13 will supply the confirmed
 * server-side correction snapshot.
 *
 * Never expose this input directly through
 * an HTTP request body.
 */
export function applyConfirmedDictionaryUpdate(
    userId: string,

    input: ConfirmedDictionaryUpdate,

    signal?: AbortSignal,
) {
    return withAccountLock(
        userId,

        async () => {
            const settings =
                await getActiveSettings(
                    userId,
                );

            if (
                settings.credentialVersion !==
                input.credentialVersion
            ) {
                throw new AppError(
                    'PROVIDER_CREDENTIALS_CHANGED',
                );
            }

            if (
                settings.dictionaryId !==
                input.dictionaryId
            ) {
                throw new AppError(
                    'DICTIONARY_VERSION_CONFLICT',
                );
            }

            if (!settings.dictionaryId) {
                if (input.versionId !== null) {
                    throw new AppError(
                        'DICTIONARY_VERSION_CONFLICT',
                    );
                }

                if (!input.allowCreation) {
                    throw new AppError(
                        'DICTIONARY_CREATION_CONFIRMATION',
                    );
                }

                const plan =
                    planDictionaryMutations(
                        [],

                        input.corrections,
                    );

                const created =
                    await createAndSelectDictionary(
                        settings,

                        plan.mutations,

                        signal,
                    );

                return {
                    dictionaryId:
                        created.id,

                    versionId:
                        created.versionId,

                    created: true,

                    inserted:
                        plan.inserted,

                    replaced: 0,

                    unchanged: 0,
                };
            }

            if (!input.versionId) {
                throw new AppError(
                    'DICTIONARY_VERSION_CONFLICT',
                );
            }

            const apiKey = decryptProviderKey(
                settings,

                'elevenLabsApiKey',
            );

            const dictionary =
                await getDictionaryWithRules(
                    apiKey,

                    settings.dictionaryId,

                    signal,
                );

            if (
                dictionary.versionId !==
                input.versionId
            ) {
                throw new AppError(
                    'DICTIONARY_VERSION_CONFLICT',
                );
            }

            const plan =
                planDictionaryMutations(
                    dictionary.rules,

                    input.corrections,
                );

            /**
             * Identical pronunciation rules
             * require no external mutation.
             */
            if (!plan.mutations.length) {
                return {
                    dictionaryId:
                        dictionary.id,

                    versionId:
                        dictionary.versionId,

                    created: false,

                    inserted: 0,

                    replaced: 0,

                    unchanged:
                        plan.unchanged,
                };
            }

            if (!canWrite(dictionary.permission)) {
                throw new AppError(
                    'DICTIONARY_WRITE_PERMISSION',
                );
            }

            signal?.throwIfAborted();

            const updated =
                await upsertPronunciationRules(
                    apiKey,

                    dictionary.id,

                    plan.mutations,

                    signal,
                );

            const expectedCount =
                dictionary.rules.length +
                plan.inserted;

            if (
                updated.totalRules !==
                expectedCount ||

                updated.versionId ===
                dictionary.versionId
            ) {
                throw new AppError(
                    'DICTIONARY_WRITE_UNKNOWN',
                );
            }

            try {
                await saveSettings({
                    ...settings,

                    dictionaryVersionId:
                        updated.versionId,
                });
            } catch (cause) {
                throw new AppError(
                    'DICTIONARY_WRITE_UNKNOWN',

                    { cause },
                );
            }

            return {
                dictionaryId:
                    dictionary.id,

                versionId:
                    updated.versionId,

                created: false,

                inserted:
                    plan.inserted,

                replaced:
                    plan.replaced,

                unchanged:
                    plan.unchanged,
            };
        },
    );
}