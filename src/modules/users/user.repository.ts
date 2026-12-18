import { db } from '../../database/mongodb.ts';

export interface User {
    _id: string;

    email: string | null;

    name: string | null;

    picture: string | null;

    createdAt: Date;

    lastLoginAt: Date;
}

export interface GoogleIdentity {
    subject: string;

    email: string | null;

    name: string | null;

    picture: string | null;
}

const users = db.collection<User>('users');

/**
 * Google subject identifiers uniquely identify
 * accounts independently of their email addresses.
 *
 * This MVP supports Google authentication exclusively.
 * MongoDB's unique _id index prevents duplicate users.
 */
export async function findOrCreateUser(
    identity: GoogleIdentity,
): Promise<User> {
    const now = new Date();

    const user = await users.findOneAndUpdate(
        {
            _id: identity.subject,
        },

        {
            $set: {
                email: identity.email,

                name: identity.name,

                picture: identity.picture,

                lastLoginAt: now,
            },

            $setOnInsert: {
                createdAt: now,
            },
        },

        {
            upsert: true,

            returnDocument: 'after',
        },
    );

    if (!user) {
        throw new Error(
            'Unable to persist authenticated user',
        );
    }

    return user;
}

export function findUserById(
    userId: string,
) {
    return users.findOne({
        _id: userId,
    });
}