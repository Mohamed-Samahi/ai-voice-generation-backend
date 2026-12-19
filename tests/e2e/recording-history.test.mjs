import {
    describe,
    it,
    expect,
    beforeAll,
    vi,
} from 'vitest';

import {
    execFileSync,
} from 'node:child_process';

import {
    api,
    db,
    BASE,
    currentUserId,
    login,
    preparedSession,
    tts,
    gemini,
    dictionaryWrite,
    dictionaryCreate,
    historyList,
    historyAudio,
    audioResponse,
    correctionResponse,
    providerError,
    parseAudio,
} from '../helpers/app.mjs';

import {
    mockMutableDictionary,
} from '../helpers/regeneration.mjs';

import {
    createHash,
} from 'node:crypto';

import {
    fileURLToPath,
} from 'node:url';

const RECORDINGS =
    `${BASE}/recordings`;

const tones = new Map();

beforeAll(() => {
    for (const frequency of [
        330,
        440,
        550,
        660,
        770,
    ]) {
        const audio = execFileSync(
            'ffmpeg',

            [
                '-hide_banner',

                '-loglevel', 'error',

                '-f', 'lavfi',

                '-i',
                `sine=frequency=${frequency}:duration=0.3`,

                '-ar', '44100',

                '-ac', '1',

                '-c:a', 'libmp3lame',

                '-b:a', '128k',

                '-f', 'mp3',

                'pipe:1',
            ],
        );

        tones.set(frequency, audio);
    }
});

async function insertHistoryFixture() {
    const recording = {
        _id: crypto.randomUUID(),

        ownerId: currentUserId,

        title: 'تسجيل محفوظ',

        createdAt: new Date(),

        historyItemIds: [
            'history-1',
            'history-2',
        ],
    };

    await db.collection('recordings')
        .insertOne(recording);

    return recording;
}

describe('Complete correction and history workflow', () => {
    it('reconstructs exactly the approved corrected recording after the original session is deleted', async () => {
        const session = await preparedSession(
            'عَلَمٌ.\nخَبَرٌ.\nكِتَابٌ.',
        );

        const frequencies = [
            330,
            440,
            550,
            660,
            770,
        ];

        let requestNumber = 0;

        tts.mockImplementation(
            async () => {
                const frequency =
                    frequencies[requestNumber];

                requestNumber++;

                return audioResponse(
                    tones.get(frequency),

                    `request-${requestNumber}`,
                );
            },
        );

        await session
            .post('/audio')
            .expect(200);

        expect(tts)
            .toHaveBeenCalledTimes(3);

        const originalSecond = await session
            .get('/audio/s1')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        mockMutableDictionary();

        gemini.mockImplementationOnce(
            async () =>
                correctionResponse([
                    {
                        wordId: 'w0',
                        alias: 'عَلَمْ',
                    },
                    {
                        wordId: 'w2',
                        alias: 'كِتَابْ',
                    },
                ]),
        );

        const preview = await session
            .post('/corrections/preview')
            .send({
                wordIds: [
                    'w0',
                    'w2',
                ],
            })
            .expect(200);

        const input = {
            confirmationId:
                preview.body.confirmationId,

            audioRevision:
                preview.body.audioRevision,
        };

        await session
            .post('/corrections/confirm')
            .send(input)
            .expect(200);

        const applied = await session
            .post('/corrections/apply')
            .send(input)
            .expect(200);

        expect(applied.body.audioRevision)
            .toBe(2);

        expect(
            applied.body.affectedSentenceIds,
        ).toEqual([
            's0',
            's2',
        ]);

        expect(tts)
            .toHaveBeenCalledTimes(5);

        expect(dictionaryWrite)
            .toHaveBeenCalledTimes(1);

        const preservedSecond = await session
            .get('/audio/s1')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(
            preservedSecond.body.equals(
                originalSecond.body,
            ),
        ).toBe(true);

        const corrected = await session
            .get('/audio')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        const { mergeMp3 } = await import(
            '../../src/modules/audio/merge-mp3.ts'
        );

        const expected = await mergeMp3(
            [
                tones.get(660),
                tones.get(440),
                tones.get(770),
            ],

            5 * 1024 * 1024,

            new AbortController().signal,
        );

        expect(
            corrected.body.equals(expected),
        ).toBe(true);

        historyList.mockImplementationOnce(
            async () => Response.json({
                history: [
                    {
                        history_item_id:
                            'history-5',

                        request_id:
                            'request-5',

                        source: 'TTS',
                    },
                    {
                        history_item_id:
                            'history-3',

                        request_id:
                            'request-3',

                        source: 'TTS',
                    },
                    {
                        history_item_id:
                            'history-4',

                        request_id:
                            'request-4',

                        source: 'TTS',
                    },
                ],

                has_more: true,

                last_history_item_id:
                    'history-4',
            }),
        );

        historyList.mockImplementationOnce(
            async url => {
                expect(
                    url.searchParams.get(
                        'start_after_history_item_id',
                    ),
                ).toBe('history-4');

                return Response.json({
                    history: [
                        {
                            history_item_id:
                                'history-2',

                            request_id:
                                'request-2',

                            source: 'TTS',
                        },
                        {
                            history_item_id:
                                'history-1',

                            request_id:
                                'request-1',

                            source: 'TTS',
                        },
                    ],

                    has_more: false,
                });
            },
        );

        const approval = await session
            .post('/approve')
            .send({
                title: 'التسجيل المصحح',

                audioRevision: 2,
            })
            .expect(200);

        expect(approval.body.history.status)
            .toBe('saved');

        const recordingId =
            approval.body.history.recordingId;

        const saved = await db
            .collection('recordings')
            .findOne({
                _id: recordingId,
            });

        expect(saved.historyItemIds)
            .toEqual([
                'history-4',
                'history-2',
                'history-5',
            ]);

        await session
            .remove()
            .expect(204);

        await session
            .get('/audio')
            .expect(404);

        // Reauthenticate with the same Google
        // identity using a new browser session.
        const returning =
            await login(currentUserId);

        const client = returning.client;

        // Start an independent Node.js process to prove
        // that recorded metadata survives application restart.
        const independentUser = await login();

        const helperPath = fileURLToPath(
            new URL(
                '../helpers/restart-playback.mjs',
                import.meta.url,
            ),
        );

        const expectedDigest = createHash('sha256')
            .update(corrected.body)
            .digest('hex');

        const restartResult = execFileSync(
            process.execPath,

            [helperPath],

            {
                encoding: 'utf8',

                timeout: 30_000,

                maxBuffer: 1024 * 1024,

                env: {
                    ...process.env,

                    NODE_ENV: 'test',

                    LOG_LEVEL: 'error',
                },

                input: JSON.stringify({
                    recordingId,

                    sessionToken:
                        session.token,

                    cookie:
                        returning.cookie,

                    otherCookie:
                        independentUser.cookie,

                    expectedDigest,

                    expectedOrder: [
                        'history-4',
                        'history-2',
                        'history-5',
                    ],

                    clips: [
                        [
                            'history-4',

                            tones.get(660)
                                .toString('base64'),
                        ],
                        [
                            'history-2',

                            tones.get(440)
                                .toString('base64'),
                        ],
                        [
                            'history-5',

                            tones.get(770)
                                .toString('base64'),
                        ],
                    ],
                }),
            },
        );

        expect(restartResult)
            .toContain('RESTART_PLAYBACK_PASSED');

        gemini.mockClear();

        tts.mockClear();

        dictionaryWrite.mockClear();

        dictionaryCreate.mockClear();

        historyList.mockClear();

        const historyClips = new Map([
            ['history-4', tones.get(660)],

            ['history-2', tones.get(440)],

            ['history-5', tones.get(770)],
        ]);

        historyAudio.mockImplementation(
            async url => {
                const id =
                    url.pathname.split('/')[3];

                const audio =
                    historyClips.get(id);

                if (!audio) {
                    return providerError(
                        404,

                        'history_item_not_found',
                    );
                }

                return new Response(audio, {
                    headers: {
                        'Content-Type':
                            'audio/mpeg',
                    },
                });
            },
        );

        const list = await client
            .get(RECORDINGS)
            .expect(200);

        expect(list.body.items)
            .toHaveLength(1);

        expect(list.body.items[0].id)
            .toBe(recordingId);

        expect(historyList)
            .not.toHaveBeenCalled();

        const endpoint =
            `${RECORDINGS}/${recordingId}`;

        const [playback, simultaneousRange] =
            await Promise.all([
                client
                    .get(`${endpoint}/audio`)
                    .buffer(true)
                    .parse(parseAudio)
                    .expect(200),

                client
                    .get(`${endpoint}/audio`)
                    .set(
                        'Range',
                        'bytes=0-99',
                    )
                    .buffer(true)
                    .parse(parseAudio)
                    .expect(206),
            ]);

        expect(
            playback.body.equals(
                corrected.body,
            ),
        ).toBe(true);

        expect(
            simultaneousRange.body.equals(
                corrected.body.subarray(
                    0,
                    100,
                ),
            ),
        ).toBe(true);

        expect(historyAudio)
            .toHaveBeenCalledTimes(3);

        expect(
            historyAudio.mock.calls.map(
                ([url]) =>
                    url.pathname.split('/')[3],
            ),
        ).toEqual([
            'history-4',
            'history-2',
            'history-5',
        ]);

        const range = await client
            .get(`${endpoint}/audio`)
            .set('Range', 'bytes=100-199')
            .buffer(true)
            .parse(parseAudio)
            .expect(206);

        expect(range.body.length)
            .toBe(100);

        expect(
            range.body.equals(
                corrected.body.subarray(
                    100,
                    200,
                ),
            ),
        ).toBe(true);

        await client
            .get(`${endpoint}/audio`)
            .set(
                'Range',
                'bytes=99999999-999999999',
            )
            .expect(416);

        const download = await client
            .get(`${endpoint}/download`)
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(
            download.headers[
            'content-disposition'
            ],
        ).toContain('attachment');

        expect(
            download.body.equals(
                corrected.body,
            ),
        ).toBe(true);

        // Every range and download reused the
        // existing temporary reconstruction.
        expect(historyAudio)
            .toHaveBeenCalledTimes(3);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();
    }, 60_000);

    it('does not regenerate a missing provider clip during reconstruction', async () => {
        const recording =
            await insertHistoryFixture();

        historyAudio
            .mockImplementationOnce(
                async () =>
                    audioResponse(
                        tones.get(330),
                        'existing',
                    ),
            )
            .mockImplementationOnce(
                async () =>
                    providerError(
                        404,
                        'history_item_not_found',
                    ),
            );

        const response = await api
            .get(
                `${RECORDINGS}/${recording._id}/audio`,
            )
            .expect(410);

        expect(response.body.code)
            .toBe('HISTORY_CLIP_MISSING');

        expect(historyAudio)
            .toHaveBeenCalledTimes(2);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('allows recovery from a failed history merge without requesting synthesis', async () => {
        const recording =
            await insertHistoryFixture();

        historyAudio.mockImplementation(
            async () =>
                audioResponse(
                    tones.get(440),
                    'existing',
                ),
        );

        const merger = await import(
            '../../src/modules/audio/merge-mp3.ts'
        );

        const { AppError } = await import(
            '../../src/shared/errors/app-error.ts'
        );

        const spy = vi
            .spyOn(merger, 'mergeMp3')
            .mockRejectedValueOnce(
                new AppError('MERGE_FAILED'),
            );

        const endpoint =
            `${RECORDINGS}/${recording._id}/audio`;

        try {
            const failed = await api
                .get(endpoint)
                .expect(502);

            expect(failed.body.code)
                .toBe('HISTORY_MERGE_FAILED');
        } finally {
            spy.mockRestore();
        }

        const recovered = await api
            .get(endpoint)
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(recovered.body.length)
            .toBeGreaterThan(0);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    }, 30_000);
});