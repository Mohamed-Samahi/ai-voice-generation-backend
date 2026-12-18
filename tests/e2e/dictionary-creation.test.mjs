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
    login,
    configureProviders,
    preparedSession,
    dictionary,
    dictionaryList,
    dictionaryCreate,
    dictionaryWrite,
    gemini,
    tts,
    providerError,
    FAKE_KEY,
} from '../helpers/app.mjs';

const SETTINGS = `${BASE}/settings`;

const CREATE = `${BASE}/audio/dictionaries`;

function emptyDictionaryList() {
    return Response.json({
        pronunciation_dictionaries: [],

        has_more: false,
    });
}

function createdDictionary() {
    return Response.json({
        id: 'created-dictionary',

        name: 'Arabic Narration',

        version_id: 'created-version-1',

        version_rules_num: 0,

        permission_on_resource: 'admin',
    });
}

async function prepareCreation(
    client = api,
) {
    const settings = await client
        .patch(SETTINGS)
        .send({
            dictionaryId: null,
        })
        .expect(200);

    dictionaryList.mockImplementation(
        async () => emptyDictionaryList(),
    );

    return {
        confirmation: 'CREATE_DICTIONARY',

        settingsRevision:
            settings.body.settingsRevision,
    };
}

describe('Explicit dictionary creation', () => {
    it('rejects unauthenticated creation requests', async () => {
        await guest()
            .post(CREATE)
            .send({
                confirmation: 'CREATE_DICTIONARY',

                settingsRevision: 1,
            })
            .expect(401);

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();
    });

    it('requires explicit creation confirmation', async () => {
        const input = await prepareCreation();

        await api
            .post(CREATE)
            .send({
                settingsRevision:
                    input.settingsRevision,
            })
            .expect(422);

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();

        expect(dictionaryList)
            .not.toHaveBeenCalled();
    });

    it('creates and selects the dictionary using the authenticated account', async () => {
        const input = await prepareCreation();

        dictionaryCreate.mockImplementationOnce(
            async () => createdDictionary(),
        );

        const result = await api
            .post(CREATE)
            .send(input)
            .expect(201);

        expect(result.body.dictionary.id)
            .toBe('created-dictionary');

        expect(result.body.dictionary.versionId)
            .toBe('created-version-1');

        const settings = await api
            .get(SETTINGS)
            .expect(200);

        expect(settings.body.dictionaryId)
            .toBe('created-dictionary');

        expect(settings.body.dictionaryVersionId)
            .toBe('created-version-1');

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);

        const [body, options] =
            dictionaryCreate.mock.calls[0];

        expect(body.rules)
            .toEqual([]);

        expect(options.headers['xi-api-key'])
            .toBe(FAKE_KEY);

        expect(options.headers.Accept)
            .toBe('application/json');

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('prevents duplicate creation after a successful request', async () => {
        const input = await prepareCreation();

        dictionaryCreate.mockImplementationOnce(
            async () => createdDictionary(),
        );

        await api
            .post(CREATE)
            .send(input)
            .expect(201);

        const duplicate = await api
            .post(CREATE)
            .send(input)
            .expect(409);

        expect(duplicate.body.code)
            .toBe('DICTIONARY_ALREADY_SELECTED');

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);
    });

    it('prevents concurrent creation from double-clicking', async () => {
        const input = await prepareCreation();

        let release;

        const pending = new Promise(resolve => {
            release = resolve;
        });

        dictionaryCreate.mockImplementationOnce(
            async () => pending,
        );

        const first = api
            .post(CREATE)
            .send(input)
            .then(response => response);

        try {
            await vi.waitFor(() => {
                expect(dictionaryCreate)
                    .toHaveBeenCalledTimes(1);
            }, {
                timeout: 5_000,
            });

            const duplicate = await api
                .post(CREATE)
                .send(input)
                .expect(409);

            expect(duplicate.body.code)
                .toBe('ACCOUNT_BUSY');
        } finally {
            release(createdDictionary());

            const completed = await first;

            expect(completed.status)
                .toBe(201);
        }

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);
    });

    it('refuses creation when an existing dictionary can be selected', async () => {
        const input = await prepareCreation();

        dictionaryList.mockImplementationOnce(
            async () => Response.json({
                pronunciation_dictionaries: [
                    {
                        id: 'existing-dictionary',

                        name: 'Existing Dictionary',

                        latest_version_id:
                            'version-1',
                    },
                ],

                has_more: false,
            }),
        );

        const result = await api
            .post(CREATE)
            .send(input)
            .expect(409);

        expect(result.body.code)
            .toBe('DICTIONARY_SELECTION_REQUIRED');

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();
    });

    it('rejects stale creation confirmations after settings change', async () => {
        const input = await prepareCreation();

        await api
            .patch(SETTINGS)
            .send({
                deliveryStyle: 'emotional',
            })
            .expect(200);

        const result = await api
            .post(CREATE)
            .send(input)
            .expect(409);

        expect(result.body.code)
            .toBe('SETTINGS_CONFLICT');

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();
    });

    it('does not invent a dummy rule when empty creation is rejected', async () => {
        const input = await prepareCreation();

        dictionaryCreate.mockImplementationOnce(
            async () => Response.json(
                {
                    detail: [],
                },

                {
                    status: 422,
                },
            ),
        );

        const result = await api
            .post(CREATE)
            .send(input)
            .expect(409);

        expect(result.body.code)
            .toBe(
                'DICTIONARY_FIRST_RULE_REQUIRED',
            );

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);

        expect(dictionaryCreate.mock.calls[0][0].rules)
            .toEqual([]);

        const settings = await api
            .get(SETTINGS)
            .expect(200);

        expect(settings.body.dictionaryId)
            .toBeNull();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('returns an Arabic error when creation permission is missing', async () => {
        const input = await prepareCreation();

        dictionaryCreate.mockImplementationOnce(
            async () => providerError(
                403,

                'missing_permissions',
            ),
        );

        const result = await api
            .post(CREATE)
            .send(input)
            .expect(403);

        expect(result.body.code)
            .toBe('DICTIONARY_WRITE_PERMISSION');

        expect(result.body.message)
            .toMatch(/\p{Script=Arabic}/u);

        const settings = await api
            .get(SETTINGS)
            .expect(200);

        expect(settings.body.dictionaryId)
            .toBeNull();

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);
    });

    it('rechecks provider dictionaries after an uncertain creation outcome', async () => {
        const input = await prepareCreation();

        dictionaryCreate.mockImplementationOnce(
            async () => providerError(
                504,

                'timeout',
            ),
        );

        const failed = await api
            .post(CREATE)
            .send(input)
            .expect(502);

        expect(failed.body.code)
            .toBe('DICTIONARY_WRITE_UNKNOWN');

        const settings = await api
            .get(SETTINGS)
            .expect(200);

        dictionaryList.mockImplementationOnce(
            async () => Response.json({
                pronunciation_dictionaries: [
                    {
                        id: 'possibly-created',

                        name: 'Arabic Narration',

                        latest_version_id:
                            'version-1',
                    },
                ],

                has_more: false,
            }),
        );

        const retried = await api
            .post(CREATE)
            .send({
                confirmation:
                    'CREATE_DICTIONARY',

                settingsRevision:
                    settings.body.settingsRevision,
            })
            .expect(409);

        expect(retried.body.code)
            .toBe('DICTIONARY_SELECTION_REQUIRED');

        expect(dictionaryList)
            .toHaveBeenCalledTimes(2);

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);
    });

    it('keeps different users dictionary settings isolated', async () => {
        const other = await login();

        await configureProviders(
            other.client,

            {
                elevenLabsKey:
                    'other-elevenlabs-account-1234',

                dictionaryId:
                    'other-dictionary',
            },
        );

        const input = await prepareCreation();

        dictionaryCreate.mockImplementationOnce(
            async () => createdDictionary(),
        );

        await api
            .post(CREATE)
            .send(input)
            .expect(201);

        const otherSettings = await other.client
            .get(SETTINGS)
            .expect(200);

        expect(otherSettings.body.dictionaryId)
            .toBe('other-dictionary');

        expect(
            dictionaryCreate.mock.calls[0][1]
                .headers['xi-api-key'],
        ).toBe(FAKE_KEY);
    });

    it('omits a newly created empty dictionary during speech generation', async () => {
        const input = await prepareCreation();

        dictionaryCreate.mockImplementationOnce(
            async () => createdDictionary(),
        );

        await api
            .post(CREATE)
            .send(input)
            .expect(201);

        dictionary.mockImplementationOnce(
            async () => Response.json({
                id: 'created-dictionary',

                name: 'Arabic Narration',

                latest_version_id:
                    'created-version-1',

                latest_version_rules_num: 0,
            }),
        );

        const session = await preparedSession();

        tts.mockImplementationOnce(
            async () => providerError(
                504,

                'timeout',
            ),
        );

        await session
            .post('/audio')
            .expect(504);

        const body = tts.mock.calls[0][0];

        expect(body)
            .not.toHaveProperty(
                'pronunciation_dictionary_locators',
            );

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });
});