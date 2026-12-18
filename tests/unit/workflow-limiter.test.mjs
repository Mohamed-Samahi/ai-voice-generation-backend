import {
    describe,
    it,
    expect,
    vi,
    afterEach,
} from 'vitest';

import {
    WorkflowLimiter,
} from '../../src/modules/workflow/workflow-limiter.ts';

afterEach(() => {
    vi.useRealTimers();
});

describe('User workflow protection', () => {
    it('blocks concurrent operations by the same user', async () => {
        const limiter = new WorkflowLimiter(10);

        let release;

        const pending = new Promise(resolve => {
            release = resolve;
        });

        const first = limiter.run(
            'user-a',

            () => pending,
        );

        const duplicate = vi.fn();

        try {
            await expect(
                limiter.run(
                    'user-a',
                    duplicate,
                ),
            ).rejects.toMatchObject({
                code: 'USER_WORKFLOW_BUSY',

                statusCode: 429,
            });

            expect(duplicate)
                .not.toHaveBeenCalled();
        } finally {
            release();

            await first;
        }
    });

    it('allows different users to execute concurrently', async () => {
        const limiter = new WorkflowLimiter(10);

        let release;

        const first = limiter.run(
            'user-a',

            () => new Promise(resolve => {
                release = resolve;
            }),
        );

        try {
            await expect(
                limiter.run(
                    'user-b',

                    async () => 'success',
                ),
            ).resolves.toBe('success');
        } finally {
            release();

            await first;
        }
    });

    it('releases the user lock after failure', async () => {
        const limiter = new WorkflowLimiter(10);

        await expect(
            limiter.run(
                'user-a',

                async () => {
                    throw new Error(
                        'Simulated failure',
                    );
                },
            ),
        ).rejects.toThrow('Simulated failure');

        await expect(
            limiter.run(
                'user-a',

                async () => 'recovered',
            ),
        ).resolves.toBe('recovered');
    });

    it('enforces and resets rate limits', async () => {
        vi.useFakeTimers();

        const limiter = new WorkflowLimiter(
            2,
            60_000,
        );

        const operation = vi.fn(
            async () => 'success',
        );

        await limiter.run(
            'user-a',
            operation,
        );

        await limiter.run(
            'user-a',
            operation,
        );

        await expect(
            limiter.run(
                'user-a',
                operation,
            ),
        ).rejects.toMatchObject({
            code: 'USER_WORKFLOW_LIMIT',

            retryAfterMs: 60_000,
        });

        expect(operation)
            .toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(
            60_001,
        );

        await expect(
            limiter.run(
                'user-a',
                operation,
            ),
        ).resolves.toBe('success');
    });
});