import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    api,
    BASE,
    createSession,
    gemini,
    tts,
} from '../helpers/app.mjs';

describe('Session resource management', () => {
    it('releases session capacity after repeated workflow creation and deletion', async () => {
        const maximum =
            Number(process.env.MAX_ACTIVE_SESSIONS);

        for (let cycle = 0; cycle < 3; cycle++) {
            const active = [];

            for (
                let index = 0;
                index < maximum;
                index++
            ) {
                active.push(
                    await createSession(),
                );
            }

            const blocked = await api
                .post(`${BASE}/sessions`)
                .send({
                    text: 'الْحَمْدُ لِلَّهِ.',
                })
                .expect(429);

            expect(blocked.body.code)
                .toBe('SESSION_LIMIT');

            for (const session of active) {
                await session
                    .remove()
                    .expect(204);

                await session
                    .get()
                    .expect(404);
            }
        }

        const finalSession =
            await createSession();

        await finalSession
            .get()
            .expect(200);

        expect(gemini)
            .not.toHaveBeenCalled();

        expect(tts)
            .not.toHaveBeenCalled();
    });

    it('releases audio buffers and prevents access using deleted tokens', async () => {
        const store = await import(
            '../../src/modules/sessions/session.store.ts'
        );

        const maximum =
            Number(
                process.env.MAX_SESSION_AUDIO_MB,
            ) * 1024 * 1024;

        const clip = Buffer.alloc(
            512 * 1024,
            1,
        );

        for (let cycle = 0; cycle < 10; cycle++) {
            const session =
                await createSession();

            expect(
                store.getRemainingAudioBytes(
                    session.token,
                ),
            ).toBe(maximum);

            store.saveSentenceAudio(
                session.token,
                's0',
                clip,
            );

            store.saveFinalAudio(
                session.token,
                clip,
            );

            expect(
                store.getRemainingAudioBytes(
                    session.token,
                ),
            ).toBe(
                maximum - clip.length * 2,
            );

            await session
                .remove()
                .expect(204);

            expect(() =>
                store.getFinalAudio(
                    session.token,
                ),
            ).toThrow('SESSION_MISSING');

            expect(() =>
                store.getSentenceAudio(
                    session.token,
                    's0',
                ),
            ).toThrow('SESSION_MISSING');
        }
    });

    it('rejects audio exceeding the configured session budget without damaging existing audio', async () => {
        const store = await import(
            '../../src/modules/sessions/session.store.ts'
        );

        const session =
            await createSession();

        const original =
            Buffer.from('existing-recording');

        store.saveFinalAudio(
            session.token,
            original,
        );

        const remaining =
            store.getRemainingAudioBytes(
                session.token,
            );

        const oversized = Buffer.alloc(
            remaining + original.length + 1,
        );

        expect(() =>
            store.saveSentenceAudio(
                session.token,

                's0',

                oversized,
            ),
        ).toThrow('AUDIO_LIMIT');

        expect(
            store.getFinalAudio(
                session.token,
            ).equals(original),
        ).toBe(true);

        expect(
            store.getRemainingAudioBytes(
                session.token,
            ),
        ).toBe(remaining);
    });

    it('expires an inactive workflow and releases its capacity', async () => {
        const store = await import(
            '../../src/modules/sessions/session.store.ts'
        );

        const session =
            await createSession();

        const stored =
            store.getSession(session.token);

        store.saveFinalAudio(
            session.token,

            Buffer.from('temporary-audio'),
        );

        stored.expiresAt =
            new Date(Date.now() - 1);

        await session
            .get()
            .expect(404);

        await session
            .get('/audio')
            .expect(404);

        expect(() =>
            store.getFinalAudio(
                session.token,
            ),
        ).toThrow('SESSION_MISSING');

        const replacement =
            await createSession();

        await replacement
            .get()
            .expect(200);
    });

    it('replaces existing clips without counting the old buffer twice', async () => {
        const store = await import(
            '../../src/modules/sessions/session.store.ts'
        );

        const session =
            await createSession();

        const initial =
            store.getRemainingAudioBytes(
                session.token,
            );

        store.saveSentenceAudio(
            session.token,
            's0',
            Buffer.alloc(1000),
        );

        store.saveSentenceAudio(
            session.token,
            's0',
            Buffer.alloc(2000),
        );

        expect(
            store.getRemainingAudioBytes(
                session.token,
            ),
        ).toBe(initial - 2000);

        store.saveFinalAudio(
            session.token,
            Buffer.alloc(3000),
        );

        expect(
            store.getRemainingAudioBytes(
                session.token,
            ),
        ).toBe(initial - 5000);

        // Replacing a clip invalidates the
        // previously merged recording.
        store.saveSentenceAudio(
            session.token,
            's0',
            Buffer.alloc(1500),
        );

        expect(
            store.getRemainingAudioBytes(
                session.token,
            ),
        ).toBe(initial - 1500);

        expect(
            store.hasFinalAudio(
                session.token,
            ),
        ).toBe(false);
    });
});