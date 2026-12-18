import assert from 'node:assert/strict';

import {
    getDictionary,
} from '../src/shared/elevenlabs/elevenlabs.resources.ts';

import {
    synthesizeSpeech,
} from '../src/shared/elevenlabs/elevenlabs.tts.ts';

if (
    process.argv[2] !== '--spend-credits'
) {
    throw new Error(
        'Live testing requires explicit --spend-credits confirmation.',
    );
}

const apiKey =
    process.env.ELEVENLABS_LIVE_KEY?.trim();

const voiceId =
    process.env.ELEVENLABS_LIVE_VOICE_ID?.trim();

const dictionaryId =
    process.env.ELEVENLABS_LIVE_DICTIONARY_ID?.trim();

if (!apiKey || !voiceId || !dictionaryId) {
    throw new Error(
        'Missing ElevenLabs live test configuration.',
    );
}

const signal = AbortSignal.timeout(90_000);

try {
    console.log('Checking dictionary access...');

    const dictionary = await getDictionary(
        apiKey,
        dictionaryId,
        signal,
    );

    assert.ok(dictionary.versionId);

    console.log('Dictionary access verified.');

    console.log(
        'Submitting one short speech generation request...',
    );

    const result = await synthesizeSpeech({
        apiKey,

        text: '[calm] سَلَامٌ عَلَيْكُمْ.',

        config: {
            voiceId,

            stability: 0.5,

            similarityBoost: 0.8,

            dictionaryId,

            dictionaryVersionId:
                dictionary.versionId,
        },

        previousRequestIds: [],

        maxBytes: 2 * 1024 * 1024,

        signal,
    });

    assert.ok(
        result.audio.length > 0,
        'Empty audio response',
    );

    assert.ok(
        result.requestId,
        'Missing provider request ID',
    );

    console.log(
        'ElevenLabs live smoke test passed.',
    );

    console.log({
        audioBytes: result.audio.length,

        requestIdReceived: true,

        dictionaryVerified: true,

        speechRequests: 1,
    });
} catch (error) {
    console.error(
        'ElevenLabs live smoke test failed.',
    );

    console.error({
        code: error?.code ?? 'UNKNOWN',

        message:
            error?.publicMessage ??
            'Unexpected provider failure',
    });

    console.error(
        'No automatic retry will be attempted.',
    );

    process.exitCode = 1;
}