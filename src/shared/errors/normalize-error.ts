import { ZodError } from 'zod';

import { AppError } from './app-error.ts';
import type { ValidationError } from './app-error.ts';

const normalizeZodError = (error: ZodError): AppError => {
    const errors: ValidationError[] = error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: getValidationMessage(issue.code),
    }));

    return new AppError(422, 'Validation failed', {
        cause: error,
        errors,
    });
};

const getValidationMessage = (
    code: ZodError['issues'][number]['code'],
): string => {
    switch (code) {
        case 'invalid_type':
            return 'Invalid data type';

        case 'invalid_format':
            return 'Invalid format';

        case 'too_small':
            return 'Value is below the allowed minimum';

        case 'too_big':
            return 'Value exceeds the allowed maximum';

        case 'invalid_value':
            return 'Invalid value';

        case 'unrecognized_keys':
            return 'Unexpected fields';

        default:
            return 'Invalid input';
    }
};

const normalizeBodyParserError = (
    error: Error,
): AppError | undefined => {
    if (!('type' in error)) {
        return undefined;
    }

    switch (error.type) {
        case 'entity.parse.failed':
            return new AppError(
                400,
                'Invalid JSON body',
                { cause: error },
            );

        case 'entity.too.large':
            return new AppError(
                413,
                'Request body too large',
                { cause: error },
            );

        case 'request.size.invalid':
        case 'request.aborted':
            return new AppError(
                400,
                'Invalid request body',
                { cause: error },
            );

        case 'charset.unsupported':
        case 'encoding.unsupported':
            return new AppError(
                415,
                'Unsupported body encoding',
                { cause: error },
            );

        default:
            return undefined;
    }
};

/**
 * Adapter Pattern — Error Normalization
 *
 * Third-party libraries such as Zod and Express body-parser
 * expose different error structures and conventions.
 *
 * This function acts as an adapter by translating recognized external
 * errors into a consistent application-level error representation
 * (AppError).
 *
 * This keeps the HTTP error middleware independent of third-party
 * error formats and allows new error sources to be supported without
 * modifying the HTTP response handling logic.
 *
 * Unrecognized errors return undefined and are treated as unexpected
 * internal failures by the centralized error middleware.
 */
export const normalizeError = (
    error: unknown,
): AppError | undefined => {
    if (error instanceof AppError) {
        return error;
    }

    if (error instanceof ZodError) {
        return normalizeZodError(error);
    }

    if (error instanceof Error) {
        return normalizeBodyParserError(error);
    }

    return undefined;
};