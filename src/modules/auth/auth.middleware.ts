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

export const AUTH_COOKIE =
    env.NODE_ENV === 'production'
        ? '__Host-voice_session'
        : 'voice_session';

interface AuthContext {
    user: User;

    loginId: string;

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

        authenticatedRequests.set(req, {
            user,

            loginId: hashSessionToken(token),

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

    const timeout = setTimeout(
        () => {
            if (!res.writableEnded) {
                res.end();
            }
        },

        Math.max(
            0,
            expiresAt.getTime() - Date.now(),
        ),
    );

    timeout.unref();

    res.once('close', () => {
        clearTimeout(timeout);

        connections.delete(res);

        if (!connections.size) {
            activeStreams.delete(loginId);
        }
    });
}

export function closeLoginStreams(
    loginId: string,
): void {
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

/**
 * Temporary Phase 9 protection.
 *
 * Current settings still contain shared provider
 * credentials. Only the isolated test harness
 * may exercise these paths until Phase 10.
 */
export const requirePersonalProviderKeys:
    RequestHandler = (_req, _res, next) => {
        if (env.NODE_ENV === 'test') {
            next();

            return;
        }

        throw new AppError(
            'PERSONAL_KEYS_REQUIRED',
        );
    };