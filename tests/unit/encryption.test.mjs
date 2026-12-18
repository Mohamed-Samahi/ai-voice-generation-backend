import {
    describe,
    it,
    expect,
} from 'vitest';

import {
    encrypt,
    decrypt,
} from '../../src/shared/security/encryption.ts';

describe('API key encryption', () => {
    const secret =
        'fake-elevenlabs-api-key-1234';

    const field = 'elevenLabsApiKey';

    it('encrypts and decrypts the original value', () => {
        const encrypted = encrypt(
            secret,
            field,
        );

        expect(encrypted.ciphertext)
            .not.toBe(secret);

        expect(
            decrypt(encrypted, field),
        ).toBe(secret);
    });

    it('produces different ciphertext for identical secrets', () => {
        const first = encrypt(secret, field);

        const second = encrypt(secret, field);

        expect(first.iv).not.toBe(second.iv);

        expect(first.ciphertext)
            .not.toBe(second.ciphertext);
    });

    it('rejects tampered ciphertext', () => {
        const encrypted = encrypt(
            secret,
            field,
        );

        const bytes = Buffer.from(
            encrypted.ciphertext,
            'base64',
        );

        bytes[0] ^= 1;

        expect(() =>
            decrypt(
                {
                    ...encrypted,

                    ciphertext:
                        bytes.toString('base64'),
                },
                field,
            ),
        ).toThrow();
    });

    it('rejects a different encryption context', () => {
        const encrypted = encrypt(
            secret,
            field,
        );

        expect(() =>
            decrypt(
                encrypted,
                'anotherApiKey',
            ),
        ).toThrow();
    });
});