import {
    randomUUID,
} from 'node:crypto';

import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    api,
    db,
    BASE,
    login,
    currentUserId,
    historyList,
    historyAudio,
    gemini,
    tts,
    dictionaryWrite,
    providerError,
    parseAudio,
} from '../helpers/app.mjs';

import {
    seedRecording,
} from '../helpers/regeneration.mjs';

const RECORDINGS =
    `${BASE}/recordings`;

function mockHistory(count) {
    historyList.mockImplementation(
        async () => Response.json({
            history: Array.from(
                { length: count },

                (_, index) => ({
                    history_item_id:
                        `history-${index}`,

                    request_id:
                        `original-${index}`,

                    source: 'TTS',
                }),
            ).reverse(),

            has_more: false,
        }),
    );
}

async function insertRecording(
    title = 'تسجيل تجريبي',
    createdAt = new Date(),
) {
    const recording = {
        _id: randomUUID(),

        ownerId: currentUserId,

        title,

        createdAt,

        historyItemIds: [
            'history-0',
        ],
    };

    await db.collection('recordings')
        .insertOne(recording);

    return recording;
}

describe('Approved recording history', () => {
    it('saves metadata only and makes approval idempotent', async () => {
        const { session } =
            await seedRecording(3);

        mockHistory(3);

        const first = await session
            .post('/approve')
            .send({
                title: 'فضل الصدقة',

                audioRevision: 1,
            })
            .expect(200);

        expect(first.body.history.status)
            .toBe('saved');

        const repeated = await session
            .post('/approve')
            .send({
                title: 'عنوان آخر',

                audioRevision: 1,
            })
            .expect(200);

        expect(
            repeated.body.history.recordingId,
        ).toBe(
            first.body.history.recordingId,
        );

        expect(historyList)
            .toHaveBeenCalledTimes(1);

        const rows = await db
            .collection('recordings')
            .find({
                ownerId: currentUserId,
            })
            .toArray();

        expect(rows).toHaveLength(1);

        expect(Object.keys(rows[0]).sort())
            .toEqual([
                '_id',
                'createdAt',
                'historyItemIds',
                'ownerId',
                'title',
            ]);

        expect(rows[0].title)
            .toBe('فضل الصدقة');

        expect(rows[0].historyItemIds)
            .toEqual([
                'history-0',
                'history-1',
                'history-2',
            ]);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();
    });

    it('keeps approval and immediate download available when history permissions are missing', async () => {
        const { session } =
            await seedRecording(2);

        historyList.mockImplementationOnce(
            async () =>
                providerError(
                    403,
                    'missing_permissions',
                ),
        );

        const approval = await session
            .post('/approve')
            .expect(200);

        expect(approval.body.status)
            .toBe('approved');

        expect(approval.body.history.status)
            .toBe('failed');

        expect(approval.body.history.message)
            .toMatch(/\p{Script=Arabic}/u);

        const download = await session
            .get('/download')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(download.body.toString())
            .toBe('original-recording');

        expect(
            await db.collection('recordings')
                .countDocuments({
                    ownerId: currentUserId,
                }),
        ).toBe(0);

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('retries delayed history metadata without repeating synthesis', async () => {
        const {
            session,
            stored,
        } = await seedRecording(2);

        historyList.mockImplementationOnce(
            async () => Response.json({
                history: [
                    {
                        history_item_id:
                            'history-0',

                        request_id:
                            'original-0',
                    },
                ],

                has_more: false,
            }),
        );

        const first = await session
            .post('/approve')
            .expect(200);

        expect(first.body.history.status)
            .toBe('failed');

        expect(
            await db.collection('recordings')
                .countDocuments({}),
        ).toBe(0);

        // Simulate the metadata retry delay
        // expiring without slowing the test.
        stored.history.nextAttemptAt =
            Date.now() - 1;

        mockHistory(2);

        const retried = await session
            .post('/approve')
            .expect(200);

        expect(retried.body.history.status)
            .toBe('saved');

        expect(historyList)
            .toHaveBeenCalledTimes(2);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('bounds unsuccessful history-save attempts', async () => {
        const {
            session,
            stored,
        } = await seedRecording();

        for (let attempt = 0; attempt < 5; attempt++) {
            if (stored.history) {
                stored.history.nextAttemptAt =
                    Date.now() - 1;
            }

            await session
                .post('/approve')
                .expect(200);
        }

        expect(historyList)
            .toHaveBeenCalledTimes(3);

        expect(stored.history.status)
            .toBe('failed');

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('lists recordings newest first with cursor pagination and no provider requests', async () => {
        await insertRecording(
            'الأول',
            new Date('2026-01-01'),
        );

        await insertRecording(
            'الثاني',
            new Date('2026-01-02'),
        );

        await insertRecording(
            'الثالث',
            new Date('2026-01-03'),
        );

        globalThis.fetch.mockClear();

        const first = await api
            .get(RECORDINGS)
            .query({ limit: 2 })
            .expect(200);

        expect(
            first.body.items.map(
                item => item.title,
            ),
        ).toEqual([
            'الثالث',
            'الثاني',
        ]);

        expect(first.body.nextCursor)
            .toBeTruthy();

        const second = await api
            .get(RECORDINGS)
            .query({
                limit: 2,

                cursor:
                    first.body.nextCursor,
            })
            .expect(200);

        expect(second.body.items)
            .toHaveLength(1);

        expect(second.body.items[0].title)
            .toBe('الأول');

        expect(second.body.nextCursor)
            .toBeNull();

        expect(
            JSON.stringify(first.body),
        ).not.toContain('historyItemIds');

        expect(globalThis.fetch)
            .not.toHaveBeenCalled();
    });

    it('searches Arabic titles and treats regex characters literally', async () => {
        await insertRecording(
            'فضل الصدقة',
        );

        await insertRecording(
            'فضل الصلاة',
        );

        const result = await api
            .get(RECORDINGS)
            .query({
                search: 'الصدقة',
            })
            .expect(200);

        expect(result.body.items)
            .toHaveLength(1);

        const escaped = await api
            .get(RECORDINGS)
            .query({
                search: '.*',
            })
            .expect(200);

        expect(escaped.body.items)
            .toHaveLength(0);
    });

    it('rejects invalid pagination cursors', async () => {
        await api
            .get(RECORDINGS)
            .query({
                cursor: 'invalid-cursor',
            })
            .expect(422);
    });

    it('isolates recordings before provider access', async () => {
        const recording =
            await insertRecording();

        const other = await login();

        globalThis.fetch.mockClear();

        const list = await other.client
            .get(RECORDINGS)
            .expect(200);

        expect(list.body.items)
            .toHaveLength(0);

        await other.client
            .get(
                `${RECORDINGS}/${recording._id}/audio`,
            )
            .expect(404);

        await other.client
            .get(
                `${RECORDINGS}/${recording._id}/download`,
            )
            .expect(404);

        await other.client
            .delete(
                `${RECORDINGS}/${recording._id}`,
            )
            .expect(404);

        expect(globalThis.fetch)
            .not.toHaveBeenCalled();
    });

    it('deletes only local metadata and never removes provider history', async () => {
        const recording =
            await insertRecording();

        globalThis.fetch.mockClear();

        await api
            .delete(
                `${RECORDINGS}/${recording._id}`,
            )
            .expect(204);

        await api
            .get(
                `${RECORDINGS}/${recording._id}/audio`,
            )
            .expect(404);

        expect(globalThis.fetch)
            .not.toHaveBeenCalled();

        expect(
            await db.collection('recordings')
                .countDocuments({
                    _id: recording._id,
                }),
        ).toBe(0);
    });

    it('does not recreate deleted history or return a stale recording ID', async () => {
        const { session } =
            await seedRecording(1);

        mockHistory(1);

        const approved = await session
            .post('/approve')
            .expect(200);

        const id =
            approved.body.history.recordingId;

        expect(id).toBeTruthy();

        await api
            .delete(`${RECORDINGS}/${id}`)
            .expect(204);

        const repeated = await session
            .post('/approve')
            .expect(200);

        expect(repeated.body.status)
            .toBe('approved');

        expect(repeated.body.history)
            .toMatchObject({
                status: 'removed',

                recordingId: null,

                canRetry: false,
            });

        expect(repeated.body.history.message)
            .toMatch(/\p{Script=Arabic}/u);

        expect(
            await db.collection('recordings')
                .countDocuments({
                    _id: id,
                }),
        ).toBe(0);

        expect(historyList)
            .toHaveBeenCalledTimes(1);

        expect(historyAudio)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        // The active workflow's recording remains
        // downloadable after history deletion.
        const download = await session
            .get('/download')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(download.body.toString())
            .toBe('original-recording');
    });

    it('reports revoked provider credentials without generating replacement speech', async () => {
        const recording =
            await insertRecording();

        historyAudio.mockImplementationOnce(
            async () =>
                providerError(
                    401,
                    'invalid_api_key',
                ),
        );

        const response = await api
            .get(
                `${RECORDINGS}/${recording._id}/audio`,
            )
            .expect(409);

        expect(response.body.code)
            .toBe('PROVIDER_AUTH');

        expect(response.body.message)
            .toMatch(/\p{Script=Arabic}/u);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();
    });

    it('handles missing clips without automatic regeneration', async () => {
        const recording =
            await insertRecording();

        historyAudio.mockImplementationOnce(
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

        expect(response.body.message)
            .toMatch(/\p{Script=Arabic}/u);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('propagates provider throttling without automatic retries', async () => {
        const recording =
            await insertRecording();

        historyAudio.mockImplementationOnce(
            async () =>
                new Response(null, {
                    status: 429,

                    headers: {
                        'retry-after': '10',
                    },
                }),
        );

        const response = await api
            .get(
                `${RECORDINGS}/${recording._id}/audio`,
            )
            .expect(429);

        expect(response.headers['retry-after'])
            .toBe('10');

        expect(historyAudio)
            .toHaveBeenCalledTimes(1);

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('recovers approval history without repeating provider operations', async () => {
        const { session } = await seedRecording(3);

        mockHistory(3);

        const approved = await session
            .post('/approve')
            .send({
                audioRevision: 1,
            })
            .expect(200);

        const snapshot = await session
            .get('?history=1')
            .expect(200);

        expect(snapshot.body.status).toBe('approved');

        expect(snapshot.body.history).toEqual(
            approved.body.history,
        );

        expect(snapshot.body).not.toHaveProperty(
            'sessionToken',
        );

        expect(historyList).toHaveBeenCalledTimes(1);

        expect(tts).not.toHaveBeenCalled();

        expect(gemini).not.toHaveBeenCalled();

        await api
            .delete(
                `${RECORDINGS}/${approved.body.history.recordingId}`,
            )
            .expect(204);

        const removed = await session
            .get('?history=1')
            .expect(200);

        expect(removed.body.history).toMatchObject({
            status: 'removed',
            recordingId: null,
            canRetry: false,
        });

        expect(historyList).toHaveBeenCalledTimes(1);
    });

    it('keeps history recovery opt-in', async () => {
        const { session } = await seedRecording(3);

        mockHistory(3);

        await session
            .post('/approve')
            .send({
                audioRevision: 1,
            })
            .expect(200);

        const snapshot = await session
            .get()
            .expect(200);

        expect(snapshot.body).not.toHaveProperty(
            'history',
        );
    });
});