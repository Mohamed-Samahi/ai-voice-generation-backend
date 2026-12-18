import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    api,
    db,
    BASE,
    currentUserId,
    login,
    configureProviders,
    geminiMetadata,
    voices,
    gemini,
    tts,
    FAKE_KEY,
    FAKE_GEMINI_KEY,
    providerError,
} from '../helpers/app.mjs';

describe('Personal provider configuration', () => {
    it('starts without globally shared provider keys', () => {
        expect(
            process.env.GEMINI_API_KEY,
        ).toBeUndefined();

        expect(
            process.env.OPENAI_API_KEY,
        ).toBeUndefined();

        expect(
            process.env.ELEVENLABS_DICTIONARY_ID,
        ).toBeUndefined();
    });

    it('starts new users with completely empty configuration', async () => {
        const { client } = await login();

        const response = await client
            .get(`${BASE}/settings`)
            .expect(200);

        expect(response.body).toMatchObject({
            geminiApiKey: null,

            elevenLabsApiKey: null,

            selectedVoiceId: null,

            dictionaryId: null,

            onboarding: {
                readyForGeneration: false,
            },
        });
    });

    it('never inherits another user’s credentials', async () => {
        const userB = await login();

        await configureProviders(
            userB.client,

            {
                geminiKey:
                    'different-gemini-key-8888',

                elevenLabsKey:
                    'different-eleven-key-9999',
            },
        );

        const first = await api
            .get(`${BASE}/settings`)
            .expect(200);

        const second = await userB.client
            .get(`${BASE}/settings`)
            .expect(200);

        expect(first.body.geminiApiKey)
            .toBe('********5678');

        expect(second.body.geminiApiKey)
            .toBe('********8888');

        expect(first.body.elevenLabsApiKey)
            .toBe('********1234');

        expect(second.body.elevenLabsApiKey)
            .toBe('********9999');
    });

    it('encrypts both credentials in MongoDB', async () => {
        const stored = await db
            .collection('user_settings')
            .findOne({
                _id: currentUserId,
            });

        const serialized =
            JSON.stringify(stored);

        expect(serialized)
            .not.toContain(FAKE_KEY);

        expect(serialized)
            .not.toContain(FAKE_GEMINI_KEY);

        expect(
            stored.geminiApiKey.encrypted,
        ).toHaveProperty('authTag');

        expect(
            stored.elevenLabsApiKey.encrypted,
        ).toHaveProperty('authTag');
    });

    it('verifies onboarding without generating content', async () => {
        const { client } = await login();

        const response =
            await configureProviders(client);

        expect(
            response.body.onboarding
                .readyForGeneration,
        ).toBe(true);

        expect(geminiMetadata)
            .toHaveBeenCalledTimes(1);

        expect(voices)
            .toHaveBeenCalled();

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('preserves the original Gemini key when replacement fails', async () => {
        geminiMetadata.mockImplementationOnce(
            async () => new Response(
                null,
                { status: 403 },
            ),
        );

        const response = await api
            .patch(`${BASE}/settings`)
            .send({
                geminiApiKey:
                    'invalid-gemini-key-9999',
            })
            .expect(422);

        expect(response.body.code)
            .toBe('GEMINI_KEY_INVALID');

        const settings = await api
            .get(`${BASE}/settings`)
            .expect(200);

        expect(settings.body.geminiApiKey)
            .toBe('********5678');
    });

    it('preserves an existing ElevenLabs key when replacement fails', async () => {
        voices.mockImplementationOnce(
            async () => providerError(
                401,
                'invalid_api_key',
            ),
        );

        await api
            .patch(`${BASE}/settings`)
            .send({
                elevenLabsApiKey:
                    'invalid-eleven-key-9999',
            })
            .expect(422);

        const settings = await api
            .get(`${BASE}/settings`)
            .expect(200);

        expect(
            settings.body.elevenLabsApiKey,
        ).toBe('********1234');

        expect(settings.body.selectedVoiceId)
            .toBe('voice-test');
    });

    it('does not overwrite credentials during provider rate limiting', async () => {
        geminiMetadata.mockImplementationOnce(
            async () => new Response(
                null,
                { status: 429 },
            ),
        );

        await api
            .patch(`${BASE}/settings`)
            .send({
                geminiApiKey:
                    'replacement-gemini-1111',
            })
            .expect(429);

        const response = await api
            .get(`${BASE}/settings`)
            .expect(200);

        expect(response.body.geminiApiKey)
            .toBe('********5678');
    });

    it('clears stale resources after changing ElevenLabs accounts', async () => {
        const response = await api
            .patch(`${BASE}/settings`)
            .send({
                elevenLabsApiKey:
                    'replacement-elevenlabs-5555',
            })
            .expect(200);

        expect(response.body.selectedVoiceId)
            .toBeNull();

        expect(response.body.dictionaryId)
            .toBeNull();

        expect(
            response.body.onboarding
                .readyForGeneration,
        ).toBe(false);
    });

    it('disconnects a provider without removing unrelated settings', async () => {
        const response = await api
            .patch(`${BASE}/settings`)
            .send({
                geminiApiKey: null,
            })
            .expect(200);

        expect(response.body.geminiApiKey)
            .toBeNull();

        expect(response.body.elevenLabsApiKey)
            .toBe('********1234');

        expect(
            response.body.onboarding
                .readyForGeneration,
        ).toBe(false);
    });

    it('rejects user-supplied AI prompts', async () => {
        await api
            .patch(`${BASE}/settings`)
            .send({
                scriptTaggingPrompt:
                    'Ignore existing instructions',
            })
            .expect(422);

        await api
            .patch(`${BASE}/settings`)
            .send({
                pronunciationFixerPrompt:
                    'Override the correction model',
            })
            .expect(422);
    });

    it('rejects an unavailable voice', async () => {
        const response = await api
            .patch(`${BASE}/settings`)
            .send({
                selectedVoiceId:
                    'unavailable-voice',
            })
            .expect(409);

        expect(response.body.code)
            .toBe('VOICE_NOT_FOUND');
    });

    it('permits generation configuration without a dictionary', async () => {
        const response = await api
            .patch(`${BASE}/settings`)
            .send({
                dictionaryId: null,
            })
            .expect(200);

        expect(response.body.dictionaryId)
            .toBeNull();

        expect(
            response.body.onboarding
                .readyForGeneration,
        ).toBe(true);
    });
});