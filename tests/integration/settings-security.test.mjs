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
    configureProviders,
    geminiMetadata,
    voices,
} from '../helpers/app.mjs';

describe('Settings migration and security', () => {
    it('archives legacy settings without assigning them to users', async () => {
        const repository = await import(
            '../../src/modules/settings/settings.repository.ts'
        );

        await db.collection('settings')
            .insertOne({
                _id: 'default',

                scriptTaggingPrompt:
                    'Legacy prompt',

                pronunciationFixerPrompt:
                    'Legacy correction prompt',

                elevenLabsApiKey: {
                    lastFour: '9999',
                },
            });

        await repository.initializeSettings();

        const legacy = await db
            .collection('settings_legacy_phase9')
            .findOne({
                _id: 'default',
            });

        expect(legacy)
            .not.toBeNull();

        const newUser = await login();

        const response = await newUser.client
            .get(`${BASE}/settings`)
            .expect(200);

        expect(
            response.body.elevenLabsApiKey,
        ).toBeNull();

        expect(response.body)
            .not.toHaveProperty(
                'scriptTaggingPrompt',
            );

        expect(response.body)
            .not.toHaveProperty(
                'pronunciationFixerPrompt',
            );

        // Startup migration must remain repeatable.
        await expect(
            repository.initializeSettings(),
        ).resolves.toBeUndefined();
    });

    it('rejects copying encrypted credentials between users', async () => {
        const second = await login();

        await configureProviders(
            second.client,
        );

        const firstSettings = await db
            .collection('user_settings')
            .findOne({
                _id: currentUserId,
            });

        const secondSettings = await db
            .collection('user_settings')
            .findOne({
                _id: second.user.id,
            });

        const service = await import(
            '../../src/modules/settings/settings.service.ts'
        );

        const tampered = {
            ...secondSettings,

            elevenLabsApiKey:
                firstSettings.elevenLabsApiKey,
        };

        expect(() =>
            service.decryptProviderKey(
                tampered,

                'elevenLabsApiKey',
            ),
        ).toThrow();
    });

    it('rejects provider field substitution', async () => {
        const settings = await db
            .collection('user_settings')
            .findOne({
                _id: currentUserId,
            });

        const service = await import(
            '../../src/modules/settings/settings.service.ts'
        );

        expect(() =>
            service.decryptProviderKey(
                {
                    ...settings,

                    geminiApiKey:
                        settings.elevenLabsApiKey,
                },

                'geminiApiKey',
            ),
        ).toThrow();
    });

    it('prevents partial saves when the second credential fails', async () => {
        geminiMetadata.mockImplementationOnce(
            async () => Response.json({
                name:
                    'models/gemini-3.5-flash-lite',

                supportedGenerationMethods: [
                    'generateContent',
                ],
            }),
        );

        voices.mockImplementationOnce(
            async () => Response.json(
                {
                    detail: {
                        status:
                            'invalid_api_key',
                    },
                },

                {
                    status: 401,
                },
            ),
        );

        await api
            .patch(`${BASE}/settings`)
            .send({
                geminiApiKey:
                    'replacement-gemini-7777',

                elevenLabsApiKey:
                    'replacement-eleven-9999',
            })
            .expect(422);

        const response = await api
            .get(`${BASE}/settings`)
            .expect(200);

        expect(response.body.geminiApiKey)
            .toBe('********5678');

        expect(response.body.elevenLabsApiKey)
            .toBe('********1234');
    });

    it('never exposes raw credentials in settings responses', async () => {
        const secret =
            'new-secret-gemini-key-9321';

        const response = await api
            .patch(`${BASE}/settings`)
            .send({
                geminiApiKey: secret,
            })
            .expect(200);

        const serialized =
            JSON.stringify(response.body);

        expect(serialized)
            .not.toContain(secret);

        expect(serialized)
            .not.toContain('ciphertext');

        expect(serialized)
            .not.toContain('authTag');

        expect(serialized)
            .not.toContain('credentialVersion');
    });
});