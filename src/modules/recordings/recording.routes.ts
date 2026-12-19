import {
    Router,
} from 'express';

import type {
    RequestHandler,
} from 'express';

import { z } from 'zod';

import {
    getAuth,
} from '../auth/auth.middleware.ts';

import {
    sendMp3,
} from '../audio/audio.controller.ts';

import {
    withAccountLock,
} from '../../shared/concurrency/account-lock.ts';

import {
    listRecordings,
    removeRecording,
} from './recording.repository.ts';

import {
    getSavedRecordingAudio,
    clearRecordingPlayback,
} from './recording.playback.ts';

const router = Router();

const recordingIdSchema = z.uuid();

const listSchema = z.strictObject({
    search: z.string()
        .trim()
        .max(100)
        .optional(),

    cursor: z.string()
        .min(1)
        .max(500)
        .optional(),

    limit: z.coerce.number()
        .int()
        .min(1)
        .max(50)
        .default(20),
});

router.get(
    '/',

    async (req, res) => {
        const { user } = getAuth(req);

        const input =
            listSchema.parse(req.query);

        const result =
            await listRecordings(
                user._id,
                input,
            );

        res.status(200).json(result);
    },
);

function deliverRecording(
    download: boolean,
): RequestHandler {
    return async (req, res) => {
        const {
            user,
            loginId,
        } = getAuth(req);

        const recordingId =
            recordingIdSchema.parse(
                req.params.id,
            );

        const controller =
            new AbortController();

        const onClose = () => {
            if (!res.writableEnded) {
                controller.abort();
            }
        };

        res.once('close', onClose);

        try {
            const audio =
                await getSavedRecordingAudio(
                    user._id,

                    loginId,

                    recordingId,

                    controller.signal,
                );

            if (
                controller.signal.aborted ||
                res.destroyed
            ) {
                return;
            }

            sendMp3(
                req,
                res,
                audio,
                download,
            );
        } catch (error) {
            if (
                controller.signal.aborted ||
                res.destroyed
            ) {
                return;
            }

            throw error;
        } finally {
            res.removeListener(
                'close',
                onClose,
            );
        }
    };
}

router.get(
    '/:id/audio',
    deliverRecording(false),
);

router.get(
    '/:id/download',
    deliverRecording(true),
);

router.delete(
    '/:id',

    async (req, res) => {
        const { user } = getAuth(req);

        const recordingId =
            recordingIdSchema.parse(
                req.params.id,
            );

        await withAccountLock(
            user._id,

            async () => {
                await removeRecording(
                    user._id,
                    recordingId,
                );

                clearRecordingPlayback(
                    user._id,
                    recordingId,
                );
            },
        );

        res.status(204).end();
    },
);

export default router;