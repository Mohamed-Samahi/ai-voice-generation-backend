import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    api,
    BASE,
    login,
    createSession,
    preparedSession,
    configureProviders,
    providerError,
    gemini,
    tts,
    dictionary,
} from '../helpers/app.mjs';

describe('Provider account isolation', () => {
    it('uses the correct Gemini and ElevenLabs keys for concurrent users', async () => {
        const userA = await login();

        const userB = await login();

        const geminiA =
            'user-a-gemini-key-1111';

        const geminiB =
            'user-b-gemini-key-2222';

        const elevenA =
            'user-a-elevenlabs-key-3333';

        const elevenB =
            'user-b-elevenlabs-key-4444';

        await configureProviders(
            userA.client,

            {
                geminiKey: geminiA,

                elevenLabsKey: elevenA,

                dictionaryId: null,
            },
        );

        await configureProviders(
            userB.client,

            {
                geminiKey: geminiB,

                elevenLabsKey: elevenB,

                voiceId: 'another-voice',

                dictionaryId: null,
            },
        );

        const [first, second] =
            await Promise.all([
                preparedSession(
                    'الْحَمْدُ لِلَّهِ.',
                    userA.client,
                ),

                preparedSession(
                    'سُبْحَانَ اللَّهِ.',
                    userB.client,
                ),
            ]);

        const geminiCalls =
            gemini.mock.calls;

        expect(geminiCalls)
            .toHaveLength(2);

        const firstGemini = geminiCalls.find(
            ([body]) =>
                JSON.stringify(body)
                    .includes('الْحَمْدُ'),
        );

        const secondGemini = geminiCalls.find(
            ([body]) =>
                JSON.stringify(body)
                    .includes('سُبْحَانَ'),
        );

        expect(
            firstGemini[1]
                .headers['x-goog-api-key'],
        ).toBe(geminiA);

        expect(
            secondGemini[1]
                .headers['x-goog-api-key'],
        ).toBe(geminiB);

        tts.mockImplementation(
            async () => providerError(
                504,
                'timeout',
            ),
        );

        await Promise.all([
            first.post('/audio')
                .expect(504),

            second.post('/audio')
                .expect(504),
        ]);

        expect(tts)
            .toHaveBeenCalledTimes(2);

        const firstTts =
            tts.mock.calls.find(
                ([body]) =>
                    body.text.includes(
                        'الْحَمْدُ',
                    ),
            );

        const secondTts =
            tts.mock.calls.find(
                ([body]) =>
                    body.text.includes(
                        'سُبْحَانَ',
                    ),
            );

        expect(
            firstTts[1].headers['xi-api-key'],
        ).toBe(elevenA);

        expect(
            secondTts[1].headers['xi-api-key'],
        ).toBe(elevenB);

        expect(firstTts[2].pathname)
            .toContain('voice-test');

        expect(secondTts[2].pathname)
            .toContain('another-voice');
    });

    it('does not send Gemini requests before onboarding is complete', async () => {
        const user = await login();

        const session = await createSession(
            'الْحَمْدُ لِلَّهِ.',

            user.client,
        );

        const response = await session
            .post('/preview')
            .send({})
            .expect(409);

        expect(response.body.code)
            .toBe('GEMINI_KEY_REQUIRED');

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('omits dictionary properties when no dictionary exists', async () => {
        await api
            .patch(`${BASE}/settings`)
            .send({
                dictionaryId: null,
            })
            .expect(200);

        const session =
            await preparedSession();

        tts.mockImplementationOnce(
            async () => providerError(
                504,
                'timeout',
            ),
        );

        await session
            .post('/audio')
            .expect(504);

        const body =
            tts.mock.calls[0][0];

        expect(body)
            .not.toHaveProperty(
                'pronunciation_dictionary_locators',
            );

        expect(dictionary)
            .not.toHaveBeenCalled();
    });

    it('blocks mixed provider accounts during recovery', async () => {
        const session =
            await preparedSession();

        tts.mockImplementationOnce(
            async () => providerError(
                504,
                'timeout',
            ),
        );

        const failure = await session
            .post('/audio')
            .expect(504);

        await api
            .patch(`${BASE}/settings`)
            .send({
                elevenLabsApiKey:
                    'another-provider-account-7777',

                selectedVoiceId:
                    'another-voice',
            })
            .expect(200);

        const retry = await session
            .post('/retry')
            .send({
                failureId:
                    failure.body.failure.id,

                usageChecked: true,
            })
            .expect(409);

        expect(retry.body.code)
            .toBe(
                'PROVIDER_CREDENTIALS_CHANGED',
            );

        expect(tts)
            .toHaveBeenCalledTimes(1);
    });

    it('does not regenerate automatically when credentials are revoked', async () => {
        const session =
            await preparedSession();

        tts.mockImplementation(
            async () => providerError(
                401,
                'invalid_api_key',
            ),
        );

        const response = await session
            .post('/audio')
            .expect(409);

        expect(response.body.code)
            .toBe('PROVIDER_AUTH');

        expect(tts)
            .toHaveBeenCalledTimes(1);
    });
});