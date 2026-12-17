import assert from 'node:assert/strict';

const base = `http://127.0.0.1:${process.env.PORT}/api/v1`;

const text = 'عَلَمٌ عَلَمٌ عِلْمٌ. عُلِمَ الْخَبَرُ؟';

let token;

async function call(path, method = 'GET', body) {
    const res = await fetch(base + path, {
        method,

        headers: {
            'Content-Type': 'application/json',

            ...(token && {
                'X-Session-Token': token,
            }),
        },

        body: JSON.stringify(body),
    });

    if (!res.ok) {
        throw new Error(
            `${res.status} ${await res.text()}`,
        );
    }

    if (res.status !== 204) {
        return res.json();
    }
}

assert.equal(
    process.env.LLM_PROVIDER ?? 'gemini',
    'gemini',
);

const settings = await call('/settings');

assert.ok(!('llmApiKey' in settings));

// Initialize the prompt only if it hasn't been configured.
if (!settings.scriptTaggingPrompt.trim()) {
    await call('/settings', 'PATCH', {
        scriptTaggingPrompt:
            'Use dignified Arabic narration. Start naturally, keep Hadith calm and reverent, and build emotion gradually in commentary. Avoid whispering and shouting.',
    });
}

const session = await call(
    '/sessions',
    'POST',
    { text },
);

token = session.sessionToken;

try {
    const prepare = () =>
        call('/sessions/current/script', 'POST');

    const result = await prepare();

    // Verify successful preparation.
    assert.equal(result.status, 'prepared');

    // Verify exact Arabic text and Tashkeel preservation.
    assert.equal(
        result.generatedScript.replace(/\[[a-z]+\] /g, ''),
        text,
    );

    // Verify repeated words have unique occurrence IDs.
    const words = result.sentences.flatMap(
        sentence => sentence.words,
    );

    assert.equal(words[0].text, words[1].text);

    assert.notEqual(words[0].id, words[1].id);

    // Verify the prepared script is reused.
    assert.deepEqual(await prepare(), result);

    console.log(
        'Phase 5 passed',
        result.generatedScript,
    );
} finally {
    await call('/sessions/current', 'DELETE');
}