import {
    describe,
    it,
    expect,
    vi,
} from 'vitest';

import {
    randomUUID,
} from 'node:crypto';

import {
    api,
    BASE,
    createSession,
    previewSession,
    confirmSession,
    gemini,
    geminiResponse,
    geminiMetadata,
    voices,
    dictionary,
    dictionaryList,
    tts,
} from '../helpers/app.mjs';

describe('Generation confirmation workflow', () => {
    it('builds a complete summary without contacting either provider', async () => {
        const text =
            'الْحَمْدُ لِلَّهِ.\nسُبْحَانَ اللَّهِ.';

        const session = await createSession(
            text,
        );

        globalThis.fetch.mockClear();

        const preview = await previewSession(
            session,

            {
                deliveryStyle: 'emotional',

                requiredTagIds: [
                    'solemn',
                    'emotional',
                ],
            },
        );

        expect(preview.counts)
            .toEqual({
                words: 4,

                characters:
                    Array.from(text).length,

                sentences: 2,
            });

        expect(preview.voice.id)
            .toBe('voice-test');

        expect(preview.voice.name)
            .toBe('Test Voice');

        expect(preview.deliveryStyle.label)
            .toBe('مؤثر');

        expect(preview.requiredTags)
            .toHaveLength(2);

        expect(preview.dictionary)
            .toEqual({
                enabled: true,

                id: 'dictionary-test',
            });

        expect(preview.usageNotice)
            .toContain('Gemini');

        expect(preview.usageNotice)
            .toContain('ElevenLabs');

        expect(preview)
            .not.toHaveProperty('estimatedCredits');

        expect(preview)
            .not.toHaveProperty('estimatedPrice');

        expect(globalThis.fetch)
            .not.toHaveBeenCalled();

        expect(geminiMetadata)
            .not.toHaveBeenCalled();

        expect(voices)
            .not.toHaveBeenCalled();

        expect(dictionaryList)
            .not.toHaveBeenCalled();

        expect(dictionary)
            .not.toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('rejects generation without a confirmation ID', async () => {
        const session = await createSession();

        await session
            .post('/script')
            .send({})
            .expect(422);

        await session
            .post('/audio')
            .expect(409);

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('rejects fabricated confirmation IDs', async () => {
        const session = await createSession();

        await previewSession(session);

        const response = await confirmSession(
            session,

            randomUUID(),
        ).expect(409);

        expect(response.body.code)
            .toBe('PREVIEW_STALE');

        expect(gemini)
            .not.toHaveBeenCalled();
    });

    it('dismisses a preview without spending provider usage', async () => {
        const session = await createSession();

        const preview = await previewSession(
            session,
        );

        await session
            .remove('/preview')
            .send({
                confirmationId:
                    preview.confirmationId,
            })
            .expect(204);

        await confirmSession(
            session,

            preview.confirmationId,
        ).expect(409);

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('invalidates a previous confirmation when editing the script', async () => {
        const session = await createSession();

        const first = await previewSession(
            session,
        );

        const updatedText =
            'سُبْحَانَ اللَّهِ.';

        const second = await previewSession(
            session,

            {
                text: updatedText,

                deliveryStyle: 'balanced',
            },
        );

        expect(second.confirmationId)
            .not.toBe(first.confirmationId);

        await confirmSession(
            session,

            first.confirmationId,
        ).expect(409);

        expect(gemini)
            .not.toHaveBeenCalled();

        const result = await confirmSession(
            session,

            second.confirmationId,
        ).expect(200);

        expect(result.body.generatedScript)
            .toBe('[calm] ' + updatedText);

        expect(gemini)
            .toHaveBeenCalledTimes(1);
    });

    it('invalidates confirmation when saved settings change', async () => {
        const session = await createSession();

        const preview = await previewSession(
            session,
        );

        await api
            .patch(`${BASE}/settings`)
            .send({
                selectedVoiceId:
                    'another-voice',
            })
            .expect(200);

        const stale = await confirmSession(
            session,

            preview.confirmationId,
        ).expect(409);

        expect(stale.body.code)
            .toBe('PREVIEW_STALE');

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();

        const updated = await previewSession(
            session,
        );

        expect(updated.voice.id)
            .toBe('another-voice');
    });

    it('prevents confirmation IDs from being reused across sessions', async () => {
        const first = await createSession();

        const second = await createSession();

        const preview = await previewSession(
            first,
        );

        await confirmSession(
            second,

            preview.confirmationId,
        ).expect(409);

        expect(gemini)
            .not.toHaveBeenCalled();
    });

    it('prevents concurrent confirmation from duplicating Gemini usage', async () => {
        const session = await createSession();

        const preview = await previewSession(
            session,
        );

        let release;

        const pending = new Promise(resolve => {
            release = resolve;
        });

        gemini.mockImplementationOnce(
            async () => pending,
        );

        const first = confirmSession(
            session,

            preview.confirmationId,
        ).then(response => response);

        try {
            await vi.waitFor(() => {
                expect(gemini)
                    .toHaveBeenCalledTimes(1);
            }, {
                timeout: 5_000,
            });

            const duplicate =
                await confirmSession(
                    session,

                    preview.confirmationId,
                ).expect(409);

            expect(duplicate.body.code)
                .toBe('BUSY');

            expect(gemini)
                .toHaveBeenCalledTimes(1);
        } finally {
            release(geminiResponse());

            const completed = await first;

            expect(completed.status)
                .toBe(200);
        }

        await confirmSession(
            session,

            preview.confirmationId,
        ).expect(200);

        expect(gemini)
            .toHaveBeenCalledTimes(1);
    });

    it('prevents changing narration after a recording has started', async () => {
        const session = await createSession();

        const preview = await previewSession(
            session,
        );

        await confirmSession(
            session,

            preview.confirmationId,
        ).expect(200);

        const result = await session
            .post('/preview')
            .send({
                deliveryStyle: 'energetic',
            })
            .expect(409);

        expect(result.body.code)
            .toBe('GENERATION_LOCKED');

        expect(gemini)
            .toHaveBeenCalledTimes(1);
    });
});