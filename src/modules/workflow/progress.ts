import type { Response } from 'express';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

import type {
    Progress,
    Session,
} from '../sessions/session.types.ts';

/**
 * Associates active SSE connections with their sessions.
 *
 * WeakMap allows released sessions to become eligible
 * for garbage collection.
 */
const streams = new WeakMap<
    Session,
    Set<Response>
>();

/**
 * Only expose public workflow information.
 * Never include tokens, original scripts or audio buffers.
 */
function frame(session: Session): string {
    const data = {
        sessionId: session.id,

        status: session.status,

        progress: session.progress,

        failure: session.failure,
    };

    return (
        'event: progress\n' +
        'data: ' +
        JSON.stringify(data) +
        '\n\n'
    );
}

function send(
    res: Response,
    data: string,
): void {
    if (res.destroyed || res.writableEnded) {
        return;
    }

    try {
        // Disconnect slow consumers to prevent
        // unbounded response buffering.
        if (!res.write(data)) {
            res.destroy();
        }
    } catch {
        res.destroy();
    }
}

export function subscribe(
    session: Session,
    res: Response,
): void {
    const clients =
        streams.get(session) ?? new Set<Response>();

    if (clients.size >= 3) {
        throw new AppError('STREAM_LIMIT');
    }

    res.set({
        'Content-Type': 'text/event-stream; charset=utf-8',

        'Cache-Control': 'no-store, no-transform',

        'X-Accel-Buffering': 'no',
    });

    streams.set(session, clients);

    clients.add(res);

    // Keeps idle connections alive through proxies.
    const heartbeat = setInterval(
        () => send(res, ': heartbeat\n\n'),
        15_000,
    );

    heartbeat.unref();

    res.once('close', () => {
        clearInterval(heartbeat);

        clients.delete(res);
    });

    res.once('error', () => {
        res.destroy();
    });

    res.flushHeaders();

    // Reconnecting clients receive the current state
    // without restarting the workflow.
    send(res, frame(session));
}

export function publish(
    session: Session,
    progress: Progress,
): void {
    session.progress = progress;

    const clients = streams.get(session);

    if (!clients?.size) {
        return;
    }

    const data = frame(session);

    for (const client of clients) {
        send(client, data);
    }
}

export function closeStreams(
    session: Session,
): void {
    const clients = streams.get(session);

    if (!clients) {
        return;
    }

    streams.delete(session);

    for (const client of clients) {
        if (
            !client.destroyed &&
            !client.writableEnded
        ) {
            client.end(
                'event: closed\n' +
                'data: {"message":"أُغلقت الجلسة."}\n\n',
            );
        }
    }

    clients.clear();
}