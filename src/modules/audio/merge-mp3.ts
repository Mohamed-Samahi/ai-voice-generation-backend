import { spawn } from 'node:child_process';

import { once } from 'node:events';

import { Readable } from 'node:stream';

import {
    pipeline,
} from 'node:stream/promises';

import {
    env,
} from '../../config/env.ts';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

/**
 * Internal audio format shared by all decoders
 * and the final MP3 encoder.
 *
 * 16-bit PCM, 44.1 kHz, mono.
 */
const pcm = [
    '-f', 's16le',
    '-ar', '44100',
    '-ac', '1',
];

/**
 * Execute FFmpeg using standard input and output.
 *
 * Async generators allow audio to flow incrementally
 * between processes without retaining the entire
 * decoded recording in application memory.
 */
async function* transcode(
    args: string[],
    input: Iterable<Buffer> | AsyncIterable<Buffer>,
    signal: AbortSignal,
): AsyncGenerator<Buffer> {
    signal.throwIfAborted();

    const child = spawn(
        env.FFMPEG_PATH,

        [
            '-hide_banner',
            '-loglevel', 'error',
            '-nostdin',
            '-xerror',
            ...args,
        ],

        {
            stdio: [
                'pipe',
                'pipe',
                'ignore',
            ],

            windowsHide: true,

            signal,

            killSignal: 'SIGKILL',
        },
    );

    const done = Promise.all([
        once(child, 'close'),

        pipeline(
            Readable.from(input),
            child.stdin,
            { signal },
        ),
    ])
        .then(([[code]]) => code === 0)
        .catch(() => {
            child.kill('SIGKILL');

            return false;
        });

    try {
        let bytes = 0;

        for await (const chunk of child.stdout) {
            bytes += chunk.length;

            yield chunk;
        }

        if (!(await done) || !bytes) {
            throw new AppError('MERGE_FAILED');
        }
    } finally {
        if (child.exitCode === null) {
            child.kill('SIGKILL');
        }

        await done;
    }
}

/**
 * Decode individual MP3 clips sequentially and
 * encode one continuous MP3 recording.
 *
 * No temporary audio files are created.
 */
export async function mergeMp3(
    clips: Buffer[],
    maxBytes: number,
    signal: AbortSignal,
): Promise<Buffer> {
    if (
        !clips.length ||
        clips.some(clip => !clip.length)
    ) {
        throw new AppError('CLIP_MISSING');
    }

    if (maxBytes <= 0) {
        throw new AppError('AUDIO_LIMIT');
    }

    const stop = new AbortController();

    const timeout = AbortSignal.timeout(120_000);

    const active = AbortSignal.any([
        signal,
        timeout,
        stop.signal,
    ]);

    /**
     * Decode one sentence at a time.
     * Preserve the original sentence order.
     */
    async function* samples() {
        for (const clip of clips) {
            yield* transcode(
                [
                    '-f', 'mp3',

                    '-i', 'pipe:0',

                    ...pcm,

                    'pipe:1',
                ],

                [clip],

                active,
            );
        }
    }

    const chunks: Buffer[] = [];

    let size = 0;

    try {
        const encoded = transcode(
            [
                ...pcm,

                '-i', 'pipe:0',

                '-c:a', 'libmp3lame',

                '-b:a', '128k',

                '-write_xing', '0',

                '-f', 'mp3',

                'pipe:1',
            ],

            samples(),

            active,
        );

        for await (const chunk of encoded) {
            size += chunk.length;

            if (size > maxBytes) {
                stop.abort();

                throw new AppError('AUDIO_LIMIT');
            }

            chunks.push(chunk);
        }

        active.throwIfAborted();

        return Buffer.concat(chunks, size);
    } catch (error) {
        if (signal.aborted) {
            throw new AppError('SESSION_CLOSED');
        }

        if (timeout.aborted) {
            throw new AppError('MERGE_TIMEOUT');
        }

        if (error instanceof AppError) {
            throw error;
        }

        throw new AppError('MERGE_FAILED');
    } finally {
        stop.abort();
    }
}