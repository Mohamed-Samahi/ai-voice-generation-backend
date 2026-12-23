import { expect, it } from 'vitest';
import { createSession, previewSession, confirmSession, gemini, tts } from '../helpers/app.mjs';

const original = {
    title: 'الأمانة',
    hadeeth: 'عَنْ عَدِيِّ بْنِ عَمِيرَةَ قَالَ: «مَنِ اسْتَعْمَلْنَاهُ».',
    text: 'الأمانة عظيمة.',
};

async function prepared() {
    const session = await createSession(original.title);
    const preview = await previewSession(session, original);
    const { body } = await confirmSession(session, preview.confirmationId).expect(200);
    expect(body.status).toBe('prepared');
    expect(body.scriptRevision).toBe(1);
    expect(body.sentences.map((s) => s.taggedText).join('')).toBe(body.generatedScript);
    const sections = {
        ...original,
        title: '[calm] الأمانة',
        hadeeth: original.hadeeth.replace('مَنِ', 'مَنْ'),
    };
    return { session, sections };
}

it('refines the latest human draft and keeps both AI and manual review free of synthesis', async () => {
    const { session, sections } = await prepared();
    const prompt = 'اجعل الإلقاء أكثر حزمًا';
    const proposal = { ...sections, title: '[firm] الأمانة' };
    gemini.mockImplementationOnce(async () =>
        Response.json({
            candidates: [
                { finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(proposal) }] } },
            ],
        }),
    );
    const refined = await session
        .post('/script/refine')
        .send({ scriptRevision: 1, sections, prompt })
        .expect(200);
    const sent = JSON.parse(gemini.mock.calls.at(-1)[0].contents[0].parts[0].text);
    expect(sent).toMatchObject({ sections, prompt });
    expect(refined.body.generatedScript.replace(/\[[a-z ]+\] /g, '')).toContain(proposal.hadeeth);
    expect(refined.body.scriptRevision).toBe(2);
    await session.post('/script/review').send({ scriptRevision: 1, sections }).expect(409);
    const edited = { ...proposal, text: '[short pause] الْأَمَانَةُ عَظِيمَةٌ.' };
    const { body } = await session
        .post('/script/review')
        .send({ scriptRevision: 2, sections: edited })
        .expect(200);
    expect(body.generatedScript).toBe(Object.values(edited).join('\n'));
    expect(body.scriptRevision).toBe(3);
    expect(gemini).toHaveBeenCalledTimes(2);
    expect(tts).not.toHaveBeenCalled();
});

it('does not advance the revision or charge speech for an invalid tag or failed refinement', async () => {
    const { session, sections } = await prepared();
    const invalid = { ...sections, title: '[invented] الأمانة' };
    await session.post('/script/review').send({ scriptRevision: 1, sections: invalid }).expect(422);
    await session
        .post('/script/refine')
        .send({ scriptRevision: 1, sections, prompt: '  ' })
        .expect(422);
    expect(gemini).toHaveBeenCalledTimes(1);
    gemini.mockImplementationOnce(async () =>
        Response.json({
            candidates: [
                { finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(invalid) }] } },
            ],
        }),
    );
    await session
        .post('/script/refine')
        .send({ scriptRevision: 1, sections, prompt: 'أكثر حزمًا' })
        .expect(422);
    const saved = await session
        .post('/script/review')
        .send({ scriptRevision: 1, sections })
        .expect(200);
    expect(saved.body.generatedScript).toContain(sections.hadeeth);
    expect(tts).not.toHaveBeenCalled();
});

it('only sends commentary for a dedicated vocalization request', async () => {
    const { session, sections } = await prepared();
    const text = 'الْأَمَانَةُ عَظِيمَةٌ.';
    gemini.mockImplementationOnce(async () =>
        Response.json({
            candidates: [
                { finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ text }) }] } },
            ],
        }),
    );
    const { body } = await session
        .post('/script/refine')
        .send({ scriptRevision: 1, sections, prompt: 'شكّل الشرح', commentaryOnly: true })
        .expect(200);
    expect(JSON.parse(gemini.mock.calls.at(-1)[0].contents[0].parts[0].text)).toEqual({
        text: sections.text,
    });
    expect(body.generatedScript).toBe([sections.title, sections.hadeeth, text].join('\n'));
    expect(tts).not.toHaveBeenCalled();
});
