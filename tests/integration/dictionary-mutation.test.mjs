import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    api,
    BASE,
    currentUserId,
    dictionary,
    dictionaryList,
    dictionaryCreate,
    dictionaryWrite,
    providerError,
    gemini,
    tts,
    FAKE_KEY,
} from '../helpers/app.mjs';

const existingRules = [
    {
        type: 'alias',

        string_to_replace: 'عَلَمٌ',

        alias: 'عَلَمْ',
    },

    {
        type: 'alias',

        string_to_replace: 'عِلْمٌ',

        alias: 'عِلْمْ',
    },
];

function providerDictionary({
    permission = 'admin',

    version = 'version-1',

    rules = existingRules,
} = {}) {
    return Response.json({
        id: 'dictionary-test',

        name: 'Arabic Dictionary',

        latest_version_id: version,

        latest_version_rules_num:
            rules.length,

        permission_on_resource:
            permission,

        rules,
    });
}

async function getSettings() {
    const repository = await import(
        '../../src/modules/settings/settings.repository.ts'
    );

    return repository.findSettings(
        currentUserId,
    );
}

async function applyUpdate(
    corrections,
    overrides = {},
) {
    const service = await import(
        '../../src/modules/dictionaries/dictionary.mutation.service.ts'
    );

    const settings = await getSettings();

    return service.applyConfirmedDictionaryUpdate(
        currentUserId,

        {
            credentialVersion:
                settings.credentialVersion,

            dictionaryId:
                settings.dictionaryId,

            versionId:
                settings.dictionaryVersionId,

            allowCreation: false,

            corrections,

            ...overrides,
        },
    );
}

describe('Confirmed pronunciation mutations', () => {
    it('inserts and replaces multiple aliases using one provider request', async () => {
        dictionary.mockImplementationOnce(
            async () => providerDictionary(),
        );

        dictionaryWrite.mockImplementationOnce(
            async () => Response.json({
                id: 'dictionary-test',

                version_id: 'version-2',

                version_rules_num: 3,
            }),
        );

        // Simulate the provider state after the write.
        dictionary.mockImplementationOnce(
            async () => providerDictionary({
                version: 'version-2',

                rules: [
                    {
                        type: 'alias',

                        string_to_replace:
                            'عَلَمٌ',

                        alias:
                            'عَلَمُ',
                    },

                    existingRules[1],

                    {
                        type: 'alias',

                        string_to_replace:
                            'قَدَّرَ',

                        alias:
                            'قَدَّرْ',
                    },
                ],
            }),
        );

        const result = await applyUpdate([
            {
                text: 'عَلَمٌ',

                alias: 'عَلَمُ',
            },

            {
                text: 'قَدَّرَ',

                alias: 'قَدَّرْ',
            },
        ]);

        expect(result.inserted)
            .toBe(1);

        expect(result.replaced)
            .toBe(1);

        expect(result.versionId)
            .toBe('version-2');

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);

        const [body, options, url] =
            dictionaryWrite.mock.calls[0];

        expect(url.pathname)
            .toBe(
                '/v1/pronunciation-dictionaries/dictionary-test/add-rules',
            );

        expect(options.headers['xi-api-key'])
            .toBe(FAKE_KEY);

        expect(options.headers.Accept)
            .toBe('application/json');

        expect(body.rules)
            .toEqual([
                {
                    type: 'alias',

                    string_to_replace: 'عَلَمٌ',

                    alias: 'عَلَمُ',
                },

                {
                    type: 'alias',

                    string_to_replace: 'قَدَّرَ',

                    alias: 'قَدَّرْ',
                },
            ]);

        expect(body.rules)
            .not.toContainEqual(
                existingRules[1],
            );

        const settings = await getSettings();

        expect(settings.dictionaryVersionId)
            .toBe('version-2');

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('skips identical aliases without creating another dictionary version', async () => {
        dictionary.mockImplementationOnce(
            async () => providerDictionary(),
        );

        const result = await applyUpdate([
            {
                text: 'عَلَمٌ',

                alias: 'عَلَمْ',
            },
        ]);

        expect(result.unchanged)
            .toBe(1);

        expect(result.versionId)
            .toBe('version-1');

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('rejects viewer permissions before submitting a provider mutation', async () => {
        dictionary.mockImplementationOnce(
            async () => providerDictionary({
                permission: 'viewer',
            }),
        );

        await expect(
            applyUpdate([
                {
                    text: 'عَلَمٌ',

                    alias: 'عَلَمُ',
                },
            ]),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_WRITE_PERMISSION',
        });

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('rejects an outdated dictionary version before writing', async () => {
        dictionary.mockImplementationOnce(
            async () => providerDictionary({
                version: 'version-99',
            }),
        );

        await expect(
            applyUpdate([
                {
                    text: 'عَلَمٌ',

                    alias: 'عَلَمُ',
                },
            ]),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_VERSION_CONFLICT',
        });

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('rejects a correction belonging to another provider account', async () => {
        await expect(
            applyUpdate(
                [
                    {
                        text: 'عَلَمٌ',

                        alias: 'عَلَمُ',
                    },
                ],

                {
                    credentialVersion:
                        'previous-provider-account',
                },
            ),
        ).rejects.toMatchObject({
            code: 'PROVIDER_CREDENTIALS_CHANGED',
        });

        expect(dictionary)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('rejects attempts to modify a different dictionary', async () => {
        await expect(
            applyUpdate(
                [
                    {
                        text: 'عَلَمٌ',

                        alias: 'عَلَمُ',
                    },
                ],

                {
                    dictionaryId:
                        'another-dictionary',
                },
            ),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_VERSION_CONFLICT',
        });

        expect(dictionary)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('does not retry an uncertain dictionary write automatically', async () => {
        dictionary.mockImplementationOnce(
            async () => providerDictionary(),
        );

        dictionaryWrite.mockImplementationOnce(
            async () => providerError(
                504,

                'timeout',
            ),
        );

        await expect(
            applyUpdate([
                {
                    text: 'عَلَمٌ',

                    alias: 'عَلَمُ',
                },
            ]),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_WRITE_UNKNOWN',

            recovery: 'review',
        });

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);

        const settings = await getSettings();

        expect(settings.dictionaryVersionId)
            .toBe('version-1');
    });

    it('rejects a successful provider response with an unexpected rule count', async () => {
        dictionary.mockImplementationOnce(
            async () => providerDictionary(),
        );

        dictionaryWrite.mockImplementationOnce(
            async () => Response.json({
                id: 'dictionary-test',

                version_id: 'version-2',

                version_rules_num: 1,
            }),
        );

        await expect(
            applyUpdate([
                {
                    text: 'قَدَّرَ',

                    alias: 'قَدَّرْ',
                },
            ]),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_WRITE_UNKNOWN',
        });

        const settings = await getSettings();

        expect(settings.dictionaryVersionId)
            .toBe('version-1');
    });

    it('requires explicit permission before creating a dictionary during correction', async () => {
        await api
            .patch(`${BASE}/settings`)
            .send({
                dictionaryId: null,
            })
            .expect(200);

        await expect(
            applyUpdate([
                {
                    text: 'عَلَمٌ',

                    alias: 'عَلَمْ',
                },
            ]),
        ).rejects.toMatchObject({
            code:
                'DICTIONARY_CREATION_CONFIRMATION',
        });

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('creates a dictionary with the first approved real correction', async () => {
        await api
            .patch(`${BASE}/settings`)
            .send({
                dictionaryId: null,
            })
            .expect(200);

        dictionaryList.mockImplementationOnce(
            async () => Response.json({
                pronunciation_dictionaries: [],

                has_more: false,
            }),
        );

        dictionaryCreate.mockImplementationOnce(
            async () => Response.json({
                id: 'new-dictionary',

                name: 'Arabic Narration',

                version_id: 'initial-version',

                version_rules_num: 1,

                permission_on_resource: 'admin',
            }),
        );

        dictionary.mockImplementationOnce(
            async () => Response.json({
                id: 'new-dictionary',

                name: 'Arabic Narration',

                latest_version_id:
                    'initial-version',

                latest_version_rules_num: 1,

                permission_on_resource:
                    'admin',

                rules: [
                    {
                        type: 'alias',

                        string_to_replace:
                            'عَلَمٌ',

                        alias:
                            'عَلَمْ',
                    },
                ],
            }),
        );

        const result = await applyUpdate(
            [
                {
                    text: 'عَلَمٌ',

                    alias: 'عَلَمْ',
                },
            ],

            {
                allowCreation: true,
            },
        );

        expect(result.created)
            .toBe(true);

        expect(result.inserted)
            .toBe(1);

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(
            dictionaryCreate.mock.calls[0][0].rules,
        ).toEqual([
            {
                type: 'alias',

                string_to_replace: 'عَلَمٌ',

                alias: 'عَلَمْ',
            },
        ]);

        const settings = await getSettings();

        expect(settings.dictionaryId)
            .toBe('new-dictionary');

        expect(settings.dictionaryVersionId)
            .toBe('initial-version');
    });

    it('preserves the existing version when provider write permissions are revoked', async () => {
        dictionary.mockImplementationOnce(
            async () => providerDictionary(),
        );

        dictionaryWrite.mockImplementationOnce(
            async () => providerError(
                403,

                'missing_permissions',
            ),
        );

        await expect(
            applyUpdate([
                {
                    text: 'عَلَمٌ',

                    alias: 'عَلَمُ',
                },
            ]),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_WRITE_PERMISSION',
        });

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);

        const settings = await getSettings();

        expect(settings.dictionaryVersionId)
            .toBe('version-1');
    });
});