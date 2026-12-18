import {
    createRemoteJWKSet,
    jwtVerify,
    errors,
} from 'jose';

import {
    env,
} from '../../config/env.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import type {
    GoogleIdentity,
} from '../users/user.repository.ts';

/**
 * Google's public signing keys.
 *
 * jose caches the keys and handles signing-key rotation.
 */
const googleKeys = createRemoteJWKSet(
    new URL(
        'https://www.googleapis.com/oauth2/v3/certs',
    ),

    {
        timeoutDuration: 5_000,

        cooldownDuration: 30_000,
    },
);

export async function verifyGoogleToken(
    credential: string,
): Promise<GoogleIdentity> {
    try {
        const { payload } = await jwtVerify(
            credential,

            googleKeys,

            {
                algorithms: ['RS256'],

                issuer: [
                    'https://accounts.google.com',
                    'accounts.google.com',
                ],

                audience: env.GOOGLE_CLIENT_ID,

                requiredClaims: [
                    'sub',
                    'iat',
                    'exp',
                ],

                clockTolerance: 5,
            },
        );

        if (
            typeof payload.sub !== 'string' ||
            !payload.sub.trim() ||
            payload.sub.length > 255
        ) {
            throw new AppError('AUTH_INVALID');
        }

        if (
            payload.azp !== undefined &&
            payload.azp !== env.GOOGLE_CLIENT_ID
        ) {
            throw new AppError('AUTH_INVALID');
        }

        if (
            typeof payload.iat !== 'number' ||
            payload.iat > Date.now() / 1000 + 5
        ) {
            throw new AppError('AUTH_INVALID');
        }

        return {
            subject: payload.sub,

            email:
                typeof payload.email === 'string' &&
                    payload.email_verified === true
                    ? payload.email
                    : null,

            name:
                typeof payload.name === 'string'
                    ? payload.name
                    : null,

            picture:
                typeof payload.picture === 'string'
                    ? payload.picture
                    : null,
        };
    } catch (error) {
        if (error instanceof AppError) {
            throw error;
        }

        if (
            error instanceof errors.JWKSTimeout ||
            error instanceof errors.JWKSInvalid ||
            error instanceof TypeError
        ) {
            throw new AppError(
                'AUTH_UNAVAILABLE',
            );
        }

        if (error instanceof errors.JOSEError) {
            throw new AppError('AUTH_INVALID');
        }

        throw new AppError('AUTH_UNAVAILABLE');
    }
}