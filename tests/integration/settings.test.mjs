import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    api,
    db,
    BASE,
    FAKE_KEY,
    currentUserId
} from '../helpers/app.mjs';

describe('Settings API', () => {
    it('stores encrypted credentials and returns masked values', async () => {
        const response = await api
            .get(`${BASE}/settings`)
            .expect(200);

        expect(
            response.body.elevenLabsApiKey,
        ).toBe('********1234');

        expect(
            JSON.stringify(response.body),
        ).not.toContain(FAKE_KEY);

        const stored = await db
            .collection('user_settings')
            .findOne({
                _id: currentUserId,
            });

        expect(
            JSON.stringify(stored),
        ).not.toContain(FAKE_KEY);

        expect(
            stored.elevenLabsApiKey.encrypted,
        ).toEqual(
            expect.objectContaining({
                iv: expect.any(String),

                ciphertext: expect.any(String),

                authTag: expect.any(String),
            }),
        );
    });

    it('prevents masked keys from overwriting real credentials', async () => {
        await api
            .patch(`${BASE}/settings`)
            .send({
                elevenLabsApiKey:
                    '********1234',
            })
            .expect(422);

        const response = await api
            .get(`${BASE}/settings`)
            .expect(200);

        expect(
            response.body.elevenLabsApiKey,
        ).toBe('********1234');
    });

    it('preserves unrelated settings during partial updates', async () => {
        const response = await api
            .patch(`${BASE}/settings`)
            .send({
                voiceSettings: {
                    stability: 0.7,
                },
            })
            .expect(200);

        expect(
            response.body.voiceSettings,
        ).toEqual({
            stability: 0.7,

            similarity_boost: 0.8,
        });

        expect(
            response.body.selectedVoiceId,
        ).toBe('voice-test');

        expect(
            response.body.elevenLabsApiKey,
        ).toBe('********1234');
    });

    it('returns Arabic validation errors', async () => {
        const response = await api
            .patch(`${BASE}/settings`)
            .send({
                voiceSettings: {
                    stability: 5,
                },
            })
            .expect(422);

        expect(response.body.code)
            .toBe('VALIDATION');

        expect(response.body.message)
            .toMatch(/\p{Script=Arabic}/u);

        expect(response.body.errors.length)
            .toBeGreaterThan(0);

        for (const error of response.body.errors) {
            expect(error.message)
                .toMatch(/\p{Script=Arabic}/u);
        }
    });
});