import {
    describe,
    it,
    expect,
    vi,
    beforeAll,
} from 'vitest';

import {
    execFileSync,
} from 'node:child_process';

import {
    api,
    BASE,
    CURRENT,
    createSession,
    preparedSession,
    gemini,
    tts,
    dictionary,
    audioResponse,
    providerError,
    parseAudio,
    FAKE_KEY,
    previewSession,
    confirmSession,
    geminiResponse,
    correctionResponse,
    correctionDictionary,
    dictionaryWrite,
    dictionaryCreate,
} from '../helpers/app.mjs';

import {
    indexScript,
} from '../../src/modules/scripts/script.text.ts';

let tone;

beforeAll(() => {
    /**
     * Generate a real MP3 locally.
     *
     * No ElevenLabs requests.
     * No external fixtures.
     * No audio files written to disk.
     */
    tone = execFileSync(
        'ffmpeg',
        [
            '-hide_banner',

            '-loglevel', 'error',

            '-f', 'lavfi',

            '-i',
            'sine=frequency=440:duration=0.3',

            '-ar', '44100',

            '-ac', '1',

            '-c:a', 'libmp3lame',

            '-b:a', '128k',

            '-f', 'mp3',

            'pipe:1',
        ],
    );
});

describe('Complete narration workflow', () => {
    it('prepares, generates, merges, previews, approves and downloads', async () => {
        const text =
            'الْحَمْدُ لِلَّهِ.\nسُبْحَانَ اللَّهِ.';

        const session = await createSession(text);

        let requestNumber = 0;

        tts.mockImplementation(async () => {
            requestNumber++;

            return audioResponse(
                tone,
                `request-${requestNumber}`,
            );
        });

        // Step 1 - Prepare the script.
        const previewSummary =
            await previewSession(session);

        const script = await confirmSession(
            session,

            previewSummary.confirmationId,
        ).expect(200);

        expect(script.body.generatedScript)
            .toBe('[calm] ' + text);

        expect(script.body.sentences)
            .toHaveLength(2);

        // Step 2 - Generate and merge.
        const generated = await session
            .post('/audio')
            .expect(200);

        expect(generated.body.status)
            .toBe('reviewing');

        expect(generated.body.hasFinalAudio)
            .toBe(true);

        expect(generated.body.completedSentences)
            .toBe(2);

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        expect(tts)
            .toHaveBeenCalledTimes(2);

        expect(dictionary)
            .toHaveBeenCalledTimes(1);

        // Step 3 - Verify actual provider payload.
        const [
            firstBody,
            firstOptions,
            firstUrl,
        ] = tts.mock.calls[0];

        expect(firstBody.language_code)
            .toBe('ar');

        expect(firstBody.text)
            .toContain('[calm]');

        expect(firstBody.voice_settings)
            .toEqual({
                stability: 0.5,
                similarity_boost: 0.8,
            });

        expect(firstBody.pronunciation_dictionary_locators)
            .toEqual([
                {
                    pronunciation_dictionary_id:
                        'dictionary-test',

                    version_id: 'version-1',
                },
            ]);

        expect(firstOptions.headers['xi-api-key'])
            .toBe(FAKE_KEY);

        expect(firstUrl.pathname)
            .toBe('/v1/text-to-speech/voice-test');

        expect(firstBody.previous_request_ids)
            .toBeUndefined();

        const secondBody =
            tts.mock.calls[1][0];

        expect(secondBody.previous_request_ids)
            .toEqual(['request-1']);

        // Step 4 - Prevent premature downloads.
        const premature = await session
            .get('/download')
            .expect(409);

        expect(premature.body.code)
            .toBe('APPROVAL_REQUIRED');

        // Step 5 - Review individual clips.
        const clip = await session
            .get('/audio/s0')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(clip.body.equals(tone))
            .toBe(true);

        // Step 6 - Review merged audio.
        const preview = await session
            .get('/audio')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(preview.headers['content-type'])
            .toContain('audio/mpeg');

        expect(preview.body.length)
            .toBeGreaterThan(tone.length);

        expect(preview.headers['cache-control'])
            .toContain('no-store');

        // Step 7 - Verify seeking and range requests.
        const range = await session
            .get('/audio')
            .set('Range', 'bytes=0-99')
            .buffer(true)
            .parse(parseAudio)
            .expect(206);

        expect(range.body.length)
            .toBe(100);

        expect(
            range.body.equals(
                preview.body.subarray(0, 100),
            ),
        ).toBe(true);

        expect(range.headers['content-range'])
            .toBe(
                `bytes 0-99/${preview.body.length}`,
            );

        await session
            .get('/audio')
            .set(
                'Range',
                'bytes=99999999-999999999',
            )
            .expect(416);

        // Step 8 - Repeated generation must be free.
        await session
            .post('/audio')
            .expect(200);

        expect(tts)
            .toHaveBeenCalledTimes(2);

        // Step 9 - Approve.
        const approval = await session
            .post('/approve')
            .expect(200);

        expect(approval.body.status)
            .toBe('approved');

        // Step 10 - Download exactly what was approved.
        const download = await session
            .get('/download')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(download.headers['content-disposition'])
            .toContain('attachment');

        expect(
            download.body.equals(preview.body),
        ).toBe(true);

        // Step 11 - Approval must be idempotent.
        await session
            .post('/approve')
            .expect(200);

        expect(tts)
            .toHaveBeenCalledTimes(2);

        // Step 12 - Release the session.
        await session
            .remove()
            .expect(204);

        await session
            .get('/audio')
            .expect(404);
    });

    it('resumes from sentence seven without regenerating paid sentences', async () => {
        const text = Array(8)
            .fill('الْحَمْدُ لِلَّهِ.')
            .join('\n');

        const session = await preparedSession(text);

        let calls = 0;

        tts.mockImplementation(async () => {
            calls++;

            // Simulate an ambiguous timeout
            // while generating sentence seven.
            if (calls === 7) {
                return providerError(
                    504,
                    'timeout',
                );
            }

            return audioResponse(
                tone,
                `r${calls}`,
            );
        });

        const failed = await session
            .post('/audio')
            .expect(504);

        expect(failed.body.code)
            .toBe('TIMEOUT');

        expect(failed.body.failure.sentenceId)
            .toBe('s6');

        expect(tts)
            .toHaveBeenCalledTimes(7);

        const state = await session
            .get()
            .expect(200);

        expect(state.body.completedSentences)
            .toBe(6);

        expect(state.body.hasFinalAudio)
            .toBe(false);

        // Completed audio must remain available.
        const savedClip = await session
            .get('/audio/s0')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(savedClip.body.equals(tone))
            .toBe(true);

        const failureId =
            failed.body.failure.id;

        // No retry without usage confirmation.
        await session
            .post('/retry')
            .send({ failureId })
            .expect(409);

        expect(tts)
            .toHaveBeenCalledTimes(7);

        // Change global settings during recovery.
        await api
            .patch(`${BASE}/settings`)
            .send({
                selectedVoiceId: 'another-voice',

                voiceSettings: {
                    stability: 0.9,
                },
            })
            .expect(200);

        // Explicitly resume generation.
        const resumed = await session
            .post('/retry')
            .send({
                failureId,
                usageChecked: true,
            })
            .expect(200);

        expect(resumed.body.status)
            .toBe('reviewing');

        expect(resumed.body.completedSentences)
            .toBe(8);

        expect(resumed.body.hasFinalAudio)
            .toBe(true);

        /**
         * 6 successful calls
         * 1 failed call
         * 1 retry
         * 1 remaining sentence
         */
        expect(tts)
            .toHaveBeenCalledTimes(9);

        // The retry must reuse the original voice.
        const [
            retryBody,
            ,
            retryUrl,
        ] = tts.mock.calls[7];

        expect(retryUrl.pathname)
            .toBe('/v1/text-to-speech/voice-test');

        expect(retryBody.voice_settings.stability)
            .toBe(0.5);

        expect(retryBody.previous_request_ids)
            .toEqual([
                'r4',
                'r5',
                'r6',
            ]);

        // Dictionary version must remain pinned.
        expect(dictionary)
            .toHaveBeenCalledTimes(1);

        expect(
            retryBody
                .pronunciation_dictionary_locators[0]
                .version_id,
        ).toBe('version-1');

        // A consumed retry must never execute again.
        const duplicate = await session
            .post('/retry')
            .send({
                failureId,
                usageChecked: true,
            })
            .expect(409);

        expect(duplicate.body.code)
            .toBe('STALE_RETRY');

        expect(tts)
            .toHaveBeenCalledTimes(9);
    });

    it('retries a failed merge without repeating speech generation', async () => {
        const session = await preparedSession(
            'الْحَمْدُ لِلَّهِ.\nسُبْحَانَ اللَّهِ.',
        );

        let calls = 0;

        tts.mockImplementation(async () => {
            calls++;

            return audioResponse(
                tone,
                `r${calls}`,
            );
        });

        const merger = await import(
            '../../src/modules/audio/merge-mp3.ts'
        );

        const { AppError } = await import(
            '../../src/shared/errors/app-error.ts'
        );

        const mergeSpy = vi
            .spyOn(merger, 'mergeMp3')
            .mockRejectedValueOnce(
                new AppError('MERGE_FAILED'),
            );

        const failed = await session
            .post('/audio')
            .expect(500);

        expect(failed.body.code)
            .toBe('MERGE_FAILED');

        expect(failed.body.failure.step)
            .toBe('audio_merging');

        expect(tts)
            .toHaveBeenCalledTimes(2);

        const state = await session
            .get()
            .expect(200);

        expect(state.body.completedSentences)
            .toBe(2);

        expect(state.body.hasFinalAudio)
            .toBe(false);

        // Restore the real FFmpeg implementation.
        mergeSpy.mockRestore();

        const recovered = await session
            .post('/retry')
            .send({
                failureId:
                    failed.body.failure.id,
            })
            .expect(200);

        expect(recovered.body.status)
            .toBe('reviewing');

        expect(recovered.body.hasFinalAudio)
            .toBe(true);

        // No additional speech generation.
        expect(tts)
            .toHaveBeenCalledTimes(2);
    });

    it('preserves completed audio, confirmed tags and voice after settings change during recovery', async () => {
        const created = await api
            .patch(`${BASE}/settings`)
            .send({
                tagChange: {
                    action: 'add',

                    label: 'gently spoken',

                    requiredByDefault: true,
                },
            })
            .expect(200);

        const tag = created.body.personalTags[0];

        const text =
            'الْحَمْدُ لِلَّهِ.\nسُبْحَانَ اللَّهِ.';

        const session = await createSession(
            text,
        );

        const preview = await previewSession(
            session,

            {
                deliveryStyle: 'emotional',
            },
        );

        gemini.mockImplementationOnce(
            async () => geminiResponse([
                {
                    wordId: 'w0',

                    tag: 'solemn',
                },

                {
                    wordId: 'w2',

                    tag: tag.id,
                },
            ]),
        );

        const prepared = await confirmSession(
            session,

            preview.confirmationId,
        ).expect(200);

        expect(prepared.body.generatedScript)
            .toContain('[gently spoken]');

        // Change the voice before the first TTS
        // request to verify confirmation locking.
        await api
            .patch(`${BASE}/settings`)
            .send({
                selectedVoiceId:
                    'another-voice',

                voiceSettings: {
                    stability: 0.9,

                    similarity_boost: 0.4,
                },
            })
            .expect(200);

        tts.mockImplementationOnce(
            async () => audioResponse(
                tone,

                'first-sentence',
            ),
        );

        tts.mockImplementationOnce(
            async () => providerError(
                504,

                'timeout',
            ),
        );

        const failed = await session
            .post('/audio')
            .expect(504);

        expect(tts)
            .toHaveBeenCalledTimes(2);

        expect(tts.mock.calls[0][2].pathname)
            .toContain('/voice-test');

        expect(tts.mock.calls[0][0].voice_settings)
            .toEqual({
                stability: 0.5,

                similarity_boost: 0.8,
            });

        const firstClip = await session
            .get('/audio/s0')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(firstClip.body.equals(tone))
            .toBe(true);

        const failedSpeech =
            tts.mock.calls[1][0];

        expect(failedSpeech.text)
            .toContain('[gently spoken]');

        await api
            .patch(`${BASE}/settings`)
            .send({
                tagChange: {
                    action: 'update',

                    id: tag.id,

                    label: 'resolute',
                },
            })
            .expect(200);

        tts.mockImplementationOnce(
            async () => audioResponse(
                tone,

                'second-sentence-retry',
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

        expect(recovered.body.status)
            .toBe('reviewing');

        expect(tts)
            .toHaveBeenCalledTimes(3);

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        const retriedSpeech =
            tts.mock.calls[2][0];

        expect(retriedSpeech.text)
            .toBe(failedSpeech.text);

        expect(retriedSpeech.text)
            .toContain('[gently spoken]');

        expect(retriedSpeech.text)
            .not.toContain('[resolute]');

        expect(tts.mock.calls[2][2].pathname)
            .toContain('/voice-test');

        expect(retriedSpeech.voice_settings)
            .toEqual({
                stability: 0.5,

                similarity_boost: 0.8,
            });

        expect(
            retriedSpeech
                .pronunciation_dictionary_locators,
        ).toEqual(
            failedSpeech
                .pronunciation_dictionary_locators,
        );

        const preservedClip = await session
            .get('/audio/s0')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(
            preservedClip.body.equals(
                firstClip.body,
            ),
        ).toBe(true);

        const firstSentenceRequests =
            tts.mock.calls.filter(
                ([body]) =>
                    body.text.includes(
                        'الْحَمْدُ',
                    ),
            );

        expect(firstSentenceRequests)
            .toHaveLength(1);
    });

    it('prepares a pronunciation correction while preserving all existing audio clips', async () => {
        const text =
            'عَلَمٌ عَلَمٌ.\nعِلْمٌ خَبَرٌ.';

        const session = await preparedSession(
            text,
        );

        let requestNumber = 0;

        tts.mockImplementation(async () =>
            audioResponse(
                tone,

                `request-${++requestNumber}`,
            ),
        );

        await session
            .post('/audio')
            .expect(200);

        expect(tts)
            .toHaveBeenCalledTimes(2);

        const firstClip = await session
            .get('/audio/s0')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        const secondClip = await session
            .get('/audio/s1')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        const recording = await session
            .get('/audio')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        gemini.mockClear();

        dictionary.mockClear();

        const preview = await session
            .post('/corrections/preview')
            .send({
                wordIds: ['w1'],
            })
            .expect(200);

        expect(preview.body.affectedSentenceIds)
            .toEqual(['s0']);

        expect(preview.body.unchangedSentenceCount)
            .toBe(1);

        expect(preview.body.audioRevision)
            .toBe(1);

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(dictionary)
            .not.toHaveBeenCalled();

        dictionary.mockImplementationOnce(
            async () => correctionDictionary(),
        );

        gemini.mockImplementationOnce(
            async () => correctionResponse([
                {
                    wordId: 'w1',

                    alias: 'عَلَمْ',
                },
            ]),
        );

        const confirmed = await session
            .post('/corrections/confirm')
            .send({
                confirmationId:
                    preview.body.confirmationId,

                audioRevision:
                    preview.body.audioRevision,
            })
            .expect(200);

        expect(confirmed.body.status)
            .toBe('proposed');

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();

        expect(tts)
            .toHaveBeenCalledTimes(2);

        const preservedFirst = await session
            .get('/audio/s0')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        const preservedSecond = await session
            .get('/audio/s1')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        const preservedRecording = await session
            .get('/audio')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        expect(
            preservedFirst.body.equals(
                firstClip.body,
            ),
        ).toBe(true);

        expect(
            preservedSecond.body.equals(
                secondClip.body,
            ),
        ).toBe(true);

        expect(
            preservedRecording.body.equals(
                recording.body,
            ),
        ).toBe(true);

        await session
            .post('/approve')
            .expect(409);

        await session
            .remove('/corrections/preview')
            .send({
                confirmationId:
                    preview.body.confirmationId,
            })
            .expect(204);

        await session
            .post('/approve')
            .expect(200);
    });

    it('recovers a failed AI correction without regenerating the original recording', async () => {
        const session = await preparedSession(
            'قَدَّرَ اللَّهُ الْخَيْرَ.',
        );

        tts.mockImplementationOnce(
            async () => audioResponse(
                tone,

                'original-request',
            ),
        );

        await session
            .post('/audio')
            .expect(200);

        gemini.mockClear();

        dictionary.mockImplementation(
            async () => correctionDictionary(),
        );

        const preview = await session
            .post('/corrections/preview')
            .send({
                wordIds: ['w0'],
            })
            .expect(200);

        gemini.mockImplementationOnce(
            async () => correctionResponse([
                {
                    wordId: 'w9999',

                    alias: 'قَدَّرْ',
                },
            ]),
        );

        const failed = await session
            .post('/corrections/confirm')
            .send({
                confirmationId:
                    preview.body.confirmationId,

                audioRevision:
                    preview.body.audioRevision,
            })
            .expect(502);

        expect(failed.body.failure.step)
            .toBe('pronunciation_correction');

        expect(failed.body.failure.recovery)
            .toBe('review');

        expect(failed.body.message)
            .toMatch(/\p{Script=Arabic}/u);

        await session
            .get('/audio')
            .buffer(true)
            .parse(parseAudio)
            .expect(200);

        await session
            .post('/retry')
            .send({
                failureId:
                    failed.body.failure.id,
            })
            .expect(409);

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        gemini.mockImplementationOnce(
            async () => correctionResponse([
                {
                    wordId: 'w0',

                    alias: 'قَدَّرْ',
                },
            ]),
        );

        const recovered = await session
            .post('/retry')
            .send({
                failureId:
                    failed.body.failure.id,

                usageChecked: true,
            })
            .expect(200);

        expect(recovered.body.status)
            .toBe('proposed');

        expect(gemini)
            .toHaveBeenCalledTimes(2);

        expect(tts)
            .toHaveBeenCalledTimes(1);

        expect(dictionaryWrite)
            .not.toHaveBeenCalled();

        expect(dictionaryCreate)
            .not.toHaveBeenCalled();
    });
});

describe('Reviewed Hadeeth with narrator and commentary', () => {
    const sanad = 'عَنْ عَدِيِّ بْنِ عَمِيرَةَ الْكِنْدِيِّ رَضِيَ اللَّهُ عَنْهُ، قَالَ: سَمِعْتُ رَسُولَ اللَّهِ صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ يَقُولُ:';
    const matn = '«مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ عَلَى عَمَلٍ، فَكَتَمَنَا مِخْيَطًا فَمَا فَوْقَهُ كَانَ غُلُولًا يَأْتِي بِهِ يَوْمَ الْقِيَامَةِ».';
    const hadeeth = [sanad, matn].join('\n');
    const draft = {
        title: 'الْأَمَانَةُ تَبْدَأُ مِنْ إِبْرَةٍ!',
        hadeeth: [hadeeth, 'رَوَاهُ مُسْلِمٌ (١٨٣٣).', 'مِخْيَطًا: إِبْرَةٌ.', 'Translation: hidden.'].join('\n'),
        text: 'الأمانة عظيمة.',
    };
    const reviewed = [draft.title, hadeeth, draft.text].join('\n');

    async function review(requiredTagIds = []) {
        const { body } = await api.post(BASE + '/sessions').send(draft).expect(201);
        const session = {
            post: path => api.post(CURRENT + path)
                .set('X-Session-Token', body.sessionToken),
        };
        const preview = await previewSession(session, { ...draft, requiredTagIds });
        expect(preview.sections).toEqual({ ...draft, hadeeth });
        expect(preview.counts.characters).toBe(Array.from(reviewed).length);
        return () => confirmSession(session, preview.confirmationId);
    }

    it('retains the entire reviewed text through speech even with conflicting Gemini classifications', async () => {
        const session = await createSession(draft.title);
        const preview = await previewSession(session, draft);
        expect(preview.sections.hadeeth).toBe(hadeeth);
        gemini.mockImplementationOnce(async body => {
            const input = JSON.parse(body.contents[0].parts[0].text);
            expect(input.sentences.map(item => item.text).join('')).toBe(reviewed);
            const protectedWords = input.sentences.filter(s => s.section === 'hadeeth')
                .flatMap(s => s.words.map(([id]) => id));
            expect(input.readOnlyWordIds).toEqual(expect.arrayContaining(protectedWords));
            return geminiResponse([{ wordId: 'w0', tag: 'calm' }], {
                vocalizedCommentary:'الْأَمَانَةُ عَظِيمَةٌ.',
                commentarySentenceIds: ['s1', 's3', 's3'],
                excludedSentenceIds: ['s1', 's2', 's3'],
                conjunctionWordIds: [protectedWords[0]],
                tashkeelAdjustments: [
                    { wordId: protectedWords[0], text: 'تغيير' },
                    { wordId: input.sentences.at(-1).words[0][0], text: 'الْأَمَانَةُ' },
                ],
            });
        });
        const result = await confirmSession(session, preview.confirmationId).expect(200);
        const expected = result.body.generatedScript;
        expect(expected.replace(/\[[^\]]+\] /gu,'')).toBe(reviewed.replace('الأمانة عظيمة.', 'الْأَمَانَةُ عَظِيمَةٌ.'));
        expect(result.body.preparationNotice).toBeUndefined();
        for(const sentence of result.body.sentences) expect(sentence.taggedText).toMatch(/\[[^\]]+\] /u);
        tts.mockImplementation(async () => audioResponse(tone, 'sample-' + tts.mock.calls.length));
        await session.post('/audio').expect(200);
        expect(tts.mock.calls.map(([body]) => body.text).join('')).toBe(expected);
        for (const [body] of tts.mock.calls.slice(1, 3)) {
            expect(body.pronunciation_dictionary_locators ?? []).toHaveLength(0);
        }
        expect(gemini).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['missing required tag', () => geminiResponse([{ wordId: 'w0', tag: 'calm' }])],
        ['opening pause', () => geminiResponse([{ wordId: 'w0', tag: 'pause' }])],
        ['empty output', () => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [] } }] })],
        ['duplicate adjustments', () => geminiResponse([{ wordId: 'w0', tag: 'calm' }], {
            tashkeelAdjustments: Array(2).fill({ wordId: 'w0', text: 'تغيير' }),
        })],
        ['missing opening', () => geminiResponse([])],
        ['duplicate target', () => geminiResponse([{ wordId: 'w0', tag: 'calm' }, { wordId: 'w0', tag: 'firm' }])],
        ['invented ID', () => geminiResponse([{ wordId: 'w999', tag: 'calm' }])],
        ['malformed JSON', () => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{' }] } }] })],
        ['invalid schema', () => geminiResponse([{ wordId: 'w0', tag: 'unlisted' }])],
        ['truncation', () => Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] })],
        ['invalid commentary change', () => geminiResponse([{ wordId: 'w0', tag: 'serious' }], {
            tashkeelAdjustments: [{ wordId: indexScript(reviewed).at(-1).words[0].id, text: '[injected]' }],
        })],
    ])('uses reviewed text without a second call on %s', async (_, respond) => {
        const confirm = await review(['pause', 'serious']);
        gemini.mockImplementationOnce(async () => respond());
        const { body } = await confirm().expect(200);
        expect(body.status).toBe('prepared');
        expect(body.generatedScript).toMatch(/^\[serious\] /);
        expect(body.generatedScript).toContain('[pause] ');
        expect(body.generatedScript.replace(/\[[a-z ]+\] /g, '')).toBe(reviewed);
        expect(body.preparationNotice).toBeTruthy();
        expect((await confirm().expect(200)).body).toEqual(body);
        expect(gemini).toHaveBeenCalledTimes(1);
        expect(tts).not.toHaveBeenCalled();
    });

    it('prepares the reviewed text with default tags if no custom tags are selected', async () => {
        const confirm = await review();
        gemini.mockImplementationOnce(async () => geminiResponse([]));
        const { body } = await confirm().expect(200);
        expect(body.generatedScript.replace(/\[[a-z ]+\] /g, '')).toBe(reviewed);
        expect(body.generatedScript).toContain('[measured] ');
        expect(body.generatedScript).toContain('[calm] ');
        expect(body.generatedScript).toContain('[reflective] ');
        expect(body.preparationNotice).toBeTruthy();
        expect(gemini).toHaveBeenCalledTimes(1);
    });

    it('retains commentary vowels when one direction is malformed and repairs missing section openings', async () => {
        const confirm = await review();
        gemini.mockImplementationOnce(async () =>
            geminiResponse(
                [
                    { wordId: 'w0', tag: 'solemn' },
                    { wordId: 'w999', tag: 'invented' },
                    { wordId: 'w0' },
                    null,
                ],
                { vocalizedCommentary: 'الْأَمَانَةُ عَظِيمَةٌ.' },
            ),
        );
        const { body } = await confirm().expect(200);
        expect(body.generatedScript).toContain('[solemn] ');
        expect(body.generatedScript).toContain('[reflective] الْأَمَانَةُ عَظِيمَةٌ.');
        expect(
            body.sentences
                .filter((s) => s.section === 'hadeeth')
                .map((s) => s.originalText)
                .join('')
                .trim(),
        ).toBe(hadeeth);
        expect(body.preparationNotice).toBeUndefined();
        expect(gemini).toHaveBeenCalledTimes(1);
        expect(tts).not.toHaveBeenCalled();
    });

    it('does not substitute a plan after a provider safety rejection', async () => {
        const confirm = await review();
        gemini.mockImplementationOnce(async () => Response.json({ candidates: [{ finishReason: 'SAFETY' }] }));
        const { body } = await confirm().expect(502);
        expect(body.failure).toMatchObject({ step: 'script_preparation', code: 'INVALID_OUTPUT' });
        expect(gemini).toHaveBeenCalledTimes(1);
        expect(tts).not.toHaveBeenCalled();
    });
});

describe('Religious narration preparation', () => {
    it('sends only the prepared narration to ElevenLabs', async () => {
        const text = [
            'الْأَمَانَةُ!',
            'عَنْ عَدِيِّ بْنِ عَمِيرَةَ، قَالَ:',
            '«مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ».',
            'رَوَاهُ مُسْلِمٌ (١٨٣٣).',
            'مِخْيَطًا: إِبْرَةٌ.',
            'الأمانة عظيمة.',
            'قَالَ وَكَتَبَ.',
        ].join('\n');

        const indexed = indexScript(text);

        const excluded = indexed.filter(
            sentence =>
                /رَوَاهُ|مِخْيَطًا:/u
                    .test(sentence.originalText),
        );

        const commentary = indexed.find(
            sentence =>
                sentence.originalText.includes(
                    'الأمانة عظيمة',
                ),
        );

        const conjunction = indexed
            .flatMap(sentence => sentence.words)
            .find(word => word.text === 'وَكَتَبَ');

        expect(excluded).toHaveLength(2);

        expect(commentary).toBeDefined();

        expect(conjunction).toBeDefined();

        gemini.mockImplementationOnce(
            async () => geminiResponse(
                [
                    {
                        wordId: 'w0',
                        tag: 'calm',
                    },
                ],
                {
                    excludedSentenceIds:
                        excluded.map(
                            sentence => sentence.id,
                        ),

                    commentarySentenceIds: [
                        commentary.id,
                    ],

                    tashkeelAdjustments: [
                        {
                            wordId:
                                commentary.words[0].id,

                            text:
                                'الْأَمَانَةُ',
                        },
                        {
                            wordId:
                                commentary.words[1].id,

                            text:
                                'عَظِيمَةٌ',
                        },
                    ],

                    conjunctionWordIds: [
                        conjunction.id,
                    ],
                },
            ),
        );

        let requestNumber = 0;

        tts.mockImplementation(async () => {
            requestNumber++;

            return audioResponse(
                tone,

                `religious-${requestNumber}`,
            );
        });

        const session = await createSession(text);

        const preview = await previewSession(
            session,
        );

        const prepared = await confirmSession(
            session,

            preview.confirmationId,
        ).expect(200);

        expect(prepared.body.generatedScript)
            .toContain('مَنِ اسْتَعْمَلْنَاهُ');

        expect(prepared.body.generatedScript)
            .toContain('الْأَمَانَةُ عَظِيمَةٌ');

        expect(prepared.body.generatedScript)
            .toContain('وَ كَتَبَ');

        expect(prepared.body.generatedScript)
            .not.toContain('رَوَاهُ');

        expect(prepared.body.generatedScript)
            .not.toContain('مِخْيَطًا:');

        await session
            .post('/audio')
            .expect(200);

        const spokenText = tts.mock.calls
            .map(([body]) => body.text)
            .join('\n');

        expect(spokenText)
            .toContain('عَنْ عَدِيِّ');

        expect(spokenText)
            .toContain('مَنِ اسْتَعْمَلْنَاهُ');

        expect(spokenText)
            .toContain('الْأَمَانَةُ عَظِيمَةٌ');

        expect(spokenText)
            .toContain('وَ كَتَبَ');

        expect(spokenText)
            .not.toContain('رَوَاهُ');

        expect(spokenText)
            .not.toContain('١٨٣٣');

        expect(spokenText)
            .not.toContain('مِخْيَطًا:');

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        expect(tts)
            .toHaveBeenCalledTimes(
                prepared.body.sentences.length,
            );
    });

    it('allows vocalization edits through preparation before explicit synthesis', async () => {
        const text =
            '«مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ».';

        const session = await createSession(text);

        const preview = await previewSession(
            session,
        );

        gemini.mockImplementationOnce(
            async () => geminiResponse(
                [
                    {
                        wordId: 'w0',
                        tag: 'calm',
                    },
                ],
                {
                    commentarySentenceIds: ['s0'],

                    tashkeelAdjustments: [
                        {
                            wordId: 'w0',
                            text: 'مَنْ',
                        },
                    ],
                },
            ),
        );

        tts.mockImplementationOnce(
            async () => audioResponse(
                tone,
                'protected-hadeeth-1',
            ),
        );

        const response = await confirmSession(
            session,
            preview.confirmationId,
        ).expect(200);

        const expectedScript =
            '«[calm] مَنْ اسْتَعْمَلْنَاهُ مِنْكُمْ».';

        expect(response.body.generatedScript)
            .toBe(expectedScript);

        expect(response.body.generatedScript)
            .toContain('مَنْ');

        expect(gemini)
            .toHaveBeenCalledTimes(1);

        expect(tts)
            .not.toHaveBeenCalled();

        await session
            .post('/audio')
            .expect(200);

        expect(tts)
            .toHaveBeenCalledTimes(1);

        const spokenText =
            tts.mock.calls[0][0].text;

        expect(spokenText)
            .toBe(expectedScript);

        expect(spokenText.replace('[calm] ', ''))
            .toBe(text.replace('مَنِ','مَنْ'));
    });
});

it('retakes one tagged sentence between adjacent request IDs and rejects stale changes', async () => {
    const session = await createSession('القول');
    const sections = {title:'القول',hadeeth:'الدين النصيحة.',text:'تأمل المعنى.'};
    const preview = await previewSession(session,sections);
    await confirmSession(session,preview.confirmationId).expect(200);
    await session.post('/script/review').send({
        scriptRevision:1,sections:{...sections,title:'[calm] القول'},
    }).expect(200);
    tts.mockImplementation(async () => audioResponse(tone,'req-'+tts.mock.calls.length));
    await session.post('/audio').expect(200);
    expect(tts).toHaveBeenCalledTimes(3);
    const retake = {audioRevision:1,sentenceId:'s1',taggedText:'[firm] الدين النصيحة.'};
    await session.post('/audio/retake').send({...retake,taggedText:'[firm] كلام آخر.'}).expect(422);
    expect(tts).toHaveBeenCalledTimes(3);
    const {body} = await session.post('/audio/retake').send(retake).expect(200);
    expect(body.audioRevision).toBe(2);
    expect(body.sentences[1].taggedText.trim()).toBe(retake.taggedText);
    expect(tts.mock.calls.at(-1)[0]).toMatchObject({
        previous_request_ids:['req-1'],next_request_ids:['req-3'],
    });
    await session.post('/audio/retake').send(retake).expect(409);
    expect(tts).toHaveBeenCalledTimes(4);
    await session.get('/audio').expect(200);
});
