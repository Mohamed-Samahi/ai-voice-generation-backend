/**
 * Centralized application error catalog.
 *
 * Each error defines its HTTP status, recovery policy
 * and public Arabic message.
 *
 * Internal exception messages and provider responses
 * must never be forwarded directly to the frontend.
 */
const catalog = {
    INTERNAL: [
        500,
        'stop',
        'حدث خطأ داخلي. يرجى المحاولة لاحقًا.',
    ],

    TAGS_ONLY: [
        422, 'stop', 'يمكنك تعديل توجيهات الإلقاء فقط مع الحفاظ على نص الجملة.',
    ],
    SCRIPT_TAGS: [
        422, 'stop',
        'راجع التوجيهات بين الأقواس. ضع توجيهًا معتمدًا قبل الكلمة وابدأ بتوجيه غير الوقفة.',
    ],
    SCRIPT_STALE: [
        409, 'stop', 'تغيّرت نسخة النص أو التسجيل. حدّث الجلسة قبل المتابعة.',
    ],
    VALIDATION: [
        422,
        'stop',
        'تحقّق من الحقول المطلوبة.',
    ],

    BAD_JSON: [
        400,
        'stop',
        'تنسيق بيانات الطلب غير صحيح.',
    ],

    BAD_BODY: [
        400,
        'stop',
        'تعذّر قراءة بيانات الطلب.',
    ],

    BODY_LIMIT: [
        413,
        'stop',
        'حجم الطلب أكبر من الحد المسموح به.',
    ],

    ENCODING: [
        415,
        'stop',
        'ترميز الطلب غير مدعوم.',
    ],

    ROUTE_MISSING: [
        404,
        'stop',
        'المسار المطلوب غير موجود.',
    ],

    TOKEN_REQUIRED: [
        401,
        'stop',
        'رمز الجلسة مفقود أو غير صالح.',
    ],

    SESSION_MISSING: [
        404,
        'stop',
        'انتهت صلاحية الجلسة أو لم تعد موجودة. ابدأ جلسة جديدة.',
    ],

    SESSION_CLOSED: [
        409,
        'stop',
        'أُغلقت الجلسة.',
    ],

    SESSION_LIMIT: [
        429,
        'stop',
        'بلغ عدد الجلسات الحد الأقصى. أغلق جلسة أو انتظر قليلًا.',
    ],

    STREAM_LIMIT: [
        429,
        'stop',
        'بلغ عدد اتصالات المتابعة الحد الأقصى لهذه الجلسة.',
    ],

    BUSY: [
        409,
        'stop',
        'هناك عملية قيد التنفيذ في هذه الجلسة.',
    ],

    STALE_RETRY: [
        409,
        'stop',
        'تغيّرت حالة الجلسة. حدّث الحالة قبل إعادة المحاولة.',
    ],

    RETRY_REQUIRED: [
        409,
        'stop',
        'استخدم إعادة المحاولة للمتابعة من الخطوة المتوقفة.',
    ],

    REVIEW_REQUIRED: [
        409,
        'stop',
        'راجع سجل الاستخدام وأكّد رغبتك في إرسال طلب جديد.',
    ],

    TOO_EARLY: [
        429,
        'stop',
        'انتظر انتهاء مهلة المزوّد قبل إعادة المحاولة.',
    ],

    NO_SCRIPT: [
        409,
        'stop',
        'جهّز النص أولًا.',
    ],

    AUDIO_LIMIT: [
        413,
        'stop',
        'تجاوز الصوت سعة الجلسة. استخدم نصًا أقصر.',
    ],

    CLIP_MISSING: [
        404,
        'stop',
        'المقطع الصوتي غير متاح.',
    ],

    FINAL_MISSING: [
        404,
        'stop',
        'التسجيل النهائي غير جاهز.',
    ],

    VOICE_KEY: [
        409,
        'fix',
        'أضف مفتاح خدمة الصوت في الإعدادات أولًا.',
    ],

    PROMPT_MISSING: [
        409,
        'fix',
        'أضف تعليمات إعداد النص في الإعدادات أولًا.',
    ],

    HADEETH_UNCLEAR: [
        422,
        'stop',
        'تعذّر تحديد نص الحديث. ألصق الحديث كاملًا مع السند إن وُجد، دون الترجمة أو التخريج، ثم راجع المعاينة.',
    ],

    DIRECTIONS: [
        422,
        'stop',
        'أرسل النص الأصلي دون توجيهات إنجليزية بين أقواس مربعة.',
    ],

    EMPTY_SCRIPT: [
        422,
        'stop',
        'لم نجد كلمات قابلة للقراءة في النص.',
    ],

    PROVIDER_AUTH: [
        409,
        'fix',
        'تحقّق من مفتاح الخدمة وصلاحيات المشروع.',
    ],

    MODEL_MISSING: [
        409,
        'fix',
        'النموذج المحدد غير متاح. تحقّق من إعدادات الخدمة.',
    ],

    PROVIDER_REQUEST: [
        502,
        'fix',
        'رفض المزوّد الطلب. تحقّق من إعدادات النموذج.',
    ],

    QUOTA: [
        409,
        'fix',
        'نفد الرصيد أو الحصة المتاحة. تحقّق من حسابك قبل المتابعة.',
    ],

    RATE_LIMIT: [
        429,
        'auto',
        'تجاوزت الحد المؤقت للطلبات. انتظر قليلًا ثم أعد المحاولة.',
    ],

    LIMIT_UNKNOWN: [
        429,
        'fix',
        'بلغت حدّ الطلبات. تحقّق من الحصة المتاحة قبل المتابعة.',
    ],

    UNAVAILABLE: [
        503,
        'auto',
        'الخدمة غير متاحة مؤقتًا.',
    ],

    CONNECT_TIMEOUT: [
        504,
        'auto',
        'تعذّر الاتصال بالخدمة في الوقت المحدد.',
    ],

    TIMEOUT: [
        504,
        'review',
        'انتهت المهلة وقد يكون الطلب قد نُفّذ. راجع الاستهلاك قبل إعادة المحاولة.',
    ],

    OUTCOME_UNKNOWN: [
        502,
        'review',
        'تعذّر تأكيد نتيجة الطلب. راجع الاستهلاك لتجنّب رسوم مكرّرة.',
    ],

    INVALID_OUTPUT: [
        502,
        'review',
        'لم تُرجع الخدمة نتيجة صالحة. قد تُحتسب تكلفة إضافية عند إعادة المحاولة.',
    ],

    VOICE_NOT_SELECTED: [
        409,
        'fix',
        'يرجى اختيار الصوت المستخدم في التسجيل من الإعدادات أولًا.',
    ],

    VOICE_NOT_FOUND: [
        409,
        'fix',
        'الصوت المحدد غير موجود أو لم يعد متاحًا.',
    ],

    DICTIONARY_MISSING: [
        409,
        'fix',
        'لم يتم تحديد قاموس النطق الخاص بالتطبيق.',
    ],

    DICTIONARY_NOT_FOUND: [
        409,
        'fix',
        'تعذّر العثور على قاموس النطق المحدد.',
    ],

    DICTIONARY_UNAVAILABLE: [
        502,
        'fix',
        'تعذّر تحميل الإصدار الحالي من قاموس النطق.',
    ],

    VOICE_SERVICE_ERROR: [
        502,
        'fix',
        'تعذّر الاتصال بخدمة توليد الصوت.',
    ],

    VOICE_RESPONSE_INVALID: [
        502,
        'review',
        'لم تُرجع خدمة الصوت تسجيلًا صالحًا. راجع الاستهلاك قبل إعادة المحاولة.',
    ],

    VOICE_PERMISSION: [
        403,
        'fix',
        'مفتاح خدمة الصوت لا يملك الصلاحيات المطلوبة.',
    ],

    VOICE_MODEL_UNAVAILABLE: [
        409,
        'fix',
        'نموذج توليد الصوت المطلوب غير متاح لهذا الحساب.',
    ],

    VOICE_TEXT_LIMIT: [
        422,
        'stop',
        'يتجاوز طول الجملة الحد المسموح به لخدمة توليد الصوت.',
    ],

    MERGE_FAILED: [
        500,
        'fix',
        'تعذّر دمج الصوت. تحقّق من تثبيت FFmpeg ثم أعد المحاولة.',
    ],

    MERGE_TIMEOUT: [
        504,
        'fix',
        'انتهت مهلة دمج الصوت. أعد المحاولة دون إعادة توليد المقاطع.',
    ],

    APPROVAL_REQUIRED: [
        409,
        'stop',
        'اعتمد التسجيل قبل تنزيله.',
    ],

    REVIEW_REQUIRED_AUDIO: [
        409,
        'stop',
        'التسجيل غير جاهز للمراجعة.',
    ],

    ALREADY_APPROVED: [
        409,
        'stop',
        'تم اعتماد التسجيل ولا يمكن تعديله.',
    ],

    AUTH_REQUIRED: [
        401,
        'stop',
        'يرجى تسجيل الدخول للمتابعة.',
    ],

    AUTH_INVALID: [
        401,
        'stop',
        'تعذّر التحقق من تسجيل الدخول باستخدام Google.',
    ],

    AUTH_UNAVAILABLE: [
        503,
        'stop',
        'خدمة تسجيل الدخول غير متاحة مؤقتًا. حاول مرة أخرى لاحقًا.',
    ],

    AUTH_EXPIRED: [
        401,
        'stop',
        'انتهت صلاحية تسجيل الدخول. يرجى تسجيل الدخول مرة أخرى.',
    ],

    CSRF_INVALID: [
        403,
        'stop',
        'تعذّر التحقق من مصدر الطلب.',
    ],

    LOGIN_LIMIT: [
        429,
        'stop',
        'تجاوزت عدد محاولات تسجيل الدخول المسموح بها. حاول مرة أخرى لاحقًا.',
    ],

    USER_WORKFLOW_LIMIT: [
        429,
        'stop',
        'تجاوزت عدد عمليات التوليد المسموح بها. انتظر قليلًا ثم أعد المحاولة.',
    ],

    USER_WORKFLOW_BUSY: [
        429,
        'stop',
        'لديك عملية توليد أخرى قيد التنفيذ. انتظر حتى تنتهي.',
    ],

    PERSONAL_KEYS_REQUIRED: [
        503,
        'stop',
        'إعدادات مفاتيح الخدمات الشخصية غير متاحة حاليًا.',
    ],

    GEMINI_KEY_REQUIRED: [
        409,
        'fix',
        'أضف مفتاح Gemini في الإعدادات أولًا.',
    ],

    GEMINI_KEY_INVALID: [
        422,
        'fix',
        'تعذّر التحقق من مفتاح Gemini. تحقّق من المفتاح وصلاحياته.',
    ],

    ELEVENLABS_KEY_INVALID: [
        422,
        'fix',
        'تعذّر التحقق من مفتاح ElevenLabs. تحقّق من المفتاح وصلاحياته.',
    ],

    KEY_VERIFICATION_FAILED: [
        503,
        'fix',
        'تعذّر التحقق من مفتاح الخدمة مؤقتًا. لم يتم تغيير إعداداتك.',
    ],

    PROVIDER_CREDENTIALS_CHANGED: [
        409,
        'stop',
        'تغيّرت مفاتيح الخدمات منذ بدء التسجيل. ابدأ جلسة جديدة للمتابعة.',
    ],

    SETTINGS_CONFLICT: [
        409,
        'fix',
        'تغيّرت إعداداتك أثناء تنفيذ الطلب. أعد تحميل الإعدادات ثم حاول مرة أخرى.',
    ],

    ACCOUNT_BUSY: [
        409,
        'stop',
        'هناك عملية أخرى قيد التنفيذ على حسابك. حاول مرة أخرى بعد قليل.',
    ],

    REAUTH_REQUIRED: [
        403,
        'stop',
        'يرجى تسجيل الدخول مجددًا لتأكيد حذف الحساب.',
    ],

    ACCOUNT_DELETING: [
        403,
        'stop',
        'حسابك قيد الحذف حاليًا.',
    ],

    ACCOUNT_CONFIRMATION_REQUIRED: [
        422,
        'stop',
        'يجب تأكيد حذف الحساب للمتابعة.',
    ],

    TAG_INVALID: [
        422,
        'stop',
        'أدخل وسم إلقاء صالحًا باللغة الإنجليزية، مثل reverent أو deeply emotional.',
    ],

    TAG_DUPLICATE: [
        409,
        'stop',
        'هذا الوسم موجود بالفعل ضمن وسوم الإلقاء.',
    ],

    TAG_NOT_FOUND: [
        422,
        'stop',
        'أحد وسوم الإلقاء المحددة غير موجود. راجع اختيارك.',
    ],

    TAG_LIMIT: [
        422,
        'stop',
        'بلغت الحد الأقصى لوسوم الإلقاء الشخصية.',
    ],

    TAG_CAPACITY: [
        422,
        'stop',
        'النص قصير جدًا لاستخدام جميع الوسوم المطلوبة. قلّل عدد الوسوم المحددة.',
    ],

    TAG_REQUIRED_MISSING: [
        502,
        'review',
        'لم يستخدم نموذج الذكاء الاصطناعي جميع الوسوم المطلوبة. لم يبدأ توليد الصوت. راجع الاستهلاك قبل إعادة المحاولة.',
    ],

    PREVIEW_STALE: [
        409,
        'stop',
        'تغيّرت بيانات التسجيل أو انتهت صلاحية التأكيد. راجع ملخص التسجيل مرة أخرى.',
    ],

    GENERATION_LOCKED: [
        409,
        'stop',
        'بدأ توليد هذا التسجيل بالفعل. ابدأ جلسة جديدة لتغيير إعدادات الإلقاء.',
    ],
    DICTIONARY_ALREADY_SELECTED: [
        409,
        'stop',
        'لديك قاموس نطق محدد بالفعل.',
    ],

    DICTIONARY_SELECTION_REQUIRED: [
        409,
        'fix',
        'لديك قواميس نطق متاحة. اختر أحدها من الإعدادات.',
    ],

    DICTIONARY_WRITE_PERMISSION: [
        403,
        'fix',
        'لا تتوفر صلاحية تعديل قاموس النطق. تحقّق من صلاحيات القاموس ومفتاح ElevenLabs.',
    ],

    DICTIONARY_VERSION_CONFLICT: [
        409,
        'fix',
        'تغيّر إصدار قاموس النطق. حدّث بيانات القاموس قبل المتابعة.',
    ],

    DICTIONARY_RULE_INVALID: [
        422,
        'stop',
        'قاعدة النطق غير صالحة. لم يتم تعديل القاموس.',
    ],

    DICTIONARY_RULE_CONFLICT: [
        409,
        'fix',
        'توجد قواعد نطق متعارضة للكلمة نفسها. لم يتم تعديل القاموس.',
    ],

    DICTIONARY_FIRST_RULE_REQUIRED: [
        409,
        'fix',
        'تعذّر إنشاء قاموس فارغ. يمكنك متابعة التوليد وسيُنشأ القاموس عند تأكيد أول تصحيح للنطق.',
    ],

    DICTIONARY_WRITE_REJECTED: [
        422,
        'fix',
        'رفضت خدمة الصوت تعديل قاموس النطق. راجع بيانات القاموس وصلاحياته.',
    ],

    DICTIONARY_WRITE_UNKNOWN: [
        502,
        'review',
        'تعذّر تأكيد نتيجة تعديل القاموس. يجب مراجعة حالته قبل إعادة المحاولة.',
    ],

    DICTIONARY_CREATION_PENDING: [
        409,
        'review',
        'توجد محاولة سابقة لإنشاء القاموس لم يتم تأكيد نتيجتها. حدّث قائمة القواميس قبل المتابعة.',
    ],

    DICTIONARY_CREATION_CONFIRMATION: [
        409,
        'stop',
        'يجب تأكيد إنشاء قاموس النطق أولًا.',
    ],

    DICTIONARY_CREATION_RECONFIRM: [
        409,
        'fix',
        'لم نعثر على القاموس بعد مراجعة الحساب. يمكنك تأكيد إنشائه مرة أخرى.',
    ],

    DICTIONARY_RECOVERY_CONFLICT: [
        409,
        'fix',
        'تغيّر محتوى قاموس النطق أثناء التحديث. حدّث بيانات القاموس وأكّد التصحيح مرة أخرى.',
    ],

    DICTIONARY_RECOVERY_REQUIRED: [
        409,
        'review',
        'لم يتم تأكيد التعديلات السابقة على القاموس. راجع حالة القاموس قبل تأكيد محاولة جديدة.',
    ],

    CORRECTION_SELECTION_INVALID: [
        422,
        'stop',
        'اختر كلمة عربية واحدة على الأقل من النص الأصلي للتصحيح.',
    ],

    CORRECTION_SELECTION_LIMIT: [
        422,
        'stop',
        'تجاوزت الحد الأقصى للكلمات المسموح بتصحيحها في المرة الواحدة.',
    ],

    CORRECTION_WORD_NOT_FOUND: [
        422,
        'stop',
        'إحدى الكلمات المحددة غير موجودة في التسجيل الحالي.',
    ],

    CORRECTION_PREVIEW_STALE: [
        409,
        'stop',
        'تغيّر التسجيل أو الكلمات المحددة. راجع ملخص التصحيح مرة أخرى.',
    ],

    CORRECTION_PENDING: [
        409,
        'stop',
        'يوجد تصحيح قيد المراجعة. أكمله أو ألغِه أولًا.',
    ],

    CORRECTION_EDIT_INVALID: [
        422,
        'stop',
        'راجع النطق المعدّل. اختر نطقًا صالحًا يختلف عن الأصل والمحاولات السابقة.',
    ],

    CORRECTION_INVALID_OUTPUT: [
        502,
        'review',
        'تعذّر الحصول على تصحيح نطق صالح. احتفظنا بالتسجيل الحالي. راجع الاستهلاك قبل إعادة المحاولة.',
    ],

    CORRECTION_REPEATED_ALIAS: [
        502,
        'review',
        'اقترح نموذج الذكاء الاصطناعي نطقًا سبق استخدامه. احتفظنا بالتسجيل الحالي دون تعديل.',
    ],

    CORRECTION_CONFLICT: [
        502,
        'review',
        'اقترح نموذج الذكاء الاصطناعي نطقًا متعارضًا للكلمة نفسها. لم يتم تعديل التسجيل.',
    ],

    RECORDING_NOT_FOUND: [
        404,
        'stop',
        'التسجيل المطلوب غير موجود.',
    ],

    RECORDING_REVISION_STALE: [
        409,
        'stop',
        'تغيّر التسجيل منذ آخر مراجعة. استمع إلى النسخة الحالية قبل اعتمادها.',
    ],

    HISTORY_INCOMPLETE: [
        409,
        'fix',
        'لم تظهر جميع المقاطع في سجل إليفن لابس بعد. انتظر قليلًا ثم أعد المحاولة.',
    ],

    HISTORY_PERMISSION: [
        403,
        'fix',
        'لا يملك مفتاح إليفن لابس صلاحية قراءة سجل التسجيلات. حدّث صلاحيات المفتاح.',
    ],

    HISTORY_CLIP_MISSING: [
        410,
        'stop',
        'أحد مقاطع التسجيل لم يعد متاحًا في سجل إليفن لابس.',
    ],

    HISTORY_UNAVAILABLE: [
        503,
        'fix',
        'تعذّر الوصول إلى سجل التسجيلات. أعد المحاولة لاحقًا.',
    ],

    HISTORY_AUDIO_INVALID: [
        502,
        'fix',
        'تعذّر قراءة أحد المقاطع الصوتية المحفوظة لدى إليفن لابس.',
    ],

    HISTORY_MERGE_FAILED: [
        502,
        'fix',
        'تعذّر تجميع التسجيل المحفوظ. أعد المحاولة لاحقًا.',
    ],

    HISTORY_BUSY: [
        429,
        'fix',
        'يجري تجهيز تسجيلات أخرى حاليًا. انتظر قليلًا ثم أعد المحاولة.',
    ],

    HISTORY_LIMIT: [
        413,
        'stop',
        'يتجاوز التسجيل حدود الاسترجاع المسموح بها.',
    ],

    HISTORY_TIMEOUT: [
        504,
        'fix',
        'استغرق استرجاع التسجيل وقتًا طويلًا. أعد المحاولة لاحقًا.',
    ],

    HISTORY_CURSOR_INVALID: [
        422,
        'stop',
        'بيانات الصفحة المطلوبة غير صالحة.',
    ],

    HISTORY_SAVE_FAILED: [
        503,
        'fix',
        'تم اعتماد التسجيل، لكن تعذّر حفظه في السجل. يمكنك تنزيله الآن.',
    ],
} as const;

export type ErrorCode = keyof typeof catalog;

export type Recovery =
    (typeof catalog)[ErrorCode][1];

export interface ValidationError {
    field: string;
    message: string;
}

interface Options extends ErrorOptions {
    errors?: ValidationError[];
    retryAfterMs?: number;
}

export class AppError extends Error {
    readonly code: ErrorCode;
    readonly statusCode: number;
    readonly recovery: Recovery;
    readonly publicMessage: string;

    readonly errors?: ValidationError[];
    readonly retryAfterMs: number;

    constructor(
        code: ErrorCode,
        options?: Options,
    ) {
        super(code, options);

        this.name = 'AppError';
        this.code = code;

        [
            this.statusCode,
            this.recovery,
            this.publicMessage,
        ] = catalog[code];

        this.errors = options?.errors;

        this.retryAfterMs =
            options?.retryAfterMs ?? 0;
    }
}

export type InvalidOutputReason =
    | 'GEMINI_RESPONSE_INVALID'
    | 'GEMINI_MAX_TOKENS'
    | 'GEMINI_SAFETY'
    | 'GEMINI_EMPTY_OUTPUT'
    | 'GEMINI_INVALID_JSON'
    | 'GEMINI_SCHEMA_MISMATCH'
    | 'UNKNOWN_IDENTIFIER'
    | 'DUPLICATE_IDENTIFIER'
    | 'INVALID_WORD'
    | 'INVALID_CONJUNCTION'
    | 'EMPTY_CONJUNCTION'
    | 'SOURCE_MISMATCH'
    | 'INVALID_ADJUSTMENT_ID'
    | 'CONFLICTING_SENTENCE_CLASSIFICATION'
    | 'EXCLUDED_SENTENCE_CONFLICT'
    | 'WORD_OFFSET_MISMATCH'
    | 'NO_RETAINED_SENTENCES'
    | 'REINDEX_MISMATCH'
    | 'INVALID_TAG_TARGET'
    | 'RENDER_SOURCE_MISMATCH'
    | 'INVALID_TAG_PLACEMENT'
    | 'OPENING_PAUSE'
    | 'MISSING_OPENING_TAG'
    | 'RENDER_INTEGRITY_FAILURE';

/**
 * Internal diagnostic information for rejected AI output.
 *
 * The frontend continues receiving the existing public
 * Arabic error message and recovery instructions.
 *
 * Never include raw provider output, credentials,
 * narration text or user-supplied values here.
 */
export class InvalidOutputError extends AppError {
    readonly reason: InvalidOutputReason;

    constructor(reason: InvalidOutputReason) {
        super('INVALID_OUTPUT');

        this.reason = reason;
    }
}
