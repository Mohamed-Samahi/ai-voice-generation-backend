import {
    Router,
} from 'express';

import {
    z,
} from 'zod';

import {
    rateLimit,
} from 'express-rate-limit';

import {
    env,
} from '../../config/env.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    validateRequest,
} from '../../shared/middleware/validate-request.middleware.ts';

import {
    findOrCreateUser,
} from '../users/user.repository.ts';

import type {
    User,
} from '../users/user.repository.ts';

import {
    verifyGoogleToken,
} from './google.service.ts';

import {
    AUTH_SESSION_MS,
    createLoginSession,
    hashSessionToken,
    revokeLoginSession,
} from './auth.repository.ts';

import {
    AUTH_COOKIE,
    closeLoginStreams,
    getAuth,
    readAuthCookie,
    requireAuth,
} from './auth.middleware.ts';

import {
    withAccountLock,
} from '../../shared/concurrency/account-lock.ts';

const router = Router();

const cookieOptions = {
    httpOnly: true,

    secure: env.NODE_ENV === 'production',

    sameSite: 'lax' as const,

    path: '/',
};

const loginSchema = z.object({
    body: z.strictObject({
        credential: z.string()
            .trim()
            .min(20)
            .max(8192),
    }),
});

const loginLimiter = rateLimit({
    windowMs: 60_000,

    limit: env.LOGIN_REQUESTS_PER_MINUTE,

    standardHeaders: 'draft-8',

    legacyHeaders: false,

    handler: (_req, _res, next) => {
        next(new AppError('LOGIN_LIMIT'));
    },
});

function publicUser(
    user: User,
) {
    return {
        id: user._id,

        email: user.email,

        name: user.name,

        picture: user.picture,
    };
}

router.use((_req, res, next) => {
    res.setHeader(
        'Cache-Control',
        'no-store',
    );

    next();
});

router.post(
    '/google',

    loginLimiter,

    validateRequest(
        loginSchema,

        async ({ body }, req, res) => {
            const identity =
                await verifyGoogleToken(
                    body.credential,
                );

            const { user, session } =
                await withAccountLock(
                    identity.subject,

                    async () => {
                        const user =
                            await findOrCreateUser(
                                identity,
                            );

                        const previous =
                            readAuthCookie(req);

                        if (previous) {
                            await revokeLoginSession(
                                previous,
                            );

                            closeLoginStreams(
                                hashSessionToken(previous),
                            );
                        }

                        const session =
                            await createLoginSession(
                                user._id,
                            );

                        return {
                            user,
                            session,
                        };
                    },
                );

            res.cookie(
                AUTH_COOKIE,

                session.token,

                {
                    ...cookieOptions,

                    maxAge: AUTH_SESSION_MS,
                },
            );

            res.status(200).json({
                user: publicUser(user),

                expiresAt: session.expiresAt,
            });
        },
    ),
);

router.get(
    '/me',

    requireAuth,

    (req, res) => {
        const auth = getAuth(req);

        res.status(200).json({
            user: publicUser(auth.user),

            expiresAt: auth.expiresAt,
        });
    },
);

router.post(
    '/logout',

    requireAuth,

    async (req, res) => {
        const auth = getAuth(req);

        const token = readAuthCookie(req);

        if (token) {
            await revokeLoginSession(token);
        }

        closeLoginStreams(auth.loginId);

        res.clearCookie(
            AUTH_COOKIE,
            cookieOptions,
        );

        res.status(204).end();
    },
);

export default router;