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
    dictionary,
    dictionaryList,
    gemini,
    tts,
    providerError,
    FAKE_KEY,
} from '../helpers/app.mjs';

const ENTRIES =
    `${BASE}/audio/dictionaries/current/entries`;

const SETTINGS =
    `${BASE}/settings`;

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

    {
        type: 'alias',

        string_to_replace: 'عُلِمَ',

        alias: 'عُلِمَ',
    },
];

function dictionaryResponse({
    id = 'dictionary-test',

    name = 'Arabic Dictionary',

    versionId = 'version-1',

    permission = 'admin',

    rules = existingRules,

    count = rules.length,
} = {}) {
    return Response.json({
        id,

        name,

        latest_version_id:
            versionId,

        latest_version_rules_num:
            count,

        permission_on_resource:
            permission,

        rules,
    });
}

describe('Pronunciation dictionary retrieval', () => {
    it('requires an authenticated user', async () => {
        await guest()
            .get(ENTRIES)
            .expect(401);

        expect(dictionary)
            .not.toHaveBeenCalled();
    });

    it('retrieves pre-populated rules using the selected dictionary', async () => {
        dictionary.mockImplementationOnce(
            async () => dictionaryResponse(),
        );

        const response = await api
            .get(ENTRIES)
            .expect(200);

        expect(response.body.dictionary)
            .toEqual({
                id: 'dictionary-test',

                name: 'Arabic Dictionary',

                versionId: 'version-1',

                permission: 'admin',

                totalRules: 3,
            });

        expect(response.body.entries)
            .toHaveLength(3);

        expect(response.body.entries[0])
            .toEqual({
                type: 'alias',

                text: 'عَلَمٌ',

                alias: 'عَلَمْ',
            });

        expect(response.body.total)
            .toBe(3);

        expect(response.body.match)
            .toBeNull();

        expect(dictionary)
            .toHaveBeenCalledTimes(1);

        const [url, options] =
            dictionary.mock.calls[0];

        expect(url.pathname)
            .toBe(
                '/v1/pronunciation-dictionaries/dictionary-test',
            );

        expect(options.method)
            .toBe('GET');

        expect(options.headers['xi-api-key'])
            .toBe(FAKE_KEY);

        expect(response.headers['cache-control'])
            .toBe('no-store');

        expect(JSON.stringify(response.body))
            .not.toContain(FAKE_KEY);

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('returns an exact Tashkeel-aware match', async () => {
        dictionary.mockImplementationOnce(
            async () => dictionaryResponse(),
        );

        const response = await api
            .get(ENTRIES)
            .query({
                word: 'عِلْمٌ',
            })
            .expect(200);

        expect(response.body.match)
            .toBe('existing');

        expect(response.body.total)
            .toBe(1);

        expect(response.body.entries)
            .toEqual([
                {
                    type: 'alias',

                    text: 'عِلْمٌ',

                    alias: 'عِلْمْ',
                },
            ]);

        expect(response.body.dictionary.totalRules)
            .toBe(3);
    });

    it('returns missing without automatically adding a rule', async () => {
        dictionary.mockImplementationOnce(
            async () => dictionaryResponse(),
        );

        const response = await api
            .get(ENTRIES)
            .query({
                word: 'الْأَمَانَةُ',
            })
            .expect(200);

        expect(response.body.match)
            .toBe('missing');

        expect(response.body.entries)
            .toEqual([]);

        expect(dictionary)
            .toHaveBeenCalledTimes(1);

        expect(dictionary.mock.calls[0][1].method)
            .toBe('GET');

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('returns an empty result when no dictionary is selected', async () => {
        await api
            .patch(SETTINGS)
            .send({
                dictionaryId: null,
            })
            .expect(200);

        const response = await api
            .get(ENTRIES)
            .expect(200);

        expect(response.body)
            .toEqual({
                dictionary: null,

                total: 0,

                entries: [],

                match: null,
            });

        expect(dictionary)
            .not.toHaveBeenCalled();

        expect(dictionaryList)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('supports an existing dictionary containing zero rules', async () => {
        dictionary.mockImplementationOnce(
            async () => dictionaryResponse({
                rules: [],
            }),
        );

        const response = await api
            .get(ENTRIES)
            .expect(200);

        expect(response.body.dictionary.id)
            .toBe('dictionary-test');

        expect(response.body.dictionary.totalRules)
            .toBe(0);

        expect(response.body.entries)
            .toEqual([]);

        expect(dictionary)
            .toHaveBeenCalledTimes(1);
    });

    it('does not create a dictionary when the provider list is empty', async () => {
        dictionaryList.mockImplementationOnce(
            async () => Response.json({
                pronunciation_dictionaries: [],

                has_more: false,
            }),
        );

        const response = await api
            .get(`${BASE}/audio/dictionaries`)
            .expect(200);

        expect(response.body.dictionaries)
            .toEqual([]);

        expect(response.body.total)
            .toBe(0);

        expect(dictionaryList)
            .toHaveBeenCalledTimes(1);

        expect(
            dictionaryList.mock.calls[0][1].method,
        ).toBe('GET');

        expect(dictionary)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('preserves phoneme entries from existing dictionaries', async () => {
        dictionary.mockImplementationOnce(
            async () => dictionaryResponse({
                rules: [
                    {
                        type: 'phoneme',

                        string_to_replace:
                            'Example',

                        alphabet: 'ipa',

                        phoneme: 'ɪɡˈzɑːmpəl',
                    },
                ],
            }),
        );

        const response = await api
            .get(ENTRIES)
            .expect(200);

        expect(response.body.entries)
            .toEqual([
                {
                    type: 'phoneme',

                    text: 'Example',

                    alphabet: 'ipa',

                    phoneme: 'ɪɡˈzɑːmpəl',
                },
            ]);
    });

    it('allows reading a viewer-owned dictionary without claiming write access', async () => {
        dictionary.mockImplementationOnce(
            async () => dictionaryResponse({
                permission: 'viewer',
            }),
        );

        const response = await api
            .get(ENTRIES)
            .expect(200);

        expect(response.body.dictionary.permission)
            .toBe('viewer');

        expect(response.body.entries)
            .toHaveLength(3);
    });

    it('detects multiple rules targeting the same Arabic word', async () => {
        dictionary.mockImplementationOnce(
            async () => dictionaryResponse({
                rules: [
                    {
                        type: 'alias',

                        string_to_replace:
                            'قَدَّرَ',

                        alias: 'قَدَّرَ',
                    },

                    {
                        type: 'alias',

                        string_to_replace:
                            'قَدَّرَ',

                        alias: 'قَدَّرْ',
                    },
                ],
            }),
        );

        const response = await api
            .get(ENTRIES)
            .query({
                word: 'قَدَّرَ',
            })
            .expect(200);

        expect(response.body.match)
            .toBe('multiple');

        expect(response.body.entries)
            .toHaveLength(2);

        expect(dictionary)
            .toHaveBeenCalledTimes(1);
    });

    it('rejects incomplete dictionary responses', async () => {
        dictionary.mockImplementationOnce(
            async () => dictionaryResponse({
                count: 100,

                rules: existingRules,
            }),
        );

        const response = await api
            .get(ENTRIES)
            .expect(502);

        expect(response.body.code)
            .toBe('DICTIONARY_UNAVAILABLE');

        expect(response.body.message)
            .toMatch(/\p{Script=Arabic}/u);

        expect(response.body)
            .not.toHaveProperty('entries');
    });

    it('rejects a provider response belonging to a different dictionary', async () => {
        dictionary.mockImplementationOnce(
            async () => dictionaryResponse({
                id: 'unexpected-dictionary',
            }),
        );

        const response = await api
            .get(ENTRIES)
            .expect(502);

        expect(response.body.code)
            .toBe('DICTIONARY_UNAVAILABLE');
    });

    it('does not expose raw provider permission errors', async () => {
        dictionary.mockImplementationOnce(
            async () => providerError(
                403,

                'missing_permissions',
            ),
        );

        const response = await api
            .get(ENTRIES)
            .expect(403);

        expect(response.body.code)
            .toBe('VOICE_PERMISSION');

        expect(response.body.message)
            .toMatch(/\p{Script=Arabic}/u);

        expect(JSON.stringify(response.body))
            .not.toContain(
                'Sensitive English provider message',
            );
    });

    it('rejects attempts to override the selected dictionary', async () => {
        await api
            .get(ENTRIES)
            .query({
                dictionaryId:
                    'another-user-dictionary',
            })
            .expect(422);

        expect(dictionary)
            .not.toHaveBeenCalled();
    });

    it('isolates concurrent dictionary reads between accounts', async () => {
        const other = await login();

        const otherKey =
            'other-elevenlabs-api-key-9999';

        await configureProviders(
            other.client,

            {
                elevenLabsKey: otherKey,

                dictionaryId:
                    'other-dictionary',
            },
        );

        dictionary.mockClear();

        dictionary.mockImplementation(
            async url => {
                const id =
                    url.pathname.split('/').at(-1);

                if (id === 'other-dictionary') {
                    return dictionaryResponse({
                        id,

                        name: 'Other Dictionary',

                        rules: [
                            {
                                type: 'alias',

                                string_to_replace:
                                    'أَمَانَةٌ',

                                alias: 'أَمَانَةْ',
                            },
                        ],
                    });
                }

                return dictionaryResponse();
            },
        );

        const [first, second] =
            await Promise.all([
                api.get(ENTRIES)
                    .expect(200),

                other.client.get(ENTRIES)
                    .expect(200),
            ]);

        expect(first.body.dictionary.id)
            .toBe('dictionary-test');

        expect(second.body.dictionary.id)
            .toBe('other-dictionary');

        expect(first.body.entries)
            .toHaveLength(3);

        expect(second.body.entries)
            .toHaveLength(1);

        expect(first.body.entries)
            .not.toContainEqual(
                second.body.entries[0],
            );

        const firstCall =
            dictionary.mock.calls.find(
                ([url]) =>
                    url.pathname.endsWith(
                        '/dictionary-test',
                    ),
            );

        const secondCall =
            dictionary.mock.calls.find(
                ([url]) =>
                    url.pathname.endsWith(
                        '/other-dictionary',
                    ),
            );

        expect(firstCall[1].headers['xi-api-key'])
            .toBe(FAKE_KEY);

        expect(secondCall[1].headers['xi-api-key'])
            .toBe(otherKey);

        expect(dictionary)
            .toHaveBeenCalledTimes(2);
    });

    it('rejects stale results when the user disconnects the dictionary during retrieval', async () => {
        let release;

        const pending = new Promise(resolve => {
            release = resolve;
        });

        dictionary.mockImplementationOnce(
            async () => pending,
        );

        const request = api
            .get(ENTRIES)
            .then(response => response);

        try {
            await vi.waitFor(() => {
                expect(dictionary)
                    .toHaveBeenCalledTimes(1);
            }, {
                timeout: 5_000,
            });

            await api
                .patch(SETTINGS)
                .send({
                    dictionaryId: null,
                })
                .expect(200);
        } finally {
            release(dictionaryResponse());
        }

        const response = await request;

        expect(response.status)
            .toBe(409);

        expect(response.body.code)
            .toBe('SETTINGS_CONFLICT');

        expect(response.body)
            .not.toHaveProperty('entries');
    });
});