import { createServer } from 'node:http';
import { once } from 'node:events';
import { writeSync } from 'node:fs';

import app from './app.ts';
import { env } from './config/env.ts';
import { logger } from './shared/logger/logger.ts';

import {
    connectDatabase,
    disconnectDatabase,
} from './database/mongodb.ts';

import {
    initializeSettings,
} from './modules/settings/settings.repository.ts';

import { MongoServerError } from 'mongodb';

import {
    startSessionCleanup,
    shutdownSessionStore,
} from './modules/sessions/session.store.ts';

import {
    initializeAuth,
} from './modules/auth/auth.repository.ts';

import {
    resumeAccountDeletions,
} from './modules/settings/account.service.ts';

import {
    initializeRecordings,
} from './modules/recordings/recording.repository.ts';

import {
    shutdownPlayback,
} from './modules/recordings/recording.playback.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const server = createServer(app);

let shuttingDown = false;
let startupPromise: Promise<void> | undefined;

const getErrorDetails = (error: unknown) => ({
    errorName: error instanceof Error
        ? error.name
        : 'UnknownError',

    ...(error instanceof MongoServerError && {
        errorCode: error.code,
        errorCodeName: error.codeName,
    }),
});

const closeServer = (): Promise<void> => {
    if (!server.listening) {
        return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
        server.close((error) => {
            if (error) {
                reject(error);
                return;
            }

            resolve();
        });
    });
};

const flushLogger = async (): Promise<void> => {
    const finished = once(logger, 'finish');

    logger.end();

    await finished;
};

const shutdown = async (
    reason: string,
    exitCode = 0,
): Promise<void> => {
    if (shuttingDown) {
        if (exitCode !== 0) {
            process.exitCode = exitCode;
        }

        return;
    }

    shuttingDown = true;
    process.exitCode = exitCode;

    const timeout = setTimeout(() => {
        writeSync(2, 'Graceful shutdown timed out\n');
        process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);

    logger.info('Graceful shutdown initiated', {
        reason,
        exitCode,
    });

    try {
        await startupPromise?.catch(() => undefined);

        const serverClosed = closeServer();

        shutdownPlayback();

        shutdownSessionStore();

        await serverClosed;

        logger.info('HTTP server closed');
    } catch (error) {
        process.exitCode = 1;

        logger.error('HTTP server shutdown failed', {
            ...getErrorDetails(error),
        });
    }

    try {
        await disconnectDatabase();

        logger.info('MongoDB connection closed');
    } catch (error) {
        process.exitCode = 1;

        logger.error('MongoDB disconnection failed', {
            ...getErrorDetails(error),
        });
    }

    try {
        logger.info('Application shutdown completed', {
            exitCode: process.exitCode,
        });

        await flushLogger();
    } catch {
        process.exitCode = 1;
        writeSync(2, 'Failed to flush application logs\n');
    } finally {
        // Keep the deadline active if unexpected handles remain.
        timeout.unref();
    }
};

const startServer = async (): Promise<void> => {
    if (env.NODE_ENV === 'test') {
        throw new Error(
            'Use the Vitest application harness in test mode',
        );
    }

    await connectDatabase();

    await initializeAuth();

    logger.info(
        'Authentication indexes initialized',
    );

    logger.info('MongoDB connection established');

    await initializeSettings();

    await initializeRecordings();

    logger.info(
        'Recording history indexes initialized',
    );

    await resumeAccountDeletions();

    logger.info(
        'Pending account deletions processed',
    );

    logger.info('Application settings initialized');

    if (shuttingDown) return;

    startSessionCleanup();

    const listening = once(server, 'listening');

    const host =
        env.NODE_ENV === 'production'
            ? '0.0.0.0'
            : '127.0.0.1';

    server.listen(env.PORT, host);

    await listening;

    logger.info('HTTP server started', {
        port: env.PORT,
    });
};

// Process lifecycle handlers

process.once('SIGINT', () => {
    void shutdown('SIGINT');
});

process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
});

process.on('unhandledRejection', (reason: unknown) => {
    logger.error('Unhandled promise rejection', {
        ...getErrorDetails(reason),
    });

    void shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (error, origin) => {
    try {
        writeSync(2, `${JSON.stringify({
            timestamp: new Date().toISOString(),
            level: 'error',
            message: 'Uncaught exception',
            origin,
            ...getErrorDetails(error),
        })}\n`);
    } finally {
        process.exit(1);
    }
});

server.on('error', (error) => {
    logger.error('HTTP server failure', {
        ...getErrorDetails(error),
        code: (error as NodeJS.ErrnoException).code,
    });

    void shutdown('httpServerError', 1);
});

// Application bootstrap

startupPromise = startServer();

void startupPromise.catch((error: unknown) => {
    if (shuttingDown) return;

    logger.error('Application startup failed', {
        ...getErrorDetails(error),
    });

    void shutdown('startupFailure', 1);
});