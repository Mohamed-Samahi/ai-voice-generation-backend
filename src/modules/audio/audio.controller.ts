import type {
    Request,
    Response,
    RequestHandler,
} from 'express';

import {
    getSessionToken,
} from '../sessions/session.controller.ts';

import * as audioService from './audio.service.ts';

import {
    getAuth,
} from '../auth/auth.middleware.ts';

import { z } from 'zod';

export const getVoices: RequestHandler =
    async (req, res) => {
        const { user } = getAuth(req);

        const voices =
            await audioService.getAvailableVoices(
                user._id,
            );

        res.status(200).json({
            total: voices.length,

            voices,
        });
    };

export const getDictionaries: RequestHandler =
    async (req, res) => {
        const { user } = getAuth(req);

        const dictionaries =
            await audioService
                .getAvailableDictionaries(
                    user._id,
                );

        res.status(200).json({
            total: dictionaries.length,

            dictionaries,
        });
    };

export const generateAudio: RequestHandler = async (
    req,
    res,
) => {
    const token = getSessionToken(req);

    const result = await audioService.generateAudio(
        token,
    );

    res.status(200).json(result);
};

/**
 * Shared MP3 response handler.
 *
 * Supports:
 * - Full playback
 * - Individual sentence playback
 * - Partial content requests
 * - MP3 downloads
 * - HEAD requests
 */
export function sendMp3(
    req: Request,
    res: Response,
    audio: Buffer,
    download = false,
): void {
    res.set({
        'Content-Type': 'audio/mpeg',

        'Accept-Ranges': 'bytes',

        'Cache-Control': 'private, no-store',

        'Content-Disposition': download
            ? 'attachment; filename="recording.mp3"'
            : 'inline',
    });

    const ranges = req.range(audio.length);

    if (ranges === -1) {
        res.set(
            'Content-Range',
            `bytes */${audio.length}`,
        );

        res.status(416).end();

        return;
    }

    if (
        Array.isArray(ranges) &&
        ranges.type === 'bytes' &&
        ranges.length === 1
    ) {
        const { start, end } = ranges[0];

        res.status(206).set(
            'Content-Range',

            `bytes ${start}-${end}/${audio.length}`,
        );

        // subarray creates a view over existing memory
        // without copying the underlying audio buffer.
        audio = audio.subarray(
            start,
            end + 1,
        );
    }

    res.set(
        'Content-Length',
        String(audio.length),
    );

    res.end(
        req.method === 'HEAD'
            ? undefined
            : audio,
    );
}

/**
 * Individual sentence playback.
 */
export const getSentenceAudio: RequestHandler<{
    sentenceId: string;
}> = (
    req,
    res,
) => {
        const audio = audioService.getAudioClip(
            getSessionToken(req),

            req.params.sentenceId,
        );

        sendMp3(req, res, audio);
    };

/**
 * Complete recording playback.
 */
export const preview: RequestHandler = (
    req,
    res,
) => {
    const audio = audioService.getRecording(
        getSessionToken(req),
    );

    sendMp3(req, res, audio);
};

/**
 * Approve the complete recording.
 */
const approveSchema = z.strictObject({
    title: z.string()
        .trim()
        .min(1)
        .max(120)
        .refine(
            value => !/\p{C}/u.test(value),
        )
        .optional(),

    audioRevision: z.number()
        .int()
        .positive()
        .optional(),
});

export const approve: RequestHandler =
    async (req, res) => {
        const input = approveSchema.parse(
            req.body ?? {},
        );

        const result =
            await audioService.approveRecording(
                getSessionToken(req),
                input,
            );

        res.status(200).json(result);
    };

/**
 * Download the approved recording.
 */
export const download: RequestHandler = (
    req,
    res,
) => {
    const audio = audioService.getRecording(
        getSessionToken(req),

        true,
    );

    sendMp3(
        req,
        res,
        audio,
        true,
    );
};