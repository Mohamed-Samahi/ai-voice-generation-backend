import {
    preparedSession,
    dictionary,
    dictionaryWrite,
    correctionDictionary,
    correctionResponse,
    gemini,
    tts,
    audioResponse,
} from './app.mjs';

export function mockMutableDictionary() {
    let rules = [];

    let version = 'version-1';

    dictionary.mockImplementation(
        async () =>
            correctionDictionary(
                rules,
                {
                    latest_version_id: version,
                },
            ),
    );

    dictionaryWrite.mockImplementation(
        async body => {
            for (const next of body.rules) {
                const index = rules.findIndex(
                    rule =>
                        rule.string_to_replace ===
                        next.string_to_replace,
                );

                if (index === -1) {
                    rules.push(next);
                } else {
                    rules[index] = next;
                }
            }

            version = 'version-2';

            return Response.json({
                id: 'dictionary-test',

                version_id: version,

                version_rules_num:
                    rules.length,
            });
        },
    );
}

export async function seedRecording(
    count = 3,
) {
    const text = Array(count)
        .fill('عَلَمٌ خَبَرٌ كِتَابٌ قَلَمٌ بَيْتٌ.')
        .join('\n');

    const session = await preparedSession(text);

    const store = await import(
        '../../src/modules/sessions/session.store.ts'
    );

    const stored =
        store.getSession(session.token);

    for (const sentence of stored.sentences) {
        sentence.status = 'completed';

        sentence.requestId =
            `original-${sentence.index}`;

        sentence.generatedAt = new Date();

        store.saveSentenceAudio(
            session.token,

            sentence.id,

            Buffer.from(
                `original-audio-${sentence.index}`,
            ),
        );
    }

    store.saveFinalAudio(
        session.token,

        Buffer.from('original-recording'),
    );

    stored.speechConfig = Object.freeze({
        voiceId: 'voice-test',

        stability: 0.5,

        similarityBoost: 0.8,

        dictionaryId: 'dictionary-test',

        dictionaryVersionId: 'version-1',
    });

    stored.dictionaryVersionId = 'version-1';

    stored.status = 'reviewing';

    gemini.mockClear();

    tts.mockClear();

    dictionary.mockClear();

    mockMutableDictionary();

    let request = 0;

    tts.mockImplementation(
        async () => {
            request++;

            return audioResponse(
                Buffer.from(`corrected-${request}`),

                `corrected-request-${request}`,
            );
        },
    );

    return {
        session,
        store,
        stored,
    };
}

export async function proposeCorrection(
    session,
    stored,
    wordIds,
) {
    const aliases = [
        'عَلَمْ',
        'خَبَرْ',
        'كِتَابْ',
        'قَلَمْ',
        'بَيْتْ',
    ];

    const corrections = wordIds.map(
        wordId => {
            for (const sentence of stored.sentences) {
                const index =
                    sentence.words.findIndex(
                        word => word.id === wordId,
                    );

                if (index !== -1) {
                    return {
                        wordId,
                        alias: aliases[index],
                    };
                }
            }

            throw new Error(
                `Unknown test word ${wordId}`,
            );
        },
    );

    const preview = await session
        .post('/corrections/preview')
        .send({ wordIds })
        .expect(200);

    gemini.mockImplementationOnce(
        async () =>
            correctionResponse(corrections),
    );

    const body = {
        confirmationId:
            preview.body.confirmationId,

        audioRevision:
            preview.body.audioRevision,
    };

    await session
        .post('/corrections/confirm')
        .send(body)
        .expect(200);

    return body;
}