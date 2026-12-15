import type {
    Request,
    Response,
    RequestHandler,
} from 'express';

import type { z } from 'zod';

type ValidatedController<T> = (
    data: T,
    req: Request,
    res: Response,
) => void | Promise<void>;

/**
 * Higher-Order Function / Decorator Pattern
 *
 * Wraps a controller with request validation while preserving
 * the controller's responsibility for handling HTTP operations.
 *
 * The schema defines both runtime validation rules and the
 * TypeScript type of the validated controller input.
 *
 * Only parsed and transformed data is passed as the controller's
 * business input. The original Express request remains unchanged.
 *
 * Validation failures propagate through Express 5 to the
 * centralized error-handling middleware.
 */
export const validateRequest = <T extends z.ZodType>(
    schema: T,
    controller: ValidatedController<z.output<T>>,
): RequestHandler => {
    return async (req, res) => {
        const data = await schema.parseAsync({
            body: req.body,
            params: req.params,
            query: req.query,
        });

        await controller(data, req, res);
    };
};