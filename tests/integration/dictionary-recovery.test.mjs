import {
    describe,
    it,
    expect,
    vi,
} from 'vitest';

import {
    api,
    BASE,
    currentUserId,
    dictionary,
    dictionaryWrite,
    providerError,
    gemini,
    tts,
} from '../helpers/app.mjs';

const originalRules = [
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

const updatedRules = [
    {
        ...originalRules[0],

        alias: 'عَلَمُ',
    },

    originalRules[1],
];

function providerDictionary(
    version = 'version-1',

    rules = originalRules,
) {
    return Response.json({
        id: 'dictionary-test',

        name: 'Arabic Dictionary',

        latest_version_id:
            version,

        latest_version_rules_num:
            rules.length,

        permission_on_resource:
            'admin',

        rules,
    });
}

function successfulWrite() {
    return Response.json({
        id: 'dictionary-test',

        version_id: 'version-2',

        version_rules_num: 2,
    });
}

async function operation() {
    const repository = await import(
        '../../src/modules/settings/settings.repository.ts'
    );

    const service = await import(
        '../../src/modules/dictionaries/dictionary.mutation.service.ts'
    );

    const settings =
        await repository.findSettings(
            currentUserId,
        );

    const input = {
        credentialVersion:
            settings.credentialVersion,

        dictionaryId:
            settings.dictionaryId,

        versionId:
            settings.dictionaryVersionId,

        allowCreation: false,

        corrections: [
            {
                text: 'عَلَمٌ',

                alias: 'عَلَمُ',
            },
        ],
    };

    return {
        input,

        repository,

        run: () =>
            service.applyConfirmedDictionaryUpdate(
                currentUserId,

                input,
            ),
    };
}

describe('Dictionary mutation recovery', () => {
    it('recovers an accepted write after a provider timeout without repeating it', async () => {
        const correction = await operation();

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
            correction.run(),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_WRITE_UNKNOWN',
        });

        dictionary.mockImplementationOnce(
            async () => providerDictionary(
                'version-2',

                updatedRules,
            ),
        );

        const recovered = await correction.run();

        expect(recovered.versionId)
            .toBe('version-2');

        expect(recovered.replaced)
            .toBe(1);

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);

        const settings =
            await correction.repository.findSettings(
                currentUserId,
            );

        expect(settings.dictionaryVersionId)
            .toBe('version-2');

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('does not blindly repeat a write when the remote outcome is unresolved', async () => {
        const correction = await operation();

        dictionary.mockImplementation(
            async () => providerDictionary(),
        );

        dictionaryWrite.mockImplementationOnce(
            async () => providerError(
                504,

                'timeout',
            ),
        );

        await expect(
            correction.run(),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_WRITE_UNKNOWN',
        });

        await expect(
            correction.run(),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_RECOVERY_REQUIRED',
        });

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);
    });

    it('recovers when MongoDB fails after a successful provider mutation', async () => {
        const correction = await operation();

        dictionary.mockImplementationOnce(
            async () => providerDictionary(),
        );

        dictionary.mockImplementationOnce(
            async () => providerDictionary(
                'version-2',

                updatedRules,
            ),
        );

        dictionaryWrite.mockImplementationOnce(
            async () => successfulWrite(),
        );

        const save = vi.spyOn(
            correction.repository,

            'saveSettings',
        ).mockRejectedValueOnce(
            new Error(
                'Simulated MongoDB outage',
            ),
        );

        try {
            await expect(
                correction.run(),
            ).rejects.toMatchObject({
                code: 'DICTIONARY_WRITE_UNKNOWN',
            });
        } finally {
            save.mockRestore();
        }

        dictionary.mockImplementationOnce(
            async () => providerDictionary(
                'version-2',

                updatedRules,
            ),
        );

        const recovered = await correction.run();

        expect(recovered.versionId)
            .toBe('version-2');

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);

        const settings =
            await correction.repository.findSettings(
                currentUserId,
            );

        expect(settings.dictionaryVersionId)
            .toBe('version-2');
    });

    it('reuses a completed dictionary operation when a later workflow step fails', async () => {
        const correction = await operation();

        dictionary.mockImplementationOnce(
            async () => providerDictionary(),
        );

        dictionary.mockImplementationOnce(
            async () => providerDictionary(
                'version-2',

                updatedRules,
            ),
        );

        dictionaryWrite.mockImplementationOnce(
            async () => successfulWrite(),
        );

        const first = await correction.run();

        const resumed = await correction.run();

        expect(resumed)
            .toEqual(first);

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);

        expect(dictionary)
            .toHaveBeenCalledTimes(2);
    });

    it('detects unrelated external changes occurring during a write', async () => {
        const correction = await operation();

        dictionary.mockImplementationOnce(
            async () => providerDictionary(),
        );

        dictionaryWrite.mockImplementationOnce(
            async () => successfulWrite(),
        );

        dictionary.mockImplementationOnce(
            async () => providerDictionary(
                'version-2',

                [
                    updatedRules[0],

                    {
                        ...updatedRules[1],

                        alias: 'عِلْمُ',
                    },
                ],
            ),
        );

        await expect(
            correction.run(),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_RECOVERY_CONFLICT',
        });

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);
    });

    it('synchronizes stale versions without overwriting external changes', async () => {
        const correction = await operation();

        dictionary.mockImplementationOnce(
            async () => providerDictionary(
                'external-version',
            ),
        );

        await expect(
            correction.run(),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_VERSION_CONFLICT',
        });

        const settings =
            await correction.repository.findSettings(
                currentUserId,
            );

        expect(settings.dictionaryVersionId)
            .toBe('external-version');

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('prevents concurrent mutations of the same dictionary', async () => {
        const first = await operation();

        const second = await operation();

        let release;

        const pending = new Promise(resolve => {
            release = resolve;
        });

        dictionary.mockImplementationOnce(
            async () => providerDictionary(),
        );

        dictionaryWrite.mockImplementationOnce(
            async () => pending,
        );

        const running = first.run();

        try {
            await vi.waitFor(() => {
                expect(dictionaryWrite)
                    .toHaveBeenCalledTimes(1);
            }, {
                timeout: 5_000,
            });

            await expect(
                second.run(),
            ).rejects.toMatchObject({
                code: 'ACCOUNT_BUSY',
            });

            expect(dictionaryWrite)
                .toHaveBeenCalledTimes(1);
        } finally {
            dictionary.mockImplementationOnce(
                async () => providerDictionary(
                    'version-2',

                    updatedRules,
                ),
            );

            release(successfulWrite());

            await running;
        }
    });

    it('prevents recovery using newly replaced provider credentials', async () => {
        const correction = await operation();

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
            correction.run(),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_WRITE_UNKNOWN',
        });

        await api
            .patch(`${BASE}/settings`)
            .send({
                elevenLabsApiKey:
                    'replacement-elevenlabs-key-9999',
            })
            .expect(200);

        await expect(
            correction.run(),
        ).rejects.toMatchObject({
            code: 'PROVIDER_CREDENTIALS_CHANGED',
        });

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);
    });

    it('reconciles partial updates and only submits missing rules after fresh confirmation', async () => {
        const correction = await operation();

        correction.input.corrections.push({
            text: 'قَدَّرَ',

            alias: 'قَدَّرْ',
        });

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
            correction.run(),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_WRITE_UNKNOWN',
        });

        // ElevenLabs applied only the first change.
        dictionary.mockImplementationOnce(
            async () => providerDictionary(
                'version-2',

                updatedRules,
            ),
        );

        await expect(
            correction.run(),
        ).rejects.toMatchObject({
            code: 'DICTIONARY_RECOVERY_CONFLICT',
        });

        // A fresh confirmation uses the synchronized
        // version and skips the completed rule.
        const fresh = await operation();

        fresh.input.corrections.push({
            text: 'قَدَّرَ',

            alias: 'قَدَّرْ',
        });

        dictionary.mockImplementationOnce(
            async () => providerDictionary(
                'version-2',

                updatedRules,
            ),
        );

        dictionaryWrite.mockImplementationOnce(
            async () => Response.json({
                id: 'dictionary-test',

                version_id: 'version-3',

                version_rules_num: 3,
            }),
        );

        dictionary.mockImplementationOnce(
            async () => providerDictionary(
                'version-3',

                [
                    ...updatedRules,

                    {
                        type: 'alias',

                        string_to_replace:
                            'قَدَّرَ',

                        alias: 'قَدَّرْ',
                    },
                ],
            ),
        );

        const result = await fresh.run();

        expect(result.inserted)
            .toBe(1);

        expect(result.unchanged)
            .toBe(1);

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(2);

        expect(
            dictionaryWrite.mock.calls[1][0].rules,
        ).toEqual([
            {
                type: 'alias',

                string_to_replace: 'قَدَّرَ',

                alias: 'قَدَّرْ',
            },
        ]);
    });
});