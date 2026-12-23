import {
    describe,
    it,
    expect,
    vi,
    beforeEach,
    afterEach,
} from 'vitest';

import {
    api,
    BASE,
    CURRENT,
    login,
    preparedSession,
    gemini,
    tts,
    dictionaryWrite,
    dictionaryCreate,
    audioResponse,
    providerError,
    parseAudio,
    dictionary,
    dictionaryList,
    correctionDictionary,
    correctionResponse,
} from '../helpers/app.mjs';

import {
    seedRecording,
    proposeCorrection,
} from '../helpers/regeneration.mjs';

const APPLY = '/corrections/apply';

let merger;

let mergeSpy;

beforeEach(async () => {
    merger = await import(
        '../../src/modules/audio/merge-mp3.ts'
    );

    mergeSpy = vi
        .spyOn(merger, 'mergeMp3')
        .mockImplementation(
            async clips => Buffer.concat(clips),
        );
});

afterEach(() => {
    mergeSpy?.mockRestore();
});

describe('Selective audio regeneration', () => {
    it('uses a manual alias for all selected occurrences without repeating Gemini', async () => {
        const { session, stored } = await seedRecording(3);
        const reference = await proposeCorrection(session, stored, ['w0', 'w5']);
        const body = { ...reference, edits: [{ wordId: 'w5', alias: 'Aalam' }] };

        await session.post(APPLY).send(body).expect(200);
        await session.post(APPLY).send(body).expect(200);

        expect(gemini).toHaveBeenCalledTimes(1);
        expect(dictionaryWrite).toHaveBeenCalledTimes(1);
        expect(dictionaryWrite.mock.calls[0][0].rules).toEqual([
            expect.objectContaining({ string_to_replace: 'عَلَمٌ', alias: 'Aalam' }),
        ]);
        expect(tts).toHaveBeenCalledTimes(2);
        for (const sentence of stored.sentences.slice(0, 2)) {
            expect(sentence.correctionAttempts.at(-1).suggestedPronunciation).toBe('Aalam');
            expect(sentence.originalText).toContain('عَلَمٌ');
        }
    });

    it('rejects invalid edits before writes and keeps the proposal available', async () => {
        const { session, stored } = await seedRecording();
        const reference = await proposeCorrection(session, stored, ['w0']);
        const edited = { wordId: 'w0', alias: 'Aalam' };
        for (const edits of [
            [{ ...edited, wordId: 'w1' }],
            [{ ...edited, originalWord: 'تغيير' }],
            [{ ...edited, alias: 'عَلَمٌ' }],
            [{ ...edited, alias: '[pause]' }],
            [{ wordId: 'w0', waqf: 'Aalam', wasl: 'Aalamun' }],
            [edited, edited],
        ]) {
            await session.post(APPLY).send({ ...reference, edits }).expect(422);
        }
        expect(dictionaryWrite).not.toHaveBeenCalled();
        expect(tts).not.toHaveBeenCalled();
        expect(stored.audioRevision).toBe(1);
        await session.post(APPLY).send({ ...reference, edits: [edited] }).expect(200);
        expect(gemini).toHaveBeenCalledTimes(1);
    });

    it('uses the edited connected reading and saves both contextual variants', async () => {
        const { session, stored } = await seedRecording();
        const preview = await session.post('/corrections/preview').send({ wordIds: ['w0'] }).expect(200);
        const { confirmationId, audioRevision } = preview.body;
        const reference = { confirmationId, audioRevision };
        gemini.mockImplementationOnce(async () => correctionResponse([
            { wordId: 'w0', waqf: 'Alam', wasl: 'Alamun' },
        ]));
        await session.post('/corrections/confirm').send(reference).expect(200);
        const edit = { wordId: 'w0', waqf: 'Aalam', wasl: 'Aalamun' };
        await session.post(APPLY).send({ ...reference, edits: [edit] }).expect(200);
        expect(tts.mock.calls[0][0].text).toContain('Aalamun');
        expect([...stored.speechConfig.contextualPronunciations.values()]).toEqual([
            expect.objectContaining({ waqf: edit.waqf, wasl: edit.wasl }),
        ]);
        expect(dictionaryWrite).not.toHaveBeenCalled();
        expect(gemini).toHaveBeenCalledTimes(1);
    });

    it('generates ten initial sentences with exactly ten synthesis requests', async () => {
        const session = await preparedSession(
            Array(10)
                .fill('الْحَمْدُ لِلَّهِ.')
                .join('\n'),
        );

        let calls = 0;

        tts.mockImplementation(
            async () => {
                calls++;

                return audioResponse(
                    Buffer.from(`audio-${calls}`),

                    `request-${calls}`,
                );
            },
        );

        await session
            .post('/audio')
            .expect(200);

        expect(tts)
            .toHaveBeenCalledTimes(10);
    });

    it.each([
        {
            name: 'one word in twenty sentences',
            count: 20,
            ids: ['w0'],
            expected: 1,
        },
        {
            name: 'five words in one sentence',
            count: 3,
            ids: [
                'w0',
                'w1',
                'w2',
                'w3',
                'w4',
            ],
            expected: 1,
        },
        {
            name: 'five words across two sentences',
            count: 3,
            ids: [
                'w0',
                'w1',
                'w2',
                'w8',
                'w9',
            ],
            expected: 2,
        },
        {
            name: 'five words across three sentences',
            count: 3,
            ids: [
                'w0',
                'w1',
                'w7',
                'w8',
                'w14',
            ],
            expected: 3,
        },
        {
            name: 'five words across two of eighteen sentences',

            count: 18,

            ids: [
                'w0',
                'w1',
                'w2',
                'w8',
                'w9',
            ],

            expected: 2,
        },
    ])(
        'regenerates only affected clips for $name',

        async ({ count, ids, expected }) => {
            const {
                session,
                stored,
                store,
            } = await seedRecording(count);

            const originals =
                stored.sentences.map(
                    sentence =>
                        Buffer.from(
                            store.getSentenceAudio(
                                session.token,
                                sentence.id,
                            ),
                        ),
                );

            const body =
                await proposeCorrection(
                    session,
                    stored,
                    ids,
                );

            const response = await session
                .post(APPLY)
                .send(body)
                .expect(200);

            expect(response.body.audioRevision)
                .toBe(2);

            expect(response.body.status)
                .toBe('reviewing');

            expect(
                response.body.regeneratedSentences,
            ).toBe(expected);

            expect(tts)
                .toHaveBeenCalledTimes(expected);

            expect(dictionaryWrite)
                .toHaveBeenCalledTimes(1);

            expect(gemini)
                .toHaveBeenCalledTimes(1);

            for (const sentence of stored.sentences) {
                const audio =
                    store.getSentenceAudio(
                        session.token,
                        sentence.id,
                    );

                const affected =
                    response.body
                        .affectedSentenceIds
                        .includes(sentence.id);

                if (affected) {
                    expect(
                        audio.equals(
                            originals[sentence.index],
                        ),
                    ).toBe(false);
                } else {
                    expect(
                        audio.equals(
                            originals[sentence.index],
                        ),
                    ).toBe(true);

                    expect(sentence.requestId)
                        .toBe(
                            `original-${sentence.index}`,
                        );
                }
            }

            for (const [payload] of tts.mock.calls) {
                expect(
                    payload
                        .pronunciation_dictionary_locators,
                ).toEqual([
                    {
                        pronunciation_dictionary_id:
                            'dictionary-test',

                        version_id:
                            'version-2',
                    },
                ]);
            }
        },
    );

    it('does not charge twice for repeated application of a completed correction', async () => {
        const {
            session,
            stored,
        } = await seedRecording();

        const body = await proposeCorrection(
            session,
            stored,
            ['w0'],
        );

        const first = await session
            .post(APPLY)
            .send(body)
            .expect(200);

        const repeated = await session
            .post(APPLY)
            .send(body)
            .expect(200);

        expect(repeated.body.audioRevision)
            .toBe(first.body.audioRevision);

        expect(tts)
            .toHaveBeenCalledTimes(1);

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);

        expect(gemini)
            .toHaveBeenCalledTimes(1);
    });

    it('preserves the old recording when a later corrected sentence times out', async () => {
        const {
            session,
            stored,
            store,
        } = await seedRecording(7);

        const body = await proposeCorrection(
            session,
            stored,
            ['w0', 'w31'],
        );

        tts.mockImplementationOnce(
            async () =>
                audioResponse(
                    Buffer.from('new-first'),
                    'new-first-request',
                ),
        );

        tts.mockImplementationOnce(
            async () =>
                providerError(
                    504,
                    'timeout',
                ),
        );

        const failed = await session
            .post(APPLY)
            .send(body)
            .expect(504);

        expect(failed.body.failure.step)
            .toBe('audio_regeneration');

        expect(failed.body.failure.sentenceId)
            .toBe('s6');

        expect(stored.audioRevision)
            .toBe(1);

        expect(
            store.getSentenceAudio(
                session.token,
                's0',
            ).toString(),
        ).toBe('original-audio-0');

        const oldRecording = await session
            .get('/audio')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(oldRecording.body.toString())
            .toBe('original-recording');

        await session
            .post('/retry')
            .send({
                failureId:
                    failed.body.failure.id,
            })
            .expect(409);

        expect(tts)
            .toHaveBeenCalledTimes(2);

        tts.mockImplementationOnce(
            async () =>
                audioResponse(
                    Buffer.from('new-seventh'),

                    'new-seventh-request',
                ),
        );

        const recovered = await session
            .post('/retry')
            .send({
                failureId:
                    failed.body.failure.id,

                usageChecked: true,
            })
            .expect(200);

        expect(recovered.body.audioRevision)
            .toBe(2);

        expect(tts)
            .toHaveBeenCalledTimes(3);

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        expect(
            store.getSentenceAudio(
                session.token,
                's0',
            ).toString(),
        ).toBe('new-first');

        expect(
            store.getSentenceAudio(
                session.token,
                's6',
            ).toString(),
        ).toBe('new-seventh');
    });

    it('retries a failed merge without repeating paid work', async () => {
        const {
            session,
            stored,
            store,
        } = await seedRecording();

        const body = await proposeCorrection(
            session,
            stored,
            ['w0', 'w6'],
        );

        const { AppError } = await import(
            '../../src/shared/errors/app-error.ts'
        );

        mergeSpy.mockRejectedValueOnce(
            new AppError('MERGE_FAILED'),
        );

        const failed = await session
            .post(APPLY)
            .send(body)
            .expect(500);

        expect(failed.body.failure.step)
            .toBe('audio_merging');

        expect(
            store.getFinalAudio(
                session.token,
            ).toString(),
        ).toBe('original-recording');

        expect(stored.audioRevision)
            .toBe(1);

        expect(tts)
            .toHaveBeenCalledTimes(2);

        await session
            .post('/retry')
            .send({
                failureId:
                    failed.body.failure.id,
            })
            .expect(200);

        expect(tts)
            .toHaveBeenCalledTimes(2);

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        expect(stored.audioRevision)
            .toBe(2);

        expect(mergeSpy)
            .toHaveBeenCalledTimes(2);
    });

    it('uses the corrected previous request when stitching adjacent sentences', async () => {
        const {
            session,
            stored,
        } = await seedRecording();

        const body = await proposeCorrection(
            session,
            stored,
            ['w0', 'w6'],
        );

        await session
            .post(APPLY)
            .send(body)
            .expect(200);

        expect(
            tts.mock.calls[1][0]
                .previous_request_ids,
        ).toEqual([
            'corrected-request-1',
        ]);
    });

    it('rejects a stale audio revision before dictionary or TTS calls', async () => {
        const {
            session,
            stored,
        } = await seedRecording();

        const body = await proposeCorrection(
            session,
            stored,
            ['w0'],
        );

        await session
            .post(APPLY)
            .send({
                ...body,
                audioRevision: 99,
            })
            .expect(409);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('rejects changed settings before writing dictionary changes', async () => {
        const {
            session,
            stored,
        } = await seedRecording();

        const body = await proposeCorrection(
            session,
            stored,
            ['w0'],
        );

        await api
            .patch(`${BASE}/settings`)
            .send({
                selectedVoiceId:
                    'another-voice',
            })
            .expect(200);

        await session
            .post(APPLY)
            .send(body)
            .expect(409);

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('requires a fresh approval for the corrected recording', async () => {
        const {
            session,
            stored,
        } = await seedRecording();

        const body = await proposeCorrection(
            session,
            stored,
            ['w0'],
        );

        await session
            .post(APPLY)
            .send(body)
            .expect(200);

        await session
            .get('/download')
            .expect(409);

        await session
            .post('/approve')
            .send({
                audioRevision: 1,
            })
            .expect(409);

        await session
            .post('/approve')
            .send({
                audioRevision: 2,
            })
            .expect(200);

        await session
            .get('/download')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);
    });

    it('rejects another user before contacting any paid provider', async () => {
        const {
            session,
            stored,
        } = await seedRecording();

        const body = await proposeCorrection(
            session,
            stored,
            ['w0'],
        );

        const other = await login();

        globalThis.fetch.mockClear();

        await other.client
            .post(CURRENT + APPLY)
            .set(
                'X-Session-Token',
                session.token,
            )
            .send(body)
            .expect(404);

        expect(globalThis.fetch)
            .not.toHaveBeenCalled();

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();
    });

    it('rejects client-supplied sentence IDs and provider identifiers', async () => {
        const {
            session,
            stored,
        } = await seedRecording();

        const body = await proposeCorrection(
            session,
            stored,
            ['w0'],
        );

        await session
            .post(APPLY)
            .send({
                ...body,

                sentenceIds: ['s0', 's1'],

                dictionaryId: 'injected',
            })
            .expect(422);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('creates the first dictionary only after explicit confirmation', async () => {
        await api
            .patch(`${BASE}/settings`)
            .send({
                dictionaryId: null,
            })
            .expect(200);

        const {
            session,
            stored,
        } = await seedRecording(2);

        stored.dictionaryVersionId = null;

        stored.speechConfig = Object.freeze({
            ...stored.speechConfig,

            dictionaryId: null,

            dictionaryVersionId: null,
        });

        dictionaryList.mockImplementation(
            async () => Response.json({
                pronunciation_dictionaries: [],

                has_more: false,
            }),
        );

        const preview = await session
            .post('/corrections/preview')
            .send({
                wordIds: ['w0'],
            })
            .expect(200);

        const input = {
            confirmationId:
                preview.body.confirmationId,

            audioRevision:
                preview.body.audioRevision,
        };

        const denied = await session
            .post('/corrections/confirm')
            .send(input)
            .expect(409);

        expect(denied.body.code)
            .toBe(
                'DICTIONARY_CREATION_CONFIRMATION',
            );

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();

        gemini.mockImplementationOnce(
            async () =>
                correctionResponse([
                    {
                        wordId: 'w0',

                        alias: 'عَلَمْ',
                    },
                ]),
        );

        await session
            .post('/corrections/confirm')
            .send({
                ...input,

                allowDictionaryCreation: true,
            })
            .expect(200);

        let createdRules = [];

        dictionaryCreate.mockImplementationOnce(
            async body => {
                createdRules = body.rules;

                return Response.json({
                    id: 'new-dictionary',

                    name: 'Arabic Narration',

                    version_id: 'new-version',

                    version_rules_num:
                        createdRules.length,

                    permission_on_resource:
                        'admin',
                });
            },
        );

        dictionary.mockImplementation(
            async () =>
                correctionDictionary(
                    createdRules,

                    {
                        id: 'new-dictionary',

                        name: 'Arabic Narration',

                        latest_version_id:
                            'new-version',
                    },
                ),
        );

        await session
            .post(APPLY)
            .send(input)
            .expect(200);

        expect(dictionaryCreate)
            .toHaveBeenCalledTimes(1);

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(tts)
            .toHaveBeenCalledTimes(1);

        expect(
            tts.mock.calls[0][0]
                .pronunciation_dictionary_locators,
        ).toEqual([
            {
                pronunciation_dictionary_id:
                    'new-dictionary',

                version_id:
                    'new-version',
            },
        ]);
    });

    it('allows discarding a failed regeneration while preserving the previous recording', async () => {
        const {
            session,
            stored,
            store,
        } = await seedRecording();

        const body = await proposeCorrection(
            session,
            stored,
            ['w0'],
        );

        tts.mockImplementationOnce(
            async () =>
                providerError(
                    504,
                    'timeout',
                ),
        );

        const failed = await session
            .post(APPLY)
            .send(body)
            .expect(504);

        await session
            .remove('/corrections/preview')
            .send({
                confirmationId:
                    body.confirmationId,
            })
            .expect(204);

        expect(stored.status)
            .toBe('reviewing');

        expect(stored.failure)
            .toBeNull();

        expect(stored.correction)
            .toBeUndefined();

        expect(stored.audioRevision)
            .toBe(1);

        expect(
            store.getFinalAudio(
                session.token,
            ).toString(),
        ).toBe('original-recording');

        await session
            .post('/retry')
            .send({
                failureId:
                    failed.body.failure.id,

                usageChecked: true,
            })
            .expect(409);

        expect(tts)
            .toHaveBeenCalledTimes(1);

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);
    });

    it('applies contextual corrections without writing conflicting ElevenLabs rules', async () => {
        const {
            session,
            stored,
        } = await seedRecording(3);

        const preview = await session
            .post('/corrections/preview')
            .send({
                wordIds: ['w0'],
            })
            .expect(200);

        gemini.mockImplementationOnce(
            async () => correctionResponse([
                {
                    wordId: 'w0',

                    waqf: 'Alam',

                    wasl: 'Alamun',
                },
            ]),
        );

        const input = {
            confirmationId:
                preview.body.confirmationId,

            audioRevision:
                preview.body.audioRevision,
        };

        const proposal = await session
            .post('/corrections/confirm')
            .send(input)
            .expect(200);

        expect(proposal.body.corrections[0])
            .toMatchObject({
                wordId: 'w0',

                type: 'contextual',

                waqf: 'Alam',

                wasl: 'Alamun',
            });

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        const result = await session
            .post('/corrections/apply')
            .send(input)
            .expect(200);

        expect(result.body.regeneratedSentences)
            .toBe(1);

        expect(result.body.unchangedSentences)
            .toBe(2);

        expect(tts)
            .toHaveBeenCalledTimes(1);

        expect(tts.mock.calls[0][0].text)
            .toContain('Alamun');

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();

        expect(stored.sentences[0].originalText)
            .toContain('عَلَمٌ');

        expect(stored.speechConfig.contextualPronunciations.size)
            .toBe(1);

        expect(stored.audioRevision)
            .toBe(2);
    });
});