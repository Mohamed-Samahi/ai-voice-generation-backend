import type {
    CorrectionSnapshot,
} from './correction.types.ts';

const arabicNumber = new Intl.NumberFormat(
    'ar-EG',
    {
        useGrouping: false,
    },
);

function regenerationMessage(
    affected: number,

    unchanged: number,
): string {
    const affectedCount =
        arabicNumber.format(affected);

    const unchangedCount =
        arabicNumber.format(unchanged);

    const affectedText =
        affected === 1
            ? 'جملة واحدة'
            : affected === 2
                ? 'جملتين'
                : affected <= 10
                    ? `${affectedCount} جمل`
                    : `${affectedCount} جملة`;

    if (unchanged === 0) {
        return (
            `سيُعاد توليد ${affectedText}. ` +
            'يشمل التصحيح جميع جمل التسجيل.'
        );
    }

    const remainingText =
        unchanged === 1
            ? 'جملة واحدة'
            : unchanged === 2
                ? 'جملتان'
                : unchanged <= 10
                    ? `${unchangedCount} جمل`
                    : `${unchangedCount} جملة`;

    return (
        `سيُعاد توليد ${affectedText} فقط، ` +
        `وستبقى ${remainingText} دون تغيير.`
    );
}

export function correctionSummary(
    snapshot: CorrectionSnapshot,
) {
    const { selection } = snapshot;

    const create =
        snapshot.dictionaryAction ===
        'create';

    return {
        confirmationId:
            snapshot.confirmationId,

        audioRevision:
            snapshot.audioRevision,

        title:
            'تأكيد تصحيح النطق',

        selectedWordCount:
            selection.targets.length,

        selectedWords:
            selection.targets.map(
                target => ({
                    wordId:
                        target.wordId,

                    text:
                        target.text,

                    sentenceId:
                        target.sentenceId,

                    sentenceNumber:
                        target.sentenceNumber,

                    wordIndex:
                        target.wordIndex,
                }),
            ),

        affectedSentenceIds:
            selection.sentenceIds,

        affectedSentenceNumbers:
            selection.sentences.map(
                sentence =>
                    sentence.sentenceNumber,
            ),

        affectedSentenceCount:
            selection.sentenceIds.length,

        totalSentences:
            selection.totalSentences,

        unchangedSentenceCount:
            selection.unchangedSentences,

        message:
            regenerationMessage(
                selection.sentenceIds.length,

                selection.unchangedSentences,
            ),

        dictionary: {
            action:
                snapshot.dictionaryAction,

            requiresCreationConfirmation:
                create,

            message: snapshot.dictionaryAction === 'session' ? 'سيُطبّق التصحيح على هذا التسجيل فقط.' :
                create
                    ? 'سيتم إنشاء قاموس نطق جديد على حسابك في ElevenLabs وإضافة التصحيحات إليه.'
                    : 'سيتم تحديث قاموس النطق المحدد على حسابك في ElevenLabs.',

            futureEffect: snapshot.dictionaryAction === 'session' ? 'لن يتغيّر قاموس الحساب.' :
                'قد تؤثر هذه التصحيحات على نطق الكلمات نفسها في التسجيلات المستقبلية.',
        },

        usageNotice:
            'سيتم احتساب الاستخدام على حساباتك الشخصية لدى Gemini وElevenLabs.',

        actions: {
            confirm:
                'تصحيح وإعادة التوليد',

            cancel:
                'إلغاء',
        },
    };
}
