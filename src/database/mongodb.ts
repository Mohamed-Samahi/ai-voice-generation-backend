import { MongoClient } from 'mongodb';

import { env } from '../config/env.ts';

const client = new MongoClient(env.MONGODB_URI, {
    maxPoolSize: 5,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 10_000,
    connectTimeoutMS: 10_000,
});

export const db = client.db('voice_clone');

export const connectDatabase = async (): Promise<void> => {
    await client.connect();

    await db.command({ ping: 1 });
};

export const disconnectDatabase = async (): Promise<void> => {
    await client.close();
};