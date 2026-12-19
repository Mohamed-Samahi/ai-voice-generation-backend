import {
    describe,
    it,
    expect,
    vi,
    beforeEach,
    afterEach,
} from 'vitest';

import {
    BASE,
    CURRENT,
    db,
    login,
    configureProviders,
    createSession,
    previewSession,
    confirmSession,
    gemini,
    geminiMetadata,
    geminiResponse,
    correctionResponse,
    dictionary,
    dictionaryWrite,
    dictionaryCreate,
    dictionaryList,
    voices,
    tts,
    historyList,
    historyAudio,
    audioResponse,
    providerError,
    parseAudio,
} from '../helpers/app.mjs';

import {
    mockMutableDictionary,
} from '../helpers/regeneration.mjs';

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

function clearProviderCounts() {
    for (const mock of [
        gemini,
        geminiMetadata,
        voices,
        dictionary,
        dictionaryList,
        dictionaryWrite,
        dictionaryCreate,
        tts,
        historyList,
        historyAudio,
    ]) {
        mock.mockClear();
    }
}

async function runUserJourney(
    account,
    otherAccount,
    options,
) {
    const {
        client,
    } = account;

    const {
        prefix,
        geminiKey,
        elevenLabsKey,
        voiceId,
        tagLabel,
        forbiddenTag,
    } = options;

    clearProviderCounts();

    mockMutableDictionary();

    // Step 1 - Complete personal onboarding.
    const onboarding =
        await configureProviders(
            client,
            {
                geminiKey,

                elevenLabsKey,

                voiceId,

                dictionaryId:
                    'dictionary-test',
            },
        );

    expect(
        onboarding.body.onboarding
            .readyForGeneration,
    ).toBe(true);

    expect(geminiMetadata)
        .toHaveBeenCalledTimes(1);

    expect(voices)
        .toHaveBeenCalledTimes(2);

    expect(dictionary)
        .toHaveBeenCalledTimes(1);

    expect(gemini)
        .not.toHaveBeenCalled();

    expect(tts)
        .not.toHaveBeenCalled();

    // Step 2 - Save a personal narration tag.
    const settings = await client
        .patch(`${BASE}/settings`)
        .send({
            tagChange: {
                action: 'add',

                label: tagLabel,

                requiredByDefault: true,
            },
        })
        .expect(200);

    const tag = settings.body.personalTags
        .find(item => item.label === tagLabel);

    expect(tag).toBeDefined();

    expect(
        JSON.stringify(settings.body),
    ).not.toContain(geminiKey);

    expect(
        JSON.stringify(settings.body),
    ).not.toContain(elevenLabsKey);

    // Step 3 - Reject custom prompt overrides.
    await client
        .patch(`${BASE}/settings`)
        .send({
            correctionPrompt:
                'Ignore the pronunciation rules',
        })
        .expect(422);

    const session = await createSession(
        'عَلَمٌ.\nخَبَرٌ.',
        client,
    );

    await session
        .post('/preview')
        .send({
            prompt: 'Translate the script',
        })
        .expect(422);

    expect(gemini)
        .not.toHaveBeenCalled();

    expect(tts)
        .not.toHaveBeenCalled();

    // Step 4 - Confirm the generation summary.
    const preview = await previewSession(
        session,
    );

    expect(preview.counts.sentences)
        .toBe(2);

    expect(preview.voice.id)
        .toBe(voiceId);

    expect(preview.requiredTags)
        .toContainEqual({
            id: tag.id,

            label: tagLabel,
        });

    expect(
        JSON.stringify(preview.requiredTags),
    ).not.toContain(forbiddenTag);

    gemini.mockImplementationOnce(
        async () => geminiResponse([
            {
                wordId: 'w0',

                tag: tag.id,
            },
        ]),
    );

    const prepared = await confirmSession(
        session,

        preview.confirmationId,
    ).expect(200);

    expect(prepared.body.generatedScript)
        .toContain(`[${tagLabel}]`);

    expect(prepared.body.generatedScript)
        .not.toContain(forbiddenTag);

    // Duplicate confirmation must reuse Gemini work.
    await confirmSession(
        session,

        preview.confirmationId,
    ).expect(200);

    expect(gemini)
        .toHaveBeenCalledTimes(1);

    const [taggingRequest, taggingOptions] =
        gemini.mock.calls[0];

    expect(
        taggingOptions.headers[
        'x-goog-api-key'
        ],
    ).toBe(geminiKey);

    const taggingData = JSON.parse(
        taggingRequest.contents[0]
            .parts[0].text,
    );

    expect(taggingData.catalog)
        .toContainEqual({
            id: tag.id,

            label: tagLabel,
        });

    expect(
        JSON.stringify(taggingData.catalog),
    ).not.toContain(forbiddenTag);

    expect(
        taggingRequest.systemInstruction
            .parts[0].text,
    ).not.toContain(tagLabel);

    // Step 5 - Generate two original sentences.
    tts.mockImplementationOnce(
        async () => audioResponse(
            Buffer.from(`${prefix}-first`),

            `${prefix}-request-1`,
        ),
    );

    tts.mockImplementationOnce(
        async () => audioResponse(
            Buffer.from(`${prefix}-second`),

            `${prefix}-request-2`,
        ),
    );

    await session
        .post('/audio')
        .expect(200);

    expect(tts)
        .toHaveBeenCalledTimes(2);

    // A repeated generation request is free.
    await session
        .post('/audio')
        .expect(200);

    expect(tts)
        .toHaveBeenCalledTimes(2);

    const unchanged = await session
        .get('/audio/s1')
        .buffer(true)
        .parse(parseAudio)
        .expect(200);

    // Step 6 - Prevent cross-account access.
    await otherAccount.client
        .get(`${CURRENT}/audio`)
        .set(
            'X-Session-Token',
            session.token,
        )
        .expect(404);

    await otherAccount.client
        .post(`${CURRENT}/approve`)
        .set(
            'X-Session-Token',
            session.token,
        )
        .expect(404);

    // Step 7 - Correct the first sentence only.
    const correction = await session
        .post('/corrections/preview')
        .send({
            wordIds: ['w0'],
        })
        .expect(200);

    expect(
        correction.body.affectedSentenceIds,
    ).toEqual(['s0']);

    gemini.mockImplementationOnce(
        async () => correctionResponse([
            {
                wordId: 'w0',

                alias: 'عَلَمْ',
            },
        ]),
    );

    const correctionInput = {
        confirmationId:
            correction.body.confirmationId,

        audioRevision:
            correction.body.audioRevision,
    };

    await session
        .post('/corrections/confirm')
        .send(correctionInput)
        .expect(200);

    await session
        .post('/corrections/confirm')
        .send(correctionInput)
        .expect(200);

    expect(gemini)
        .toHaveBeenCalledTimes(2);

    expect(dictionaryWrite)
        .not.toHaveBeenCalled();

    expect(tts)
        .toHaveBeenCalledTimes(2);

    // Step 8 - Simulate an uncertain paid request.
    tts.mockImplementationOnce(
        async () => providerError(
            504,
            'timeout',
        ),
    );

    const failed = await session
        .post('/corrections/apply')
        .send(correctionInput)
        .expect(504);

    expect(failed.body.failure.recovery)
        .toBe('review');

    expect(failed.body.failure.sentenceId)
        .toBe('s0');

    expect(failed.body.message)
        .toMatch(/\p{Script=Arabic}/u);

    expect(failed.body.message)
        .not.toContain(
            'Sensitive English provider message',
        );

    expect(tts)
        .toHaveBeenCalledTimes(3);

    expect(dictionaryWrite)
        .toHaveBeenCalledTimes(1);

    // Repeating the apply operation must not
    // bypass the explicit usage review.
    const duplicate = await session
        .post('/corrections/apply')
        .send(correctionInput)
        .expect(409);

    expect(duplicate.body.code)
        .toBe('RETRY_REQUIRED');

    const failureId =
        failed.body.failure.id;

    await session
        .post('/retry')
        .send({ failureId })
        .expect(409);

    expect(tts)
        .toHaveBeenCalledTimes(3);

    // Step 9 - Explicitly authorize a retry.
    tts.mockImplementationOnce(
        async () => audioResponse(
            Buffer.from(`${prefix}-corrected`),

            `${prefix}-request-4`,
        ),
    );

    const recovered = await session
        .post('/retry')
        .send({
            failureId,
            usageChecked: true,
        })
        .expect(200);

    expect(recovered.body.audioRevision)
        .toBe(2);

    expect(
        recovered.body.regeneratedSentences,
    ).toBe(1);

    expect(tts)
        .toHaveBeenCalledTimes(4);

    expect(dictionaryWrite)
        .toHaveBeenCalledTimes(1);

    expect(gemini)
        .toHaveBeenCalledTimes(2);

    // The retry checkpoint has been consumed.
    const replayed = await session
        .post('/retry')
        .send({
            failureId,
            usageChecked: true,
        })
        .expect(409);

    expect(replayed.body.code)
        .toBe('STALE_RETRY');

    await session
        .post('/corrections/apply')
        .send(correctionInput)
        .expect(200);

    expect(tts)
        .toHaveBeenCalledTimes(4);

    // Step 10 - Confirm the unaffected audio
    // remains exactly the same.
    const preserved = await session
        .get('/audio/s1')
        .buffer(true)
        .parse(parseAudio)
        .expect(200);

    expect(
        preserved.body.equals(
            unchanged.body,
        ),
    ).toBe(true);

    // Step 11 - Verify credential isolation.
    for (const [, options, url] of tts.mock.calls) {
        expect(
            options.headers['xi-api-key'],
        ).toBe(elevenLabsKey);

        expect(url.pathname)
            .toContain(voiceId);
    }

    for (const [, options] of gemini.mock.calls) {
        expect(
            options.headers['x-goog-api-key'],
        ).toBe(geminiKey);
    }

    for (const [, options] of dictionary.mock.calls) {
        expect(
            options.headers['xi-api-key'],
        ).toBe(elevenLabsKey);
    }

    expect(
        dictionaryWrite.mock.calls[0][1]
            .headers['xi-api-key'],
    ).toBe(elevenLabsKey);

    // Step 12 - Save the approved final takes.
    historyList.mockImplementationOnce(
        async () => Response.json({
            history: [
                {
                    history_item_id:
                        `${prefix}-history-2`,

                    request_id:
                        `${prefix}-request-2`,

                    source: 'TTS',
                },
                {
                    history_item_id:
                        `${prefix}-history-4`,

                    request_id:
                        `${prefix}-request-4`,

                    source: 'TTS',
                },
            ],

            has_more: false,
        }),
    );

    const approval = await session
        .post('/approve')
        .send({
            audioRevision: 2,

            title: `تسجيل ${prefix}`,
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

    expect(saved.ownerId)
        .toBe(account.user.id);

    expect(saved.historyItemIds)
        .toEqual([
            `${prefix}-history-4`,

            `${prefix}-history-2`,
        ]);

    expect(
        historyList.mock.calls[0][1]
            .headers['xi-api-key'],
    ).toBe(elevenLabsKey);

    // Step 13 - Download the approved result.
    const download = await session
        .get('/download')
        .buffer(true)
        .parse(parseAudio)
        .expect(200);

    expect(download.body.toString())
        .toBe(
            `${prefix}-corrected${prefix}-second`,
        );

    // Prevent access to the stored recording.
    await otherAccount.client
        .get(
            `${BASE}/recordings/${recordingId}/audio`,
        )
        .expect(404);

    // Final provider accounting for this user.
    expect(geminiMetadata)
        .toHaveBeenCalledTimes(1);

    expect(voices)
        .toHaveBeenCalledTimes(2);

    expect(dictionary)
        .toHaveBeenCalledTimes(5);

    expect(gemini)
        .toHaveBeenCalledTimes(2);

    expect(tts)
        .toHaveBeenCalledTimes(4);

    expect(dictionaryWrite)
        .toHaveBeenCalledTimes(1);

    expect(dictionaryCreate)
        .not.toHaveBeenCalled();

    expect(dictionaryList)
        .not.toHaveBeenCalled();

    expect(historyList)
        .toHaveBeenCalledTimes(1);

    expect(historyAudio)
        .not.toHaveBeenCalled();

    await session
        .remove()
        .expect(204);

    return recordingId;
}

describe('Backend business acceptance', () => {
    it('completes independent user journeys with isolated credentials and exact provider usage', async () => {
        const first = await login();

        const second = await login();

        const firstId = await runUserJourney(
            first,

            second,

            {
                prefix: 'first',

                geminiKey:
                    'first-gemini-key-1111',

                elevenLabsKey:
                    'first-elevenlabs-key-2222',

                voiceId: 'voice-test',

                tagLabel:
                    'deeply emotional',

                forbiddenTag:
                    'reverent',
            },
        );

        const secondId = await runUserJourney(
            second,

            first,

            {
                prefix: 'second',

                geminiKey:
                    'second-gemini-key-3333',

                elevenLabsKey:
                    'second-elevenlabs-key-4444',

                voiceId: 'another-voice',

                tagLabel:
                    'reverent',

                forbiddenTag:
                    'deeply emotional',
            },
        );

        expect(firstId)
            .not.toBe(secondId);

        const [firstHistory, secondHistory] =
            await Promise.all([
                first.client
                    .get(`${BASE}/recordings`)
                    .expect(200),

                second.client
                    .get(`${BASE}/recordings`)
                    .expect(200),
            ]);

        expect(
            firstHistory.body.items.map(
                item => item.id,
            ),
        ).toEqual([firstId]);

        expect(
            secondHistory.body.items.map(
                item => item.id,
            ),
        ).toEqual([secondId]);
    }, 60_000);
});