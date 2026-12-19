import {
    randomUUID,
} from 'node:crypto';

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
    dictionaryCreationDescription,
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

import {
    dictionaryMatches,
    expectedDictionaryFingerprint,
} from './dictionary.reconciliation.ts';

const CREATION_RECOVERY_DELAY_MS = 60_000;

export interface ConfirmedDictionaryUpdate {
    credentialVersion: string;

    dictionaryId: string | null;

    versionId: string | null;

    allowCreation: boolean;

    corrections:
    readonly PronunciationCorrection[];
}

interface DictionaryUpdateResult {
    dictionaryId: string;

    versionId: string;

    created: boolean;

    inserted: number;

    replaced: number;

    unchanged: number;
}

interface UpdateCheckpoint {
    ownerId: string;

    dictionaryId: string;

    credentialVersion: string;

    expectedFingerprint: string;

    inserted: number;

    replaced: number;

    unchanged: number;
}

/**
 * Keep recovery information in memory for the
 * lifetime of the confirmed correction operation.
 *
 * The workflow must reuse the same confirmed
 * input object when retrying an operation.
 *
 * WeakMap allows discarded workflows to be
 * garbage-collected automatically.
 */
const pendingUpdates = new WeakMap<
    ConfirmedDictionaryUpdate,
    UpdateCheckpoint
>();

const completedUpdates = new WeakMap<
    ConfirmedDictionaryUpdate,
    {
        ownerId: string;

        credentialVersion: string;

        result: DictionaryUpdateResult;
    }
>();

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

async function synchronizeVersion(
    settings: Settings,

    versionId: string,
): Promise<void> {
    if (
        settings.dictionaryVersionId ===
        versionId
    ) {
        return;
    }

    try {
        await saveSettings({
            ...settings,

            dictionaryVersionId:
                versionId,
        });
    } catch (cause) {
        throw new AppError(
            'DICTIONARY_WRITE_UNKNOWN',

            { cause },
        );
    }
}

async function selectCreatedDictionary(
    settings: Settings,

    dictionary: {
        id: string;

        name: string;

        versionId: string;

        totalRules: number;

        permission: string | null;
    },

    recovered: boolean,
) {
    if (!canWrite(dictionary.permission)) {
        throw new AppError(
            'DICTIONARY_WRITE_PERMISSION',
        );
    }

    try {
        const saved = await saveSettings({
            ...settings,

            dictionaryId:
                dictionary.id,

            dictionaryVersionId:
                dictionary.versionId,

            dictionaryCreationPending:
                false,

            dictionaryCreationAttempt:
                null,
        });

        return {
            ...dictionary,

            recovered,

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
 * Recover a previously dispatched creation.
 *
 * Never reconnect a dictionary based solely
 * on a matching display name.
 */
async function recoverCreation(
    settings: Settings,

    apiKey: string,

    rules: readonly AliasMutation[],

    available: Awaited<
        ReturnType<typeof listDictionaries>
    >,

    signal?: AbortSignal,
) {
    const attempt =
        settings.dictionaryCreationAttempt;

    if (attempt) {
        const description =
            dictionaryCreationDescription(
                attempt.id,
            );

        const matches = available.filter(
            dictionary =>
                dictionary.description ===
                description,
        );

        if (matches.length > 1) {
            throw new AppError(
                'DICTIONARY_RECOVERY_CONFLICT',
            );
        }

        if (matches.length === 1) {
            const dictionary =
                await getDictionaryWithRules(
                    apiKey,

                    matches[0].id,

                    signal,
                );

            if (
                dictionary.description !==
                description
            ) {
                throw new AppError(
                    'DICTIONARY_RECOVERY_CONFLICT',
                );
            }

            const expected =
                expectedDictionaryFingerprint(
                    [],

                    rules,
                );

            if (
                !dictionaryMatches(
                    dictionary.rules,

                    expected,
                )
            ) {
                throw new AppError(
                    'DICTIONARY_RECOVERY_CONFLICT',
                );
            }

            return selectCreatedDictionary(
                settings,

                {
                    id: dictionary.id,

                    name: dictionary.name,

                    versionId:
                        dictionary.versionId,

                    totalRules:
                        dictionary.rules.length,

                    permission:
                        dictionary.permission,
                },

                true,
            );
        }
    }

    /**
     * Existing unmatched dictionaries require
     * the user's explicit selection.
     */
    if (available.length > 0) {
        throw new AppError(
            'DICTIONARY_SELECTION_REQUIRED',
        );
    }

    const startedAt =
        attempt?.startedAt ??
        settings.updatedAt;

    const elapsed =
        Date.now() -
        startedAt.getTime();

    if (
        elapsed <
        CREATION_RECOVERY_DELAY_MS
    ) {
        throw new AppError(
            'DICTIONARY_CREATION_PENDING',

            {
                retryAfterMs:
                    CREATION_RECOVERY_DELAY_MS -
                    elapsed,
            },
        );
    }

    /**
     * The provider list was checked again after
     * the recovery delay and remains empty.
     *
     * Release the reservation, but require a
     * separate fresh creation confirmation.
     */
    await saveSettings({
        ...settings,

        dictionaryCreationPending:
            false,

        dictionaryCreationAttempt:
            null,
    });

    throw new AppError(
        'DICTIONARY_CREATION_RECONFIRM',
    );
}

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

    if (settings.dictionaryCreationPending) {
        return recoverCreation(
            settings,

            apiKey,

            rules,

            available,

            signal,
        );
    }

    if (available.length > 0) {
        throw new AppError(
            'DICTIONARY_SELECTION_REQUIRED',
        );
    }

    signal?.throwIfAborted();

    const attempt = {
        id: randomUUID(),

        startedAt: new Date(),
    };

    const reserved = await saveSettings({
        ...settings,

        dictionaryCreationPending:
            true,

        dictionaryCreationAttempt:
            attempt,
    });

    let created;

    try {
        created =
            await createPronunciationDictionary(
                apiKey,

                rules,

                attempt.id,

                signal,
            );
    } catch (error) {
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

                dictionaryCreationAttempt:
                    null,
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

    /**
     * A newly created dictionary containing
     * corrections must be verified before TTS.
     */
    if (rules.length > 0) {
        try {
            const actual =
                await getDictionaryWithRules(
                    apiKey,

                    created.id,

                    signal,
                );

            const expected =
                expectedDictionaryFingerprint(
                    [],

                    rules,
                );

            if (
                actual.versionId !==
                created.versionId ||

                !dictionaryMatches(
                    actual.rules,

                    expected,
                )
            ) {
                throw new AppError(
                    'DICTIONARY_RECOVERY_CONFLICT',
                );
            }

            if (!canWrite(actual.permission)) {
                throw new AppError(
                    'DICTIONARY_WRITE_PERMISSION',
                );
            }
        } catch (cause) {
            if (
                cause instanceof AppError &&
                (
                    cause.code ===
                    'DICTIONARY_RECOVERY_CONFLICT' ||

                    cause.code ===
                    'DICTIONARY_WRITE_PERMISSION'
                )
            ) {
                throw cause;
            }

            throw new AppError(
                'DICTIONARY_WRITE_UNKNOWN',

                { cause },
            );
        }
    }

    return selectCreatedDictionary(
        reserved,

        created,

        false,
    );
}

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
 * Explicit reconciliation without permission
 * to create a new dictionary.
 */
export function recoverUserDictionary(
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

            if (
                settings.revision !==
                expectedRevision
            ) {
                throw new AppError(
                    'SETTINGS_CONFLICT',
                );
            }

            if (
                !settings.dictionaryCreationPending ||
                settings.dictionaryId
            ) {
                throw new AppError(
                    'SETTINGS_CONFLICT',
                );
            }

            const apiKey = decryptProviderKey(
                settings,

                'elevenLabsApiKey',
            );

            const available =
                await listDictionaries(
                    apiKey,
                );

            return recoverCreation(
                settings,

                apiKey,

                [],

                available,
            );
        },
    );
}

function rememberCompletion(
    input: ConfirmedDictionaryUpdate,

    userId: string,

    result: DictionaryUpdateResult,
): DictionaryUpdateResult {
    pendingUpdates.delete(input);

    completedUpdates.set(input, {
        ownerId: userId,

        credentialVersion:
            input.credentialVersion,

        result: {
            ...result,
        },
    });

    return result;
}

export function applyConfirmedDictionaryUpdate(
    userId: string,

    input: ConfirmedDictionaryUpdate,

    signal?: AbortSignal,

    expectedSettingsRevision?: number,
): Promise<DictionaryUpdateResult> {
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

            /**
             * A later step may have failed after
             * the dictionary was updated.
             *
             * Reuse the verified dictionary
             * version without making another write.
             */
            const completed =
                completedUpdates.get(input);

            const recoveringUpdate =
                pendingUpdates.has(input);

            const recoveringCreation =
                settings.dictionaryCreationPending &&
                input.dictionaryId === null &&
                input.allowCreation;

            if (
                expectedSettingsRevision !== undefined &&
                settings.revision !==
                expectedSettingsRevision &&
                !completed &&
                !recoveringUpdate &&
                !recoveringCreation
            ) {
                throw new AppError(
                    'CORRECTION_PREVIEW_STALE',
                );
            }

            if (completed) {
                if (
                    completed.ownerId !== userId ||

                    completed.credentialVersion !==
                    settings.credentialVersion ||

                    completed.result.dictionaryId !==
                    settings.dictionaryId
                ) {
                    throw new AppError(
                        'DICTIONARY_VERSION_CONFLICT',
                    );
                }

                return {
                    ...completed.result,
                };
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

                return rememberCompletion(
                    input,

                    userId,

                    {
                        dictionaryId:
                            created.id,

                        versionId:
                            created.versionId,

                        created: true,

                        inserted:
                            plan.inserted,

                        replaced: 0,

                        unchanged: 0,
                    },
                );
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

            const pending =
                pendingUpdates.get(input);

            /**
             * Reconcile an uncertain previous
             * write before considering new work.
             */
            if (pending) {
                if (
                    pending.ownerId !== userId ||

                    pending.dictionaryId !==
                    dictionary.id ||

                    pending.credentialVersion !==
                    settings.credentialVersion
                ) {
                    throw new AppError(
                        'DICTIONARY_VERSION_CONFLICT',
                    );
                }

                if (
                    dictionary.versionId !==
                    input.versionId &&

                    dictionaryMatches(
                        dictionary.rules,

                        pending.expectedFingerprint,
                    )
                ) {
                    await synchronizeVersion(
                        settings,

                        dictionary.versionId,
                    );

                    return rememberCompletion(
                        input,

                        userId,

                        {
                            dictionaryId:
                                dictionary.id,

                            versionId:
                                dictionary.versionId,

                            created: false,

                            inserted:
                                pending.inserted,

                            replaced:
                                pending.replaced,

                            unchanged:
                                pending.unchanged,
                        },
                    );
                }

                if (
                    dictionary.versionId ===
                    input.versionId
                ) {
                    throw new AppError(
                        'DICTIONARY_RECOVERY_REQUIRED',
                    );
                }

                /**
                 * Some rules changed, but the
                 * complete expected state was
                 * not observed.
                 *
                 * Preserve the provider state.
                 * Require fresh confirmation.
                 */
                await synchronizeVersion(
                    settings,

                    dictionary.versionId,
                );

                throw new AppError(
                    'DICTIONARY_RECOVERY_CONFLICT',
                );
            }

            if (
                dictionary.versionId !==
                input.versionId
            ) {
                await synchronizeVersion(
                    settings,

                    dictionary.versionId,
                );

                throw new AppError(
                    'DICTIONARY_VERSION_CONFLICT',
                );
            }

            const plan =
                planDictionaryMutations(
                    dictionary.rules,

                    input.corrections,
                );

            if (!plan.mutations.length) {
                await synchronizeVersion(
                    settings,

                    dictionary.versionId,
                );

                return rememberCompletion(
                    input,

                    userId,

                    {
                        dictionaryId:
                            dictionary.id,

                        versionId:
                            dictionary.versionId,

                        created: false,

                        inserted: 0,

                        replaced: 0,

                        unchanged:
                            plan.unchanged,
                    },
                );
            }

            if (!canWrite(dictionary.permission)) {
                throw new AppError(
                    'DICTIONARY_WRITE_PERMISSION',
                );
            }

            signal?.throwIfAborted();

            const checkpoint: UpdateCheckpoint = {
                ownerId:
                    userId,

                dictionaryId:
                    dictionary.id,

                credentialVersion:
                    settings.credentialVersion,

                expectedFingerprint:
                    expectedDictionaryFingerprint(
                        dictionary.rules,

                        plan.mutations,
                    ),

                inserted:
                    plan.inserted,

                replaced:
                    plan.replaced,

                unchanged:
                    plan.unchanged,
            };

            pendingUpdates.set(
                input,

                checkpoint,
            );

            let updated;

            try {
                updated =
                    await upsertPronunciationRules(
                        apiKey,

                        dictionary.id,

                        plan.mutations,

                        signal,
                    );
            } catch (error) {
                const definiteRejection =
                    error instanceof AppError &&
                    [
                        'DICTIONARY_WRITE_REJECTED',
                        'DICTIONARY_WRITE_PERMISSION',
                        'PROVIDER_AUTH',
                        'PROVIDER_REQUEST',
                        'QUOTA',
                    ].includes(error.code);

                if (definiteRejection) {
                    pendingUpdates.delete(input);
                }

                throw error;
            }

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

            /**
             * Read-after-write verification.
             *
             * The provider must contain the
             * expected version and complete
             * dictionary contents.
             */
            let verified;

            try {
                verified =
                    await getDictionaryWithRules(
                        apiKey,

                        dictionary.id,

                        signal,
                    );
            } catch (cause) {
                throw new AppError(
                    'DICTIONARY_WRITE_UNKNOWN',

                    { cause },
                );
            }

            if (
                verified.versionId !==
                updated.versionId ||

                !dictionaryMatches(
                    verified.rules,

                    checkpoint.expectedFingerprint,
                )
            ) {
                throw new AppError(
                    'DICTIONARY_RECOVERY_CONFLICT',
                );
            }

            await synchronizeVersion(
                settings,

                verified.versionId,
            );

            return rememberCompletion(
                input,

                userId,

                {
                    dictionaryId:
                        verified.id,

                    versionId:
                        verified.versionId,

                    created: false,

                    inserted:
                        plan.inserted,

                    replaced:
                        plan.replaced,

                    unchanged:
                        plan.unchanged,
                },
            );
        },
    );
}