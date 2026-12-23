import { afterEach, expect, it, vi } from 'vitest';
import { createSession } from '../../src/modules/sessions/session.service.ts';
import { shutdownSessionStore } from '../../src/modules/sessions/session.store.ts';
import { previewGeneration } from '../../src/modules/scripts/generation-preview.service.ts';
import { prepareScript } from '../../src/modules/scripts/script.service.ts';
import { generateAudio } from '../../src/modules/audio/audio.service.ts';
import { generateJson } from '../../src/shared/ai/generate-json.ts';
import { synthesizeSpeech } from '../../src/shared/elevenlabs/elevenlabs.tts.ts';

vi.mock('../../src/modules/settings/generation-settings.ts', () => ({
    getGenerationSettings: async () => ({
        selectedVoiceId: 'test',
        voiceSettings: { stability: 0.5, similarity_boost: 0.8 },
        revision: 1,
        credentialVersion: 'v1',
        dictionaryId: 'dictionary',
    }),
}));
vi.mock('../../src/modules/settings/settings.service.ts', () => ({
    decryptProviderKey: () => 'test',
}));
vi.mock('../../src/modules/recordings/recording.save.ts', () => ({}));
vi.mock('../../src/modules/corrections/pronunciation.repository.ts', () => ({
    getPronunciations: async () => new Map([
        ['مَنِ', { waqf: 'مَنْ', wasl: 'مَنْ' }],
    ]),
}));
vi.mock('../../src/shared/elevenlabs/elevenlabs.resources.ts', () => ({
    getDictionary: async () => ({ id: 'dictionary', versionId: 'v1', totalRules: 1 }),
}));
vi.mock('../../src/shared/ai/generate-json.ts', () => ({ generateJson: vi.fn() }));
vi.mock('../../src/shared/elevenlabs/elevenlabs.tts.ts', () => ({
    synthesizeSpeech: vi.fn(async () => ({ requestId: 'stub', audio: Buffer.from('audio') })),
}));
vi.mock('../../src/modules/audio/merge-mp3.ts', () => ({
    mergeMp3: async () => Buffer.from('merged'),
}));

afterEach(() => shutdownSessionStore());

const draft = {
    title: 'الْأَمَانَةُ',
    hadeeth: 'عن فلان قال: قال رسول الله ﷺ: مَنِ اسْتَعْمَلْنَاهُ.\nTranslation: other text.',
    text: 'الأمانة عظيمة.',
};

it('sends the reviewed sanad and matn to synthesis and edits only commentary', async () => {
    const { sessionToken: token } = createSession(draft, 'owner');
    const preview = await previewGeneration(token, {});
    const hadeeth = draft.hadeeth.split('\n')[0];
    expect(preview.sections).toEqual({ ...draft, hadeeth });
    expect(preview.counts.words).toBe(12);
    expect(generateJson).not.toHaveBeenCalled();
    generateJson.mockResolvedValueOnce({
        placements: [{ wordId: 'w0', tag: 'calm' }, {wordId:'w999',tag:'unlisted'}],
        vocalizedCommentary:'الْأَمَانَةُ عَظِيمَةٌ.',
        commentarySentenceIds: ['s0', 's1', 's2'],
        excludedSentenceIds: ['s1'],
        protectedWordIds: [],
        conjunctionWordIds: ['w1'],
        tashkeelAdjustments: [
            { wordId: 'w0', text: 'عنوان' },
            { wordId: 'w1', text: 'مَنْ' },
            { wordId: 'w10', text: 'الْأَمَانَةُ' },
        ],
    });

    const result = await prepareScript(token, preview.confirmationId);
    expect(result.generatedScript).toBe('[calm] الْأَمَانَةُ\n[calm] ' + hadeeth + '\n[reflective] الْأَمَانَةُ عَظِيمَةٌ.');
    const payload = JSON.parse(generateJson.mock.calls[0][0].input);
    expect(payload.sentences.map(item => item.section)).toEqual(['title', 'hadeeth', 'commentary']);
    expect(payload.readOnlyWordIds).toEqual(Array.from({ length: 10 }, (_, i) => 'w' + i));
    expect(JSON.stringify(payload)).not.toMatch(/Translation/u);
    expect(synthesizeSpeech).not.toHaveBeenCalled();

    await generateAudio(token);
    expect(synthesizeSpeech).toHaveBeenCalledTimes(3);
    const calls = synthesizeSpeech.mock.calls.map(([request]) => request);
    expect(calls[1].text).toBe('[calm] ' + hadeeth + '\n');
    expect(calls[1].config.dictionaryId).toBeNull();
    expect(calls[2].config.dictionaryId).toBe('dictionary');
});

it('pins the latest reviewed sections and rejects a text-only downgrade', async () => {
    const { sessionToken: token } = createSession(draft, 'owner');
    const old = await previewGeneration(token, {});
    const latest = await previewGeneration(token, { title: '', hadeeth: 'الدين النصيحة.', text: '' });
    expect(latest.sections.hadeeth).toBe('الدين النصيحة.');
    await expect(prepareScript(token, old.confirmationId)).rejects.toMatchObject({ code: 'PREVIEW_STALE' });
    await expect(previewGeneration(token, { text: 'نص' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(generateJson).not.toHaveBeenCalled();
});
