import { z } from 'zod';

import type {
    Filter,
} from 'mongodb';

import {
    db,
} from '../../database/mongodb.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

export interface Recording {
    _id: string;

    ownerId: string;

    title: string;

    createdAt: Date;

    historyItemIds: string[];
}

const collection =
    db.collection<Recording>('recordings');

export async function initializeRecordings():
    Promise<void> {
    await collection.createIndex(
        {
            ownerId: 1,
            createdAt: -1,
            _id: -1,
        },
        {
            name: 'owner_recording_history',
        },
    );
}

export async function saveRecording(
    recording: Recording,
): Promise<void> {
    await collection.updateOne(
        {
            _id: recording._id,

            ownerId: recording.ownerId,
        },

        {
            $setOnInsert: {
                _id: recording._id,

                ownerId: recording.ownerId,

                title: recording.title,

                createdAt: recording.createdAt,

                historyItemIds:
                    recording.historyItemIds,
            },
        },

        {
            upsert: true,
        },
    );
}

export async function findRecording(
    ownerId: string,
    recordingId: string,
): Promise<Recording> {
    const recording =
        await collection.findOne({
            _id: recordingId,
            ownerId,
        });

    if (!recording) {
        throw new AppError(
            'RECORDING_NOT_FOUND',
        );
    }

    return recording;
}

const cursorSchema = z.strictObject({
    id: z.uuid(),

    createdAt: z.iso.datetime(),
});

function encodeCursor(
    id: string,
    createdAt: Date,
): string {
    return Buffer.from(
        JSON.stringify({
            id,
            createdAt:
                createdAt.toISOString(),
        }),
    ).toString('base64url');
}

function decodeCursor(value: string) {
    try {
        const decoded = JSON.parse(
            Buffer.from(
                value,
                'base64url',
            ).toString('utf8'),
        );

        const cursor =
            cursorSchema.parse(decoded);

        return {
            id: cursor.id,

            createdAt:
                new Date(cursor.createdAt),
        };
    } catch {
        throw new AppError(
            'HISTORY_CURSOR_INVALID',
        );
    }
}

function escapeRegex(
    value: string,
): string {
    return value.replace(
        /[.*+?^${}()|[\]\\]/g,
        '\\$&',
    );
}

interface ListRecordingsInput {
    limit: number;

    cursor?: string;

    search?: string;
}

export async function listRecordings(
    ownerId: string,

    input: ListRecordingsInput,
) {
    const filter: Filter<Recording> = {
        ownerId,
    };

    if (input.search) {
        filter.title = {
            $regex:
                escapeRegex(input.search),

            $options: 'i',
        };
    }

    if (input.cursor) {
        const cursor =
            decodeCursor(input.cursor);

        filter.$or = [
            {
                createdAt: {
                    $lt: cursor.createdAt,
                },
            },
            {
                createdAt:
                    cursor.createdAt,

                _id: {
                    $lt: cursor.id,
                },
            },
        ];
    }

    const rows = await collection
        .find(filter, {
            projection: {
                _id: 1,
                title: 1,
                createdAt: 1,
            },

            maxTimeMS: 3_000,
        })
        .sort({
            createdAt: -1,
            _id: -1,
        })
        .limit(input.limit + 1)
        .toArray();

    const hasMore =
        rows.length > input.limit;

    const items = rows
        .slice(0, input.limit)
        .map(recording => ({
            id: recording._id,

            title: recording.title,

            createdAt:
                recording.createdAt,
        }));

    const last = items.at(-1);

    return {
        items,

        nextCursor:
            hasMore && last
                ? encodeCursor(
                    last.id,
                    last.createdAt,
                )
                : null,
    };
}

export async function removeRecording(
    ownerId: string,
    recordingId: string,
): Promise<void> {
    const result =
        await collection.deleteOne({
            _id: recordingId,
            ownerId,
        });

    if (!result.deletedCount) {
        throw new AppError(
            'RECORDING_NOT_FOUND',
        );
    }
}

export async function removeUserRecordings(
    ownerId: string,
): Promise<void> {
    await collection.deleteMany({
        ownerId,
    });
}