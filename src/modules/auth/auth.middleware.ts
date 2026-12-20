import type {
    Request,
    RequestHandler,
    Response,
} from 'express';

import {
    env,
} from '../../config/env.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    findUserById,
} from '../users/user.repository.ts';

import {
    findLoginSession,
    hashSessionToken,
} from './auth.repository.ts';

import type {
    User,
} from '../users/user.repository.ts';

import {
    clearLoginPlayback,
} from '../recordings/recording.playback.ts';

export const AUTH_COOKIE =
    env.NODE_ENV === 'production'
        ? '__Host-voice_session'
        : 'voice_session';

interface AuthContext {
    user: User;

    loginId: string;

    createdAt: Date;

    expiresAt: Date;
}

const authenticatedRequests =
    new WeakMap<Request, AuthContext>();

/**
 * Tracks long-lived authenticated connections
 * such as Server-Sent Events.
 */
const activeStreams =
    new Map<string, Set<Response>>();

export function getAuth(
    req: Request,
): AuthContext {
    const auth =
        authenticatedRequests.get(req);

    if (!auth) {
        throw new AppError('AUTH_REQUIRED');
    }

    return auth;
}

export function readAuthCookie(
    req: Request,
): string | null {
    const value = req.cookies?.[AUTH_COOKIE];

    return (
        typeof value === 'string' &&
        /^[a-f0-9]{64}$/.test(value)
    )
        ? value
        : null;
}

/**
 * Centralized authentication middleware.
 *
 * Authentication is completed before executing
 * any protected controller.
 */
export const requireAuth: RequestHandler =
    async (req, res, next) => {
        res.setHeader(
            'Cache-Control',
            'no-store',
        );

        const token = readAuthCookie(req);

        if (!token) {
            throw new AppError('AUTH_REQUIRED');
        }

        const session =
            await findLoginSession(token);

        if (!session) {
            throw new AppError('AUTH_EXPIRED');
        }

        const user = await findUserById(
            session.userId,
        );

        if (!user) {
            throw new AppError('AUTH_EXPIRED');
        }

        if (user.deleting) {
            throw new AppError(
                'ACCOUNT_DELETING',
            );
        }

        const expectedUser = req.get('X-Expected-User');

        if (
            expectedUser !== undefined &&
            expectedUser !== encodeURIComponent(user._id)
        ) {
            throw new AppError('AUTH_EXPIRED');
        }

        authenticatedRequests.set(req, {
            user,

            loginId: hashSessionToken(token),

            createdAt: session.createdAt,

            expiresAt: session.expiresAt,
        });

        next();
    };

/**
 * Only the approved frontend may submit
 * state-changing browser requests.
 */
export const protectWrites: RequestHandler =
    (req, _res, next) => {
        if (
            ['GET', 'HEAD', 'OPTIONS'].includes(
                req.method,
            )
        ) {
            next();

            return;
        }

        if (
            req.get('Origin') !== env.FRONTEND_ORIGIN ||
            req.get('X-App-Request') !== '1'
        ) {
            throw new AppError('CSRF_INVALID');
        }

        next();
    };

/**
 * Close an SSE connection when its login expires.
 */
/**
 * Close authenticated progress streams when
 * their login session expires.
 *
 * Node.js timers cannot represent delays longer
 * than approximately 24.85 days. Longer login
 * periods are scheduled in bounded intervals.
 */
export function trackAuthenticatedStream(
    req: Request,
    res: Response,
): void {
    const {
        loginId,
        expiresAt,
    } = getAuth(req);

    const connections =
        activeStreams.get(loginId) ??
        new Set<Response>();

    connections.add(res);

    activeStreams.set(
        loginId,
        connections,
    );

    const maximumDelay = 2_147_483_647;

    let timeout: NodeJS.Timeout | undefined;

    function scheduleExpiration(): void {
        if (
            res.destroyed ||
            res.writableEnded
        ) {
            return;
        }

        const remaining =
            expiresAt.getTime() - Date.now();

        if (remaining <= 0) {
            res.end();

            return;
        }

        timeout = setTimeout(
            scheduleExpiration,

            Math.min(
                remaining,
                maximumDelay,
            ),
        );

        timeout.unref();
    }

    res.once('close', () => {
        if (timeout) {
            clearTimeout(timeout);
        }

        connections.delete(res);

        if (
            !connections.size &&
            activeStreams.get(loginId) ===
            connections
        ) {
            activeStreams.delete(loginId);
        }
    });

    scheduleExpiration();
}

export function closeLoginStreams(
    loginId: string,
): void {
    clearLoginPlayback(loginId);

    const connections =
        activeStreams.get(loginId);

    if (!connections) {
        return;
    }

    for (const response of connections) {
        if (!response.writableEnded) {
            response.end();
        }
    }

    activeStreams.delete(loginId);
}
