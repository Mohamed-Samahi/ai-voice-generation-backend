import { ZodError } from 'zod';

import { AppError } from './app-error.ts';

import type {
    ErrorCode,
} from './app-error.ts';

const validation: Record<string, string> = {
    invalid_type: 'نوع القيمة غير صحيح.',
    invalid_format: 'صيغة القيمة غير صحيحة.',
    too_small: 'القيمة أقل من الحد الأدنى.',
    too_big: 'القيمة أكبر من الحد الأقصى.',
    invalid_value: 'القيمة غير مقبولة.',
    unrecognized_keys: 'يتضمن الطلب حقولًا غير متوقعة.',
};

const bodyErrors = new Map<string, ErrorCode>([
    ['entity.parse.failed', 'BAD_JSON'],

    ['entity.too.large', 'BODY_LIMIT'],

    ['request.size.invalid', 'BAD_BODY'],

    ['request.aborted', 'BAD_BODY'],

    ['charset.unsupported', 'ENCODING'],

    ['encoding.unsupported', 'ENCODING'],
]);

/**
 * Adapter Pattern
 *
 * Converts third-party exceptions into standardized,
 * localized application errors.
 */
export function normalizeError(
    error: unknown,
): AppError {
    if (error instanceof AppError) {
        return error;
    }

    if (error instanceof ZodError) {
        return new AppError('VALIDATION', {
            errors: error.issues.map(issue => ({
                field: issue.path.join('.'),

                message:
                    issue.code === 'custom' &&
                        issue.path.join('.') === 'body.text'
                        ? 'أدخل نصًا غير فارغ يحتوي على حروف عربية.'
                        : validation[issue.code] ??
                        'قيمة غير صالحة.',
            })),
        });
    }

    if (
        error instanceof Error &&
        'type' in error &&
        typeof error.type === 'string'
    ) {
        const code = bodyErrors.get(error.type);

        if (code) {
            return new AppError(code);
        }
    }

    return new AppError('INTERNAL');
}