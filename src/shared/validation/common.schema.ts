import { z } from 'zod';

/**
 * Parses positive integers received as query or path strings.
 *
 * Rejects empty strings, decimals, negative values, whitespace,
 * scientific notation, and unsafe integers.
 */
export const positiveIntegerSchema = z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.int().positive());

/**
 * Explicitly parses textual boolean values.
 *
 * Prevents JavaScript's default truthiness conversion from
 * interpreting the string "false" as true.
 */
export const booleanQuerySchema = z
    .enum(['true', 'false'])
    .transform((value) => value === 'true');

/**
 * Reusable pagination rules for list endpoints.
 *
 * Individual endpoints may override these defaults and limits
 * according to their documented API contracts.
 */
export const paginationSchema = z.object({
    page: positiveIntegerSchema.default(1),

    limit: positiveIntegerSchema
        .pipe(z.number().max(100))
        .default(10),
});