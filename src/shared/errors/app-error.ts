type AppErrorStatus =
    | 400
    | 401
    | 403
    | 404
    | 409
    | 413
    | 415
    | 422
    | 429
    | 502
    | 504;

export interface ValidationError {
    field: string;
    message: string;
}

interface AppErrorOptions extends ErrorOptions {
    errors?: ValidationError[];
}

export class AppError extends Error {
    readonly statusCode: AppErrorStatus;
    readonly errors?: ValidationError[];

    constructor(
        statusCode: AppErrorStatus,
        message: string,
        options?: AppErrorOptions,
    ) {
        super(message, options);

        this.name = 'AppError';
        this.statusCode = statusCode;
        this.errors = options?.errors;

        Error.captureStackTrace(this, AppError);
    }
}