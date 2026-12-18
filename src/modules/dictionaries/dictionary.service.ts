import {
    AppError,
} from '../../shared/errors/app-error.ts';

import {
    getDictionaryWithRules,
} from '../../shared/elevenlabs/elevenlabs.resources.ts';

import {
    findSettings,
} from '../settings/settings.repository.ts';

import {
    decryptProviderKey,
} from '../settings/settings.service.ts';

import {
    buildDictionaryIndex,
    matchDictionaryWord,
} from './dictionary.match.ts';

export async function getSelectedDictionary(
    userId: string,

    word?: string,
) {
    const settings = await findSettings(
        userId,
    );

    /**
     * Dictionary configuration is optional.
     *
     * An unconfigured user can continue generating
     * recordings without a pronunciation dictionary.
     */
    if (!settings.dictionaryId) {
        return {
            dictionary: null,

            total: 0,

            entries: [],

            match: null,
        };
    }

    const apiKey = decryptProviderKey(
        settings,

        'elevenLabsApiKey',
    );

    const dictionary =
        await getDictionaryWithRules(
            apiKey,

            settings.dictionaryId,
        );

    /**
     * A provider request may take several seconds.
     *
     * Reject stale results if the user disconnected
     * their account or selected another dictionary
     * while this request was in progress.
     */
    const latestSettings = await findSettings(
        userId,
    );

    if (
        latestSettings.credentialVersion !==
        settings.credentialVersion ||

        latestSettings.dictionaryId !==
        settings.dictionaryId
    ) {
        throw new AppError(
            'SETTINGS_CONFLICT',
        );
    }

    const metadata = {
        id:
            dictionary.id,

        name:
            dictionary.name,

        versionId:
            dictionary.versionId,

        permission:
            dictionary.permission,

        totalRules:
            dictionary.rules.length,
    };

    if (word === undefined) {
        return {
            dictionary: metadata,

            total:
                dictionary.rules.length,

            entries:
                dictionary.rules,

            match: null,
        };
    }

    const index = buildDictionaryIndex(
        dictionary.rules,
    );

    const result = matchDictionaryWord(
        index,

        word,
    );

    return {
        dictionary: metadata,

        total:
            result.rules.length,

        entries:
            result.rules,

        match:
            result.status,
    };
}