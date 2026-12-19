import {
    generateJson,
} from '../../shared/ai/generate-json.ts';

import {
    PRONUNCIATION_CORRECTION_PROMPT,
} from './correction.prompt.ts';

import {
    correctionOutputSchema,
    validateCorrectionOutput,
} from './correction.validation.ts';

import type {
    CorrectionSelection,
    ProposedAlias,
} from './correction.types.ts';

export async function proposePronunciations(
    selection: CorrectionSelection,

    apiKey: string,

    signal: AbortSignal,
): Promise<ProposedAlias[]> {
    const output = await generateJson({
        apiKey,

        signal,

        schema:
            correctionOutputSchema,

        instructions:
            PRONUNCIATION_CORRECTION_PROMPT,

        input: JSON.stringify({
            sentences:
                selection.sentences.map(
                    sentence => ({
                        sentenceId:
                            sentence.sentenceId,

                        text:
                            sentence.originalText,
                    }),
                ),

            targets:
                selection.targets.map(
                    target => ({
                        wordId:
                            target.wordId,

                        sentenceId:
                            target.sentenceId,

                        originalWord:
                            target.text,

                        wordIndex:
                            target.wordIndex,

                        start:
                            target.start,

                        end:
                            target.end,

                        previousAliases:
                            target.previousAliases,

                        readingMode:
                            target.readingMode,

                        existingVariants:
                            target.existingVariants,
                    }),
                ),
        }),
    });

    signal.throwIfAborted();

    return validateCorrectionOutput(
        selection.targets,

        output,
    );
}