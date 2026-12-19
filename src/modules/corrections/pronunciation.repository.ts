import {
    db,
} from '../../database/mongodb.ts';

import {
    dictionaryKey,
} from '../dictionaries/dictionary.match.ts';

import type {
    PronunciationPair,
    PronunciationMap,
} from './pronunciation-context.ts';

interface PronunciationDocument {
    _id: string;

    userId: string;

    dictionaryId: string | null;

    voiceId: string;

    rules: Record<string, PronunciationPair>;

    updatedAt: Date;
}

const collection =
    db.collection<PronunciationDocument>(
        'contextual_pronunciations',
    );

function scopeId(
    userId: string,

    dictionaryId: string | null,

    voiceId: string,
): string {
    return JSON.stringify([
        userId,

        dictionaryId,

        voiceId,
    ]);
}

/**
 * Encode dictionary keys before using them
 * as MongoDB field names.
 */
function fieldName(
    word: string,
): string {
    return Buffer.from(
        dictionaryKey(word),

        'utf8',
    ).toString('base64url');
}

export async function getPronunciations(
    userId: string,

    dictionaryId: string | null,

    voiceId: string,
): Promise<PronunciationMap> {
    const document = await collection.findOne({
        _id: scopeId(
            userId,

            dictionaryId,

            voiceId,
        ),
    });

    const rules = new Map<
        string,
        PronunciationPair
    >();

    for (
        const pair of Object.values(
            document?.rules ?? {},
        )
    ) {
        rules.set(
            dictionaryKey(pair.word),

            pair,
        );
    }

    return rules;
}

/**
 * One atomic MongoDB update saves the approved
 * pronunciation pairs for this user and voice.
 */
export async function savePronunciations(
    userId: string,

    dictionaryId: string | null,

    voiceId: string,

    pairs: readonly PronunciationPair[],
): Promise<void> {
    if (!pairs.length) return;

    const fields: Record<
        string,
        PronunciationPair
    > = {};

    for (const pair of pairs) {
        const key = fieldName(pair.word);

        fields[`rules.${key}`] = pair;
    }

    await collection.updateOne(
        {
            _id: scopeId(
                userId,

                dictionaryId,

                voiceId,
            ),
        },

        {
            $setOnInsert: {
                userId,

                dictionaryId,

                voiceId,
            },

            $set: {
                ...fields,

                updatedAt: new Date(),
            },
        },

        {
            upsert: true,
        },
    );
}

export async function deletePronunciations(
    userId: string,
): Promise<void> {
    await collection.deleteMany({
        userId,
    });
}