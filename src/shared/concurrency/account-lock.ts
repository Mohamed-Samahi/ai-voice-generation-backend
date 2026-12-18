import {
    AppError,
} from '../errors/app-error.ts';

/**
 * Serializes account mutations within our
 * single-instance backend.
 *
 * Prevents conflicting settings writes,
 * login mutations and account deletion.
 */
const activeMutations = new Set<string>();

export async function withAccountLock<T>(
    userId: string,

    operation: () => Promise<T>,
): Promise<T> {
    if (activeMutations.has(userId)) {
        throw new AppError('ACCOUNT_BUSY');
    }

    activeMutations.add(userId);

    try {
        return await operation();
    } finally {
        activeMutations.delete(userId);
    }
}