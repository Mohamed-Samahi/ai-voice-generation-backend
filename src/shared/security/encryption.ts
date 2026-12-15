import {
    createCipheriv,
    createDecipheriv,
    randomBytes,
} from 'node:crypto';

import { env } from '../../config/env.ts';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

const encryptionKey = Buffer.from(
    env.ENCRYPTION_MASTER_KEY,
    'hex',
);

export interface EncryptedValue {
    iv: string;
    ciphertext: string;
    authTag: string;
}

export const encrypt = (
    value: string,
    context: string,
): EncryptedValue => {
    const iv = randomBytes(IV_LENGTH);

    const cipher = createCipheriv(
        ALGORITHM,
        encryptionKey,
        iv,
        { authTagLength: AUTH_TAG_LENGTH },
    );

    cipher.setAAD(Buffer.from(context, 'utf8'));

    const ciphertext = Buffer.concat([
        cipher.update(value, 'utf8'),
        cipher.final(),
    ]);

    return {
        iv: iv.toString('base64'),
        ciphertext: ciphertext.toString('base64'),
        authTag: cipher.getAuthTag().toString('base64'),
    };
};

export const decrypt = (
    encrypted: EncryptedValue,
    context: string,
): string => {
    const decipher = createDecipheriv(
        ALGORITHM,
        encryptionKey,
        Buffer.from(encrypted.iv, 'base64'),
        { authTagLength: AUTH_TAG_LENGTH },
    );

    decipher.setAAD(Buffer.from(context, 'utf8'));

    decipher.setAuthTag(
        Buffer.from(encrypted.authTag, 'base64'),
    );

    const decrypted = Buffer.concat([
        decipher.update(
            Buffer.from(encrypted.ciphertext, 'base64'),
        ),
        decipher.final(),
    ]);

    return decrypted.toString('utf8');
};