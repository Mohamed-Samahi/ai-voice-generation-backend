import {
    AppError,
} from '../../shared/errors/app-error.ts';

interface UserWindow {
    count: number;

    resetAt: number;
}

/**
 * Single-instance workflow limiter.
 *
 * The concurrency lock remains active until the
 * actual operation settles, including failures
 * and request disconnections.
 */
export class WorkflowLimiter {
    private readonly active =
        new Set<string>();

    private readonly windows =
        new Map<string, UserWindow>();

    private readonly limit: number;

    private readonly windowMs: number;

    constructor(
        limit: number,
        windowMs = 60_000,
    ) {
        this.limit = limit;

        this.windowMs = windowMs;
    }

    async run<T>(
        userId: string,

        operation: () => Promise<T>,
    ): Promise<T> {
        if (this.active.has(userId)) {
            throw new AppError(
                'USER_WORKFLOW_BUSY',

                {
                    retryAfterMs: 3_000,
                },
            );
        }

        const now = Date.now();

        let window = this.windows.get(userId);

        if (
            !window ||
            window.resetAt <= now
        ) {
            const created: UserWindow = {
                count: 0,

                resetAt: now + this.windowMs,
            };

            window = created;

            this.windows.set(
                userId,
                created,
            );

            const cleanup = setTimeout(
                () => {
                    if (
                        this.windows.get(userId) ===
                        created
                    ) {
                        this.windows.delete(userId);
                    }
                },

                this.windowMs,
            );

            cleanup.unref();
        }

        if (window.count >= this.limit) {
            throw new AppError(
                'USER_WORKFLOW_LIMIT',

                {
                    retryAfterMs:
                        window.resetAt - now,
                },
            );
        }

        window.count++;

        this.active.add(userId);

        try {
            return await operation();
        } finally {
            this.active.delete(userId);
        }
    }
}