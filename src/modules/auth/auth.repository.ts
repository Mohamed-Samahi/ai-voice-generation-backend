import {
    createHash,
    randomBytes,
} from 'node:crypto';

import {
    db,
} from '../../database/mongodb.ts';

import {
    env,
} from '../../config/env.ts';

interface LoginSession {
    _id: string;

    userId: string;

    createdAt: Date;

    expiresAt: Date;
}

const sessions = db.collection<LoginSession>(
    'auth_sessions',
);

export const AUTH_SESSION_MS =
    env.AUTH_SESSION_DAYS * 24 * 60 * 60 * 1000;

export function hashSessionToken(
    token: string,
): string {
    return createHash('sha256')
        .update(token)
        .digest('hex');
}

export async function initializeAuth(): Promise<void> {
    await sessions.createIndex(
        {
            expiresAt: 1,
        },

        {
            expireAfterSeconds: 0,

            name: 'auth_session_expiration',
        },
    );

    await sessions.createIndex(
        {
            userId: 1,
        },

        {
            name: 'auth_session_user',
        },
    );
}

/**
 * The original authentication token is returned
 * to the browser once.
 *
 * MongoDB stores only its cryptographic hash.
 */
export async function createLoginSession(
    userId: string,
) {
    const token = randomBytes(32)
        .toString('hex');

    const now = new Date();

    const expiresAt = new Date(
        now.getTime() + AUTH_SESSION_MS,
    );

    await sessions.insertOne({
        _id: hashSessionToken(token),

        userId,

        createdAt: now,

        expiresAt,
    });

    return {
        token,
        expiresAt,
    };
}

export function findLoginSession(
    token: string,
) {
    return sessions.findOne({
        _id: hashSessionToken(token),

        expiresAt: {
            $gt: new Date(),
        },
    });
}

export function revokeLoginSession(
    token: string,
) {
    return sessions.deleteOne({
        _id: hashSessionToken(token),
    });
}

export function revokeAllLoginSessions(
    userId: string,
) {
    return sessions.deleteMany({
        userId,
    });
}