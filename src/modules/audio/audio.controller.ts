import type {
    RequestHandler,
} from 'express';

import {
    getSessionToken,
} from '../sessions/session.controller.ts';

import * as audioService from './audio.service.ts';

export const getVoices: RequestHandler = async (
    _req,
    res,
) => {
    const voices =
        await audioService.getAvailableVoices();

    res.status(200).json({
        total: voices.length,

        voices,
    });
};

export const getDictionaries: RequestHandler = async (
    _req,
    res,
) => {
    const dictionaries =
        await audioService.getAvailableDictionaries();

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

export const getSentenceAudio: RequestHandler<{
    sentenceId: string;
}> = (
    req,
    res,
) => {
        const token = getSessionToken(req);

        const audio = audioService.getAudioClip(
            token,
            req.params.sentenceId,
        );

        res.set({
            'Content-Type': 'audio/mpeg',

            'Content-Length': String(audio.length),

            'Content-Disposition': 'inline',

            'Cache-Control': 'no-store',
        });

        res.status(200).end(audio);
    };