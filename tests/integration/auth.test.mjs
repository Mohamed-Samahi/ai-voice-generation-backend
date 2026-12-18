import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    generateKeyPair,
} from 'jose';

import {
    createHash,
    randomUUID,
} from 'node:crypto';

import {
    db,
    guest,
    login,
    googleCredential,
} from '../helpers/app.mjs';

describe('Google authentication', () => {
    it('keeps the health endpoint public', async () => {
        await guest()
            .get('/api/v1/health')
            .expect(200);
    });

    it('rejects unauthenticated requests', async () => {
        const response = await guest()
            .get('/api/v1/auth/me')
            .expect(401);

        expect(response.body.code)
            .toBe('AUTH_REQUIRED');

        expect(response.body.message)
            .toMatch(/\p{Script=Arabic}/u);
    });

    it('registers a new Google user without approval', async () => {
        const { user, subject } = await login();

        expect(user.id).toBe(subject);

        const stored = await db
            .collection('users')
            .findOne({
                _id: subject,
            });

        expect(stored).not.toBeNull();

        expect(stored.email)
            .toBe(`${subject}@example.com`);
    });

    it('does not duplicate returning users', async () => {
        const subject = randomUUID();

        const first = await login(subject);

        const second = await login(subject);

        expect(first.user.id)
            .toBe(second.user.id);

        const count = await db
            .collection('users')
            .countDocuments({
                _id: subject,
            });

        expect(count).toBe(1);
    });

    it('rejects tokens intended for another application', async () => {
        const credential =
            await googleCredential({
                audience:
                    'different.apps.googleusercontent.com',
            });

        const response = await guest()
            .post('/api/v1/auth/google')
            .send({ credential })
            .expect(401);

        expect(response.body.code)
            .toBe('AUTH_INVALID');
    });

    it('rejects an incorrect issuer', async () => {
        const credential =
            await googleCredential({
                issuer: 'https://example.com',
            });

        await guest()
            .post('/api/v1/auth/google')
            .send({ credential })
            .expect(401);
    });

    it('rejects expired Google tokens', async () => {
        const credential =
            await googleCredential({
                expiration:
                    Math.floor(Date.now() / 1000) - 120,
            });

        await guest()
            .post('/api/v1/auth/google')
            .send({ credential })
            .expect(401);
    });

    it('rejects forged token signatures', async () => {
        const forgedKey =
            await generateKeyPair('RS256');

        const credential =
            await googleCredential({
                privateKey: forgedKey.privateKey,
            });

        await guest()
            .post('/api/v1/auth/google')
            .send({ credential })
            .expect(401);
    });

    it('stores only hashed authentication tokens', async () => {
        const {
            cookie,
            subject,
        } = await login();

        const token = cookie.split('=')[1];

        const stored = await db
            .collection('auth_sessions')
            .findOne({
                userId: subject,
            });

        const expected = createHash('sha256')
            .update(token)
            .digest('hex');

        expect(stored._id).toBe(expected);

        expect(
            JSON.stringify(stored),
        ).not.toContain(token);
    });

    it('rejects expired sessions before TTL cleanup', async () => {
        const {
            client,
            subject,
        } = await login();

        await db
            .collection('auth_sessions')
            .updateMany(
                {
                    userId: subject,
                },

                {
                    $set: {
                        expiresAt: new Date(
                            Date.now() - 60_000,
                        ),
                    },
                },
            );

        const response = await client
            .get('/api/v1/auth/me')
            .expect(401);

        expect(response.body.code)
            .toBe('AUTH_EXPIRED');
    });

    it('invalidates stolen cookie copies after logout', async () => {
        const {
            client,
            cookie,
        } = await login();

        await client
            .get('/api/v1/auth/me')
            .expect(200);

        await client
            .post('/api/v1/auth/logout')
            .expect(204);

        await guest()
            .get('/api/v1/auth/me')
            .set('Cookie', cookie)
            .expect(401);
    });

    it('rejects requests from untrusted origins', async () => {
        const { client } = await login();

        const response = await client
            .post('/api/v1/auth/logout')
            .set(
                'Origin',
                'https://untrusted.example',
            )
            .expect(403);

        expect(response.body.code)
            .toBe('CSRF_INVALID');

        await client
            .get('/api/v1/auth/me')
            .expect(200);
    });

    it('rejects missing CSRF protection headers', async () => {
        const { client } = await login();

        const response = await client
            .post('/api/v1/auth/logout')
            .set('X-App-Request', '')
            .expect(403);

        expect(response.body.code)
            .toBe('CSRF_INVALID');
    });

    it('sets appropriate cookie security attributes', async () => {
        const credential =
            await googleCredential();

        const response = await guest()
            .post('/api/v1/auth/google')
            .send({ credential })
            .expect(200);

        const cookie =
            response.headers['set-cookie'][0];

        expect(cookie).toContain('HttpOnly');

        expect(cookie).toContain('SameSite=Lax');

        expect(cookie).toContain('Path=/');

        expect(response.body)
            .not.toHaveProperty('token');

        expect(response.body)
            .not.toHaveProperty('credential');
    });
});