import { describe, expect, it } from 'vitest';

import { extractMatn } from '../../src/modules/scripts/narration-sections.ts';
import {
    createSessionSchema,
    generationPreviewSchema,
} from '../../src/modules/sessions/session.schema.ts';

describe('Structured Hadeeth narration', () => {
    const matn = 'مَنِ اسْتَعْمَلْنَاهُ مِنْكُمْ عَلَى عَمَلٍ، فَكَتَمَنَا مِخْيَطًا فَمَا فَوْقَهُ كَانَ غُلُولًا يَأْتِي بِهِ يَوْمَ الْقِيَامَةِ';
    const sanad = 'عَنْ عَدِيِّ بْنِ عَمِيرَةَ الْكِنْدِيِّ رَضِيَ اللَّهُ عَنْهُ، قَالَ: سَمِعْتُ رَسُولَ اللَّهِ صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ يَقُولُ:';

    it('keeps the original matn from the Amanah sample', () => {
        const input = [
            sanad,
            '«' + matn + '».',
            'رَوَاهُ مُسْلِمٌ (١٨٣٣).',
            'مِخْيَطًا: إِبْرَةٌ.',
            'غُلُولًا: خِيَانَةُ الْأَمَانَةِ.',
        ].join('\n');
        expect(extractMatn(input)).toBe('«' + matn + '».');
    });

    it.each([
        matn,
        sanad + ' ' + matn,
        'عن أبي هريرة قال: قال النبي ﷺ: ' + matn,
        '١- عن أبي هريرة، قال: قال رسول الله ﷺ: ' + matn,
        'أبو هريرة رضي الله عنه قال: قال النبي ﷺ: ' + matn,
        'الحديث: ' + matn,
        'حدثنا فلان عن فلان قال رسول الله صلى الله عليه وسلم: ' + matn,
        'السند: عن فلان\nالمتن: ' + matn,
        'قال رسول الله ﷺ: ' + matn + '\nTranslation: English words.',
        matn + '\nالترجمة: شرح آخر.',
        matn + '\nرواه البخاري.',
        matn + ' (رواه مسلم)',
        matn + '\nمِخْيَطًا: إِبْرَةٌ.',
        matn + '\nAn English translation.',
    ])('extracts the same unquoted Arabic text from case %#', input => {
        expect(extractMatn(input)).toBe(matn);
    });

    it.each([
        'إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ.',
        'الدِّينُ النَّصِيحَةُ.\nقُلْنَا: لِمَنْ؟ قَالَ: لِلَّهِ.',
        '“مَنْ كَانَ يُؤْمِنُ بِاللَّهِ”',
        'إِن\u0651\u064e إِن\u064e\u0651',
    ])('preserves dialogue, punctuation and Unicode order %#', input => {
        expect(extractMatn(input)).toBe(input);
    });

    it.each(['عن أبي هريرة رضي الله عنه', 'رواه مسلم', 'الترجمة: the text'])(
        'rejects metadata without an identifiable matn %#',
        value => expect(() => extractMatn(value)).toThrow('HADEETH_UNCLEAR'),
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
