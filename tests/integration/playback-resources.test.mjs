import {
    randomUUID,
} from 'node:crypto';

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
    db,
    currentUserId,
    login,
    configureProviders,
    historyAudio,
    audioResponse,
    parseAudio,
    gemini,
    tts,
    dictionaryWrite,
} from '../helpers/app.mjs';

let mergeSpy;

beforeEach(async () => {
    const merger = await import(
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

async function insertRecording(
    ownerId,
    itemId = 'history-test',
) {
    const recording = {
        _id: randomUUID(),

        ownerId,

        title: 'تسجيل تجريبي',

        createdAt: new Date(),

        historyItemIds: [itemId],
    };

    await db.collection('recordings')
        .insertOne(recording);

    return `${BASE}/recordings/${recording._id}`;
}

function pendingAudio() {
    const requests = [];

    historyAudio.mockImplementation(
        async (url, options) =>
            new Promise((resolve, reject) => {
                const signal = options.signal;

                const request = {
                    url,

                    signal,

                    complete() {
                        resolve(
                            audioResponse(
                                Buffer.alloc(1024, 1),

                                'existing-audio',
                            ),
                        );
                    },
                };

                requests.push(request);

                signal.addEventListener(
                    'abort',

                    () => reject(signal.reason),

                    { once: true },
                );
            }),
    );

    return requests;
}

describe('Recording playback resource limits', () => {
    it('shares one reconstruction between concurrent playback, seeking and download', async () => {
        const endpoint =
            await insertRecording(currentUserId);

        const pending = pendingAudio();

        const requests = [
            api
                .get(`${endpoint}/audio`)
                .buffer(true)
                .parse(parseAudio)
                .then(response => response),

            api
                .get(`${endpoint}/audio`)
                .set('Range', 'bytes=0-99')
                .buffer(true)
                .parse(parseAudio)
                .then(response => response),

            api
                .get(`${endpoint}/download`)
                .buffer(true)
                .parse(parseAudio)
                .then(response => response),
        ];

        await vi.waitFor(() => {
            expect(pending)
                .toHaveLength(1);
        });

        pending[0].complete();

        const [
            playback,
            range,
            download,
        ] = await Promise.all(requests);

        expect(playback.status)
            .toBe(200);

        expect(range.status)
            .toBe(206);

        expect(range.body.length)
            .toBe(100);

        expect(download.status)
            .toBe(200);

        expect(
            download.body.equals(
                playback.body,
            ),
        ).toBe(true);

        expect(historyAudio)
            .toHaveBeenCalledTimes(1);

        expect(mergeSpy)
            .toHaveBeenCalledTimes(1);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();
    });

    it('blocks a second expensive reconstruction for the same owner', async () => {
        const first =
            await insertRecording(
                currentUserId,
                'history-first',
            );

        const second =
            await insertRecording(
                currentUserId,
                'history-second',
            );

        const pending = pendingAudio();

        const active = api
            .get(`${first}/audio`)
            .buffer(true)
            .parse(parseAudio)
            .then(response => response);

        try {
            await vi.waitFor(() => {
                expect(pending)
                    .toHaveLength(1);
            });

            const blocked = await api
                .get(`${second}/audio`)
                .expect(429);

            expect(blocked.body.code)
                .toBe('HISTORY_BUSY');

            expect(historyAudio)
                .toHaveBeenCalledTimes(1);
        } finally {
            pending[0]?.complete();

            await active;
        }
    });

    it('limits global reconstruction capacity and releases it after completion', async () => {
        const second = await login();

        const third = await login();

        await configureProviders(
            second.client,
        );

        await configureProviders(
            third.client,
        );

        const firstPath =
            await insertRecording(
                currentUserId,
                'history-a',
            );

        const secondPath =
            await insertRecording(
                second.user.id,
                'history-b',
            );

        const thirdPath =
            await insertRecording(
                third.user.id,
                'history-c',
            );

        const pending = pendingAudio();

        const firstRequest = api
            .get(`${firstPath}/audio`)
            .buffer(true)
            .parse(parseAudio)
            .then(response => response);

        const secondRequest = second.client
            .get(`${secondPath}/audio`)
            .buffer(true)
            .parse(parseAudio)
            .then(response => response);

        try {
            await vi.waitFor(() => {
                expect(pending)
                    .toHaveLength(2);
            });

            const blocked = await third.client
                .get(`${thirdPath}/audio`)
                .expect(429);

            expect(blocked.body.code)
                .toBe('HISTORY_BUSY');

            expect(historyAudio)
                .toHaveBeenCalledTimes(2);
        } finally {
            for (const item of pending) {
                item.complete();
            }

            await Promise.all([
                firstRequest,
                secondRequest,
            ]);
        }

        historyAudio.mockImplementationOnce(
            async () =>
                audioResponse(
                    Buffer.from('third-audio'),

                    'third-request',
                ),
        );

        await third.client
            .get(`${thirdPath}/audio`)
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(historyAudio)
            .toHaveBeenCalledTimes(3);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();
    });

    it('aborts reconstruction when the owner deletes the recording', async () => {
        const endpoint =
            await insertRecording(currentUserId);

        const pending = pendingAudio();

        const playback = api
            .get(`${endpoint}/audio`)
            .then(response => response);

        await vi.waitFor(() => {
            expect(pending)
                .toHaveLength(1);
        });

        await api
            .delete(endpoint)
            .expect(204);

        const response = await playback;

        expect(pending[0].signal.aborted)
            .toBe(true);

        expect(response.body.code)
            .toBe('SESSION_CLOSED');

        await api
            .get(`${endpoint}/audio`)
            .expect(404);

        expect(historyAudio)
            .toHaveBeenCalledTimes(1);

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('releases cached audio after logout and forces a new authenticated reconstruction', async () => {
        const endpoint =
            await insertRecording(currentUserId);

        historyAudio.mockImplementation(
            async () =>
                audioResponse(
                    Buffer.from('saved-audio'),

                    'previous-request',
                ),
        );

        await api
            .get(`${endpoint}/audio`)
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        await api
            .get(`${endpoint}/audio`)
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(historyAudio)
            .toHaveBeenCalledTimes(1);

        await api
            .post(`${BASE}/auth/logout`)
            .expect(204);

        await api
            .get(`${endpoint}/audio`)
            .expect(401);

        const returning =
            await login(currentUserId);

        await returning.client
            .get(`${endpoint}/audio`)
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(historyAudio)
            .toHaveBeenCalledTimes(2);

        expect(tts)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();
    });
});