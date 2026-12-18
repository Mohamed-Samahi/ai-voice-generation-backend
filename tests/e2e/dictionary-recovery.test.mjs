import {
    describe,
    it,
    expect,
    vi,
} from 'vitest';

import {
    api,
    BASE,
    guest,
    currentUserId,
    dictionary,
    dictionaryList,
    dictionaryCreate,
    dictionaryWrite,
    providerError,
    gemini,
    tts,
} from '../helpers/app.mjs';

const SETTINGS = `${BASE}/settings`;

const CREATE =
    `${BASE}/audio/dictionaries`;

const RECOVER =
    `${CREATE}/recover`;

function emptyList() {
    return Response.json({
        pronunciation_dictionaries: [],

        has_more: false,
    });
}

async function prepareUncertainCreation() {
    const initial = await api
        .patch(SETTINGS)
        .send({
            dictionaryId: null,
        })
        .expect(200);

    dictionaryList.mockImplementation(
        async () => emptyList(),
    );

    dictionaryCreate.mockImplementationOnce(
        async () => providerError(
            504,

            'timeout',
        ),
    );

    const failed = await api
        .post(CREATE)
        .send({
            confirmation:
                'CREATE_DICTIONARY',

            settingsRevision:
                initial.body.settingsRevision,
        })
        .expect(502);

    expect(failed.body.code)
        .toBe('DICTIONARY_WRITE_UNKNOWN');

    const settings = await api
        .get(SETTINGS)
        .expect(200);

    return {
        description:
            dictionaryCreate.mock.calls[0][0]
                .description,

        revision:
            settings.body.settingsRevision,
    };
}

function mockRecoveredDictionary(
    description,
) {
    dictionaryList.mockImplementationOnce(
        async () => Response.json({
            pronunciation_dictionaries: [
                {
                    id: 'recovered-dictionary',

                    name: 'Arabic Narration',

                    description,

                    latest_version_id:
                        'recovered-version',
                },
            ],

            has_more: false,
        }),
    );

    dictionary.mockImplementationOnce(
        async () => Response.json({
            id: 'recovered-dictionary',

            name: 'Arabic Narration',

            description,

            latest_version_id:
                'recovered-version',

            latest_version_rules_num: 0,

            permission_on_resource:
                'admin',

            rules: [],
        }),
    );
}

describe('Dictionary creation recovery', () => {
    it('requires authentication for dictionary recovery', async () => {
        await guest()
            .post(RECOVER)
            .send({
                settingsRevision: 1,
            })
            .expect(401);

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();
    });

    it('recovers a dictionary created before a lost response', async () => {
        const attempt =
            await prepareUncertainCreation();

        mockRecoveredDictionary(
            attempt.description,
        );

        const recovered = await api
            .post(RECOVER)
            .send({
                settingsRevision:
                    attempt.revision,
            })
            .expect(200);

        expect(recovered.body.dictionary.recovered)
            .toBe(true);

        expect(recovered.body.dictionary.id)
            .toBe('recovered-dictionary');

        const settings = await api
            .get(SETTINGS)
            .expect(200);

        expect(settings.body.dictionaryId)
            .toBe('recovered-dictionary');

        expect(settings.body.dictionaryVersionId)
            .toBe('recovered-version');

        expect(settings.body.dictionaryCreationPending)
            .toBe(false);

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('does not select another dictionary with the same display name', async () => {
        const attempt =
            await prepareUncertainCreation();

        dictionaryList.mockImplementationOnce(
            async () => Response.json({
                pronunciation_dictionaries: [
                    {
                        id: 'unrelated-dictionary',

                        name: 'Arabic Narration',

                        description:
                            'Manually created dictionary',

                        latest_version_id:
                            'unrelated-version',
                    },
                ],

                has_more: false,
            }),
        );

        const result = await api
            .post(RECOVER)
            .send({
                settingsRevision:
                    attempt.revision,
            })
            .expect(409);

        expect(result.body.code)
            .toBe('DICTIONARY_SELECTION_REQUIRED');

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);

        expect(dictionary)
            .not.toHaveBeenCalled();
    });

    it('does not immediately create a second dictionary after an uncertain response', async () => {
        const attempt =
            await prepareUncertainCreation();

        const result = await api
            .post(RECOVER)
            .send({
                settingsRevision:
                    attempt.revision,
            })
            .expect(409);

        expect(result.body.code)
            .toBe('DICTIONARY_CREATION_PENDING');

        expect(result.headers['retry-after'])
            .toBeDefined();

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);
    });

    it('releases an expired reservation only after rechecking an empty provider list', async () => {
        const attempt =
            await prepareUncertainCreation();

        const originalTime = Date.now();

        const clock = vi.spyOn(
            Date,

            'now',
        ).mockReturnValue(
            originalTime + 61_000,
        );

        try {
            const result = await api
                .post(RECOVER)
                .send({
                    settingsRevision:
                        attempt.revision,
                })
                .expect(409);

            expect(result.body.code)
                .toBe(
                    'DICTIONARY_CREATION_RECONFIRM',
                );
        } finally {
            clock.mockRestore();
        }

        const settings = await api
            .get(SETTINGS)
            .expect(200);

        expect(settings.body.dictionaryCreationPending)
            .toBe(false);

        expect(settings.body.dictionaryId)
            .toBeNull();

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);

        expect(dictionaryList)
            .toHaveBeenCalledTimes(2);
    });

    it('recovers provider creation after MongoDB fails to save the returned dictionary ID', async () => {
        const initial = await api
            .patch(SETTINGS)
            .send({
                dictionaryId: null,
            })
            .expect(200);

        dictionaryList.mockImplementation(
            async () => emptyList(),
        );

        dictionaryCreate.mockImplementationOnce(
            async () => Response.json({
                id: 'recovered-dictionary',

                name: 'Arabic Narration',

                version_id:
                    'recovered-version',

                version_rules_num: 0,

                permission_on_resource:
                    'admin',
            }),
        );

        const repository = await import(
            '../../src/modules/settings/settings.repository.ts'
        );

        const originalSave =
            repository.saveSettings;

        const save = vi.spyOn(
            repository,

            'saveSettings',
        );

        save.mockImplementationOnce(
            originalSave,
        );

        save.mockRejectedValueOnce(
            new Error(
                'Simulated database failure',
            ),
        );

        try {
            const failed = await api
                .post(CREATE)
                .send({
                    confirmation:
                        'CREATE_DICTIONARY',

                    settingsRevision:
                        initial.body.settingsRevision,
                })
                .expect(502);

            expect(failed.body.code)
                .toBe('DICTIONARY_WRITE_UNKNOWN');
        } finally {
            save.mockRestore();
        }

        const reserved =
            await repository.findSettings(
                currentUserId,
            );

        expect(reserved.dictionaryCreationPending)
            .toBe(true);

        const description =
            dictionaryCreate.mock.calls[0][0]
                .description;

        mockRecoveredDictionary(
            description,
        );

        await api
            .post(RECOVER)
            .send({
                settingsRevision:
                    reserved.revision,
            })
            .expect(200);

        const settings = await api
            .get(SETTINGS)
            .expect(200);

        expect(settings.body.dictionaryId)
            .toBe('recovered-dictionary');

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);
    });

    it('clears recovery state when the provider account changes', async () => {
        const attempt =
            await prepareUncertainCreation();

        await api
            .patch(SETTINGS)
            .send({
                elevenLabsApiKey:
                    'different-elevenlabs-account-4567',
            })
            .expect(200);

        const settings = await api
            .get(SETTINGS)
            .expect(200);

        expect(settings.body.dictionaryCreationPending)
            .toBe(false);

        await api
            .post(RECOVER)
            .send({
                settingsRevision:
                    attempt.revision,
            })
            .expect(409);

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);
    });
});