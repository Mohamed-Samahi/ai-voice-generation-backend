import { describe, expect, it } from 'vitest';

import { extractHadeeth, prepareSections } from '../../src/modules/scripts/narration-sections.ts';
import {
    createSessionSchema,
    generationPreviewSchema,
} from '../../src/modules/sessions/session.schema.ts';

describe('Structured Hadeeth narration', () => {
    const matn = 'مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ عَلَى عَمَلٍ، فَكَتَمَنَا مِخْيَطًا فَمَا فَوْقَهُ كَانَ غُلُولًا يَأْتِي بِهِ يَوْمَ الْقِيَامَةِ';
    const sanad = 'عَنْ عَدِيِّ بْنِ عَمِيرَةَ الْكِنْدِيِّ رَضِيَ اللَّهُ عَنْهُ، قَالَ: سَمِعْتُ رَسُولَ اللَّهِ صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ يَقُولُ:';

    it('keeps the original sanad and matn from the Amanah sample', () => {
        const input = [
            sanad,
            '«' + matn + '».',
            'رَوَاهُ مُسْلِمٌ (١٨٣٣).',
            'مِخْيَطًا: إِبْرَةٌ.',
            'غُلُولًا: خِيَانَةُ الْأَمَانَةِ.',
        ].join('\n');
        expect(extractHadeeth(input)).toBe(sanad + '\n«' + matn + '».');
    });

    it.each([
        matn,
        sanad + ' ' + matn,
        'عن أبي هريرة قال: قال النبي ﷺ: ' + matn,
        '١- عن أبي هريرة، قال: قال رسول الله ﷺ: ' + matn,
        'أبو هريرة رضي الله عنه قال: قال النبي ﷺ: ' + matn,
        'حدثنا فلان عن فلان قال رسول الله صلى الله عليه وسلم: ' + matn,
        sanad + '\r\n«' + matn + '».',
        '«رواه مسلم في القصة».',
        sanad + '\nقُلْنَا: لِمَنْ؟ قَالَ: لِلَّهِ.',
        'عن فلان قال: رأيت النبي ﷺ.',
        'عن فلان قال: سمعت رسول الله ﷺ يقول:\nالجواب: نعم.',

        '«قال:\nرجل: كيف؟»',
    ])('preserves the supplied introduction and text %#', input => {
        expect(extractHadeeth(input)).toBe(input);
    });

    it('keeps the introduction when sections are labelled', () => {
        expect(extractHadeeth('السند: عن فلان\nالمتن: ' + matn)).toBe('عن فلان\n' + matn);
        const text = 'قال رسول الله ﷺ: ' + matn;
        expect(extractHadeeth(text + '\nTranslation: English words.')).toBe(text);
    });

    it('keeps commentary after a reference and a translation', () => {
        const parts = prepareSections({
            title: '', hadeeth: sanad + '\n' + matn,
            text: 'رَوَاهُ مُسْلِمٌ (١٨٣٣).\nTranslation: omitted.\nهَلْ تَدَبَّرْتَ؟',
        });
        expect(parts.text).toBe('هَلْ تَدَبَّرْتَ؟');
    });

    it.each([
        'الحديث: ' + matn,
        matn + ' رَوَاهُ مُسْلِمٌ (١٨٣٣).',
        matn + ' [رواه مسلم (1833)]',
        matn + ' أَخْرَجَهُ التِّرْمِذِيُّ.',
        matn + ' مُتَّفَقٌ عَلَيْهِ.',
        matn + '\nالترجمة: شرح آخر.',
        matn + '\nرواه البخاري.',
        matn + ' (رواه مسلم)',
        matn + '\nUne traduction.',
        matn + '\nالتَّرْجَمَةُ:\nالنص المترجم\nبقية الترجمة',
        matn + '\nTranslation:\nAn English translation.',
        matn + '\n«English translation.»',
        matn + '\nمعاني الكلمات:\nلفظ: توضيح.',
        matn + '\nمِخْيَطًا: إِبْرَةٌ.',
        matn + '\nAn English translation.',
    ])('extracts the same unquoted Arabic text from case %#', input => {
        expect(extractHadeeth(input)).toBe(matn);
    });

    it.each([
        'إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ.',
        'الدِّينُ النَّصِيحَةُ.\nقُلْنَا: لِمَنْ؟ قَالَ: لِلَّهِ.',
        '“مَنْ كَانَ يُؤْمِنُ بِاللَّهِ”',
        'إِن\u0651\u064e إِن\u064e\u0651',
    ])('preserves dialogue, punctuation and Unicode order %#', input => {
        expect(extractHadeeth(input)).toBe(input);
    });

    it.each([sanad, 'عن أبي هريرة رضي الله عنه', 'رواه مسلم', 'الترجمة: the text'])(
        'rejects metadata without an identifiable matn %#',
        value => expect(() => extractHadeeth(value)).toThrow('HADEETH_UNCLEAR'),
    );

    it('accepts standalone matn and rejects invalid or oversized drafts', () => {
        expect(createSessionSchema.parse({ body: { hadeeth: matn } }).body)
            .toEqual({ title: '', hadeeth: matn, text: '' });
        for (const body of [
            { title: 'عنوان', text: 'نص' },
            { hadeeth: '   ', text: 'شرح' },
            { hadeeth: 'English', text: 'شرح' },
            { hadeeth: matn, protectedWordIds: [] },
            { hadeeth: matn, title: 'س'.repeat(9999) },
        ]) {
            expect(createSessionSchema.safeParse({ body }).success).toBe(false);
            expect(generationPreviewSchema.safeParse(body).success).toBe(false);
        }
    });
});
