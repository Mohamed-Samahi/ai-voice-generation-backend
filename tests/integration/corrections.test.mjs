import {
    describe,
    it,
    expect,
    vi,
} from 'vitest';

import {
    api,
    BASE,
    CURRENT,
    login,
    preparedSession,
    correctionResponse,
    correctionDictionary,
    dictionary,
    dictionaryList,
    dictionaryWrite,
    dictionaryCreate,
    gemini,
    tts,
    FAKE_GEMINI_KEY,
} from '../helpers/app.mjs';

const PREVIEW = '/corrections/preview';

const CONFIRM = '/corrections/confirm';

async function reviewingSession(
    text = 'عَلَمٌ عَلَمٌ.\nعِلْمٌ خَبَرٌ.',
) {
    const session = await preparedSession(
        text,
    );

    const store = await import(
        '../../src/modules/sessions/session.store.ts'
    );

    const stored = store.getSession(
        session.token,
    );

    for (const sentence of stored.sentences) {
        sentence.status = 'completed';

        store.saveSentenceAudio(
            session.token,

            sentence.id,

            Buffer.from(
                `existing-${sentence.id}`,
            ),
        );
    }

    store.saveFinalAudio(
        session.token,

        Buffer.from('existing-recording'),
    );

    stored.status = 'reviewing';

    stored.dictionaryVersionId =
        'version-1';

    gemini.mockClear();

    tts.mockClear();

    dictionary.mockClear();

    dictionaryList.mockClear();

    dictionary.mockImplementation(
        async () => correctionDictionary(),
    );

    return {
        session,
        stored,
        store,
    };
}

async function preview(
    session,
    wordIds = ['w0'],
) {
    const response = await session
        .post(PREVIEW)
        .send({ wordIds })
        .expect(200);

    return response.body;
}

function confirm(
    session,
    summary,
    allowDictionaryCreation = false,
) {
    return session
        .post(CONFIRM)
        .send({
            confirmationId:
                summary.confirmationId,

            audioRevision:
                summary.audioRevision,

            allowDictionaryCreation,
        });
}

describe('Pronunciation correction API', () => {
    it('previews selected words without contacting any provider', async () => {
        const { session } =
            await reviewingSession();

        globalThis.fetch.mockClear();

        const result = await preview(
            session,

            ['w1', 'w1', 'w2'],
        );

        expect(result.selectedWordCount)
            .toBe(2);

        expect(result.affectedSentenceIds)
            .toEqual(['s0', 's1']);

        expect(result.dictionary.action)
            .toBe('update');

        expect(globalThis.fetch)
            .not.toHaveBeenCalled();
    });

    it('dismisses a correction without contacting providers or changing audio', async () => {
        const { session, store } =
            await reviewingSession();

        const original = Buffer.from(
            store.getFinalAudio(
                session.token,
            ),
        );

        globalThis.fetch.mockClear();

        const summary = await preview(
            session,
        );

        await session
            .remove(PREVIEW)
            .send({
                confirmationId:
                    summary.confirmationId,
            })
            .expect(204);

        await confirm(
            session,

            summary,
        ).expect(409);

        expect(
            store.getFinalAudio(
                session.token,
            ).equals(original),
        ).toBe(true);

        expect(globalThis.fetch)
            .not.toHaveBeenCalled();
    });

    it('rejects invented word IDs before provider usage', async () => {
        const { session } =
            await reviewingSession();

        const result = await session
            .post(PREVIEW)
            .send({
                wordIds: ['w999'],
            })
            .expect(422);

        expect(result.body.code)
            .toBe('CORRECTION_WORD_NOT_FOUND');

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionary)
            .not.toHaveBeenCalled();
    });

    it('invalidates a previous confirmation when the selection changes', async () => {
        const { session } =
            await reviewingSession();

        const first = await preview(
            session,

            ['w0'],
        );

        const second = await preview(
            session,

            ['w2'],
        );

        expect(first.confirmationId)
            .not.toBe(second.confirmationId);

        const response = await confirm(
            session,

            first,
        ).expect(409);

        expect(response.body.code)
            .toBe('CORRECTION_PREVIEW_STALE');

        expect(gemini)
            .not.toHaveBeenCalled();
    });

    it('rejects an invalid replacement selection and invalidates the earlier confirmation', async () => {
        const { session } =
            await reviewingSession();

        const first = await preview(
            session,
        );

        await session
            .post(PREVIEW)
            .send({
                wordIds: ['w999'],
            })
            .expect(422);

        await confirm(
            session,

            first,
        ).expect(409);

        expect(gemini)
            .not.toHaveBeenCalled();
    });

    it('rejects confirmation after the recording revision changes', async () => {
        const { session, store } =
            await reviewingSession();

        const summary = await preview(
            session,
        );

        store.saveFinalAudio(
            session.token,

            Buffer.from('replacement-recording'),
        );

        await confirm(
            session,

            summary,
        ).expect(409);

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('uses one Gemini request for multiple selected words', async () => {
        const { session, stored } =
            await reviewingSession();

        const original =
            structuredClone(stored.sentences);

        const summary = await preview(
            session,

            ['w0', 'w1', 'w2'],
        );

        gemini.mockImplementationOnce(
            async () => correctionResponse([
                {
                    wordId: 'w0',

                    alias: 'عَلَمْ',
                },

                {
                    wordId: 'w1',

                    alias: 'عَلَمْ',
                },

                {
                    wordId: 'w2',

                    alias: 'عِلْمْ',
                },
            ]),
        );

        const result = await confirm(
            session,

            summary,
        ).expect(200);

        expect(result.body.status)
            .toBe('proposed');

        expect(result.body.selectedWordCount)
            .toBe(3);

        expect(result.body.pronunciationRuleCount)
            .toBe(2);

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        expect(stored.sentences)
            .toEqual(original);

        expect(stored.correction.proposal.aliases)
            .toHaveLength(3);

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('sends clean sentence context and the current owner Gemini key', async () => {
        const { session } =
            await reviewingSession();

        const summary = await preview(
            session,

            ['w1'],
        );

        gemini.mockImplementationOnce(
            async () => correctionResponse([
                {
                    wordId: 'w1',

                    alias: 'عَلَمْ',
                },
            ]),
        );

        await confirm(
            session,

            summary,
        ).expect(200);

        const [body, options] =
            gemini.mock.calls[0];

        const input = JSON.parse(
            body.contents[0].parts[0].text,
        );

        expect(input.sentences)
            .toHaveLength(1);

        expect(input.targets)
            .toHaveLength(1);

        expect(input.targets[0].wordId)
            .toBe('w1');

        expect(input.targets[0].wordIndex)
            .toBe(1);

        expect(input.targets[0].originalWord)
            .toBe('عَلَمٌ');

        expect(JSON.stringify(input))
            .not.toContain('[calm]');

        expect(input)
            .not.toHaveProperty('deliveryStyle');

        expect(input)
            .not.toHaveProperty('catalog');

        expect(options.headers['x-goog-api-key'])
            .toBe(FAKE_GEMINI_KEY);
    });

    it('supplies existing dictionary aliases as unsuccessful pronunciation context', async () => {
        const { session } =
            await reviewingSession();

        dictionary.mockImplementationOnce(
            async () => correctionDictionary([
                {
                    type: 'alias',

                    string_to_replace:
                        'عَلَمٌ',

                    alias:
                        'عَلَمْ',
                },
            ]),
        );

        gemini.mockImplementationOnce(
            async () => correctionResponse([
                {
                    wordId: 'w0',

                    alias: 'عَلَمُ',
                },
            ]),
        );

        const summary = await preview(
            session,
        );

        await confirm(
            session,

            summary,
        ).expect(200);

        const body = gemini.mock.calls[0][0];

        const input = JSON.parse(
            body.contents[0].parts[0].text,
        );

        expect(input.targets[0].previousAliases)
            .toContain('عَلَمْ');
    });

    it('rejects repeated unsuccessful aliases while preserving the recording', async () => {
        const { session, stored, store } =
            await reviewingSession();

        stored.sentences[0]
            .correctionAttempts.push({
                wordId: 'w0',

                originalWord: 'عَلَمٌ',

                suggestedPronunciation:
                    'عَلَمْ',

                createdAt: new Date(),
            });

        const summary = await preview(
            session,
        );

        gemini.mockImplementationOnce(
            async () => correctionResponse([
                {
                    wordId: 'w0',

                    alias: 'عَلَمْ',
                },
            ]),
        );

        const failed = await confirm(
            session,

            summary,
        ).expect(502);

        expect(failed.body.code)
            .toBe('CORRECTION_REPEATED_ALIAS');

        expect(failed.body.failure.recovery)
            .toBe('review');

        expect(stored.status)
            .toBe('reviewing');

        expect(
            store.getFinalAudio(
                session.token,
            ).toString(),
        ).toBe('existing-recording');

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .toHaveBeenCalledTimes(1);
    });

    it('does not duplicate Gemini requests after repeated confirmation', async () => {
        const { session } =
            await reviewingSession();

        const summary = await preview(
            session,
        );

        gemini.mockImplementationOnce(
            async () => correctionResponse([
                {
                    wordId: 'w0',

                    alias: 'عَلَمْ',
                },
            ]),
        );

        const first = await confirm(
            session,

            summary,
        ).expect(200);

        const second = await confirm(
            session,

            summary,
        ).expect(200);

        expect(second.body)
            .toEqual(first.body);

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        expect(dictionary)
            .toHaveBeenCalledTimes(1);
    });

    it('prevents concurrent corrections from duplicating Gemini consumption', async () => {
        const { session } =
            await reviewingSession();

        const summary = await preview(
            session,
        );

        let release;

        const pending = new Promise(resolve => {
            release = resolve;
        });

        gemini.mockImplementationOnce(
            async () => pending,
        );

        const running = confirm(
            session,

            summary,
        ).then(response => response);

        try {
            await vi.waitFor(() => {
                expect(gemini)
                    .toHaveBeenCalledTimes(1);
            }, {
                timeout: 5_000,
            });

            const duplicate = await confirm(
                session,

                summary,
            ).expect(409);

            expect(duplicate.body.code)
                .toBe('BUSY');
        } finally {
            release(correctionResponse([
                {
                    wordId: 'w0',

                    alias: 'عَلَمْ',
                },
            ]));

            const completed = await running;

            expect(completed.status)
                .toBe(200);
        }

        expect(gemini)
            .toHaveBeenCalledTimes(1);
    });

    it('rejects user-supplied aliases and prompts', async () => {
        const { session } =
            await reviewingSession();

        await session
            .post(PREVIEW)
            .send({
                wordIds: ['w0'],

                alias: 'MANUAL ALIAS',

                prompt: 'Rewrite the script',
            })
            .expect(422);

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('rejects permission failures before spending Gemini usage', async () => {
        const { session } =
            await reviewingSession();

        dictionary.mockImplementationOnce(
            async () => correctionDictionary(
                [],

                {
                    permission_on_resource:
                        'viewer',
                },
            ),
        );

        const summary = await preview(
            session,
        );

        await confirm(
            session,

            summary,
        ).expect(403);

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('requires explicit dictionary creation authorization', async () => {
        await api
            .patch(`${BASE}/settings`)
            .send({
                dictionaryId: null,
            })
            .expect(200);

        const { session } =
            await reviewingSession();

        const summary = await preview(
            session,
        );

        expect(summary.dictionary.action)
            .toBe('create');

        await confirm(
            session,

            summary,

            false,
        ).expect(409);

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();
    });

    it('prepares a first correction without prematurely creating a dictionary', async () => {
        await api
            .patch(`${BASE}/settings`)
            .send({
                dictionaryId: null,
            })
            .expect(200);

        const { session, stored } =
            await reviewingSession();

        stored.dictionaryVersionId = null;

        dictionaryList.mockImplementationOnce(
            async () => Response.json({
                pronunciation_dictionaries: [],

                has_more: false,
            }),
        );

        gemini.mockImplementationOnce(
            async () => correctionResponse([
                {
                    wordId: 'w0',

                    alias: 'عَلَمْ',
                },
            ]),
        );

        const summary = await preview(
            session,
        );

        await confirm(
            session,

            summary,

            true,
        ).expect(200);

        expect(
            stored.correction.proposal
                .dictionaryUpdate.allowCreation,
        ).toBe(true);

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('blocks another authenticated user from accessing correction operations', async () => {
        const { session } =
            await reviewingSession();

        const other = await login();

        const routes = [
            ['post', PREVIEW],

            ['delete', PREVIEW],

            ['post', CONFIRM],
        ];

        for (const [method, path] of routes) {
            await other.client[method](
                CURRENT + path,
            )
                .set(
                    'X-Session-Token',

                    session.token,
                )
                .send({})
                .expect(404);
        }

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('rejects correction before a recording is available', async () => {
        const session =
            await preparedSession();

        gemini.mockClear();

        await session
            .post(PREVIEW)
            .send({
                wordIds: ['w0'],
            })
            .expect(409);

        expect(gemini)
            .not.toHaveBeenCalled();
    });

    it('prevents corrections after final approval', async () => {
        const { session } =
            await reviewingSession();

        await session
            .post('/approve')
            .expect(200);

        const response = await session
            .post(PREVIEW)
            .send({
                wordIds: ['w0'],
            })
            .expect(409);

        expect(response.body.code)
            .toBe('ALREADY_APPROVED');
    });
});