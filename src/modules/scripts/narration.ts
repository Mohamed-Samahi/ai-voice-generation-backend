import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import {
    AppError,
} from '../../shared/errors/app-error.ts';

export const MAX_PERSONAL_TAGS = 20;

export const deliveryStyleSchema = z.enum([
    'auto',
    'calm',
    'balanced',
    'emotional',
    'energetic',
]);

export type DeliveryStyle = z.infer<
    typeof deliveryStyleSchema
>;

export const DELIVERY_STYLES = {
    auto: {
        label: 'تلقائي',
        instruction:
            'Choose a dignified delivery appropriate to the meaning and context.',
    },

    calm: {
        label: 'هادئ',
        instruction:
            'Use a composed, calm and clear delivery. Avoid whispering.',
    },

    balanced: {
        label: 'متوازن',
        instruction:
            'Use balanced delivery with natural emphasis and smooth transitions.',
    },

    emotional: {
        label: 'مؤثر',
        instruction:
            'Use heartfelt, dignified emotion without exaggeration or artificial sadness.',
    },

    energetic: {
        label: 'حماسي',
        instruction:
            'Use confident, energetic and engaging delivery without shouting.',
    },
} as const satisfies Record<
    DeliveryStyle,
    {
        label: string;
        instruction: string;
    }
>;

export const STYLE_OPTIONS =
    deliveryStyleSchema.options.map(id => ({
        id,
        label: DELIVERY_STYLES[id].label,
    }));

export interface NarrationTag {
    id: string;
    label: string;
}

export interface PersonalTag extends NarrationTag {
    requiredByDefault: boolean;
}

export interface NarrationPreferences {
    deliveryStyle?: DeliveryStyle;
    personalTags?: PersonalTag[];
}

export interface NarrationSelection {
    deliveryStyle?: DeliveryStyle;
    requiredTagIds?: string[];
}

export interface EffectiveNarration {
    deliveryStyle: DeliveryStyle;
    catalog: NarrationTag[];
    requiredTagIds: string[];
}

export const BUILT_IN_TAGS: NarrationTag[] = [
    'calm',
    'solemn',
    'emotional',
    'compassionate',
    'serious',
    'firm',
    'hopeful',
    'measured',
    'quietly', 'loudly', 'sorrowful', 'excited', 'deeply emotional',
    'heartfelt', 'reflective', 'assertive', 'incredulous', 'amazed',
    'slow', 'drawn out', 'short pause',
    'pause',
].map(label => ({
    id: label,
    label,
}));

export const requiredTagIdsSchema = z.array(
    z.string().min(1).max(64),
)
    .max(
        BUILT_IN_TAGS.length +
        MAX_PERSONAL_TAGS,
    )
    .refine(
        ids => new Set(ids).size === ids.length,
    );

const rawLabelSchema = z.string()
    .min(1)
    .max(64);

export const tagChangeSchema =
    z.discriminatedUnion('action', [
        z.strictObject({
            action: z.literal('add'),

            label: rawLabelSchema,

            requiredByDefault:
                z.boolean().optional(),
        }),

        z.strictObject({
            action: z.literal('update'),

            id: z.uuid(),

            label: rawLabelSchema.optional(),

            requiredByDefault:
                z.boolean().optional(),
        }),

        z.strictObject({
            action: z.literal('remove'),

            id: z.uuid(),
        }),
    ]);

export type TagChange = z.infer<
    typeof tagChangeSchema
>;

/**
 * Canonical representation:
 *
 * [Deeply Emotional]
 * deeply emotional
 * DEEPLY   EMOTIONAL
 *
 * All become "deeply emotional".
 */
export function normalizeTagLabel(
    input: string,
): string {
    if (
        input.length > 64 ||
        /[\r\n\t]/u.test(input)
    ) {
        throw new AppError('TAG_INVALID');
    }

    let label = input.trim();

    if (
        label.startsWith('[') &&
        label.endsWith(']')
    ) {
        label = label.slice(1, -1).trim();
    }

    label = label
        .toLowerCase()
        .replace(/ +/g, ' ');

    const validFormat =
        /^[a-z]+(?: [a-z]+){0,2}$/.test(label);

    const forbiddenInstruction =
        /\b(ignore|override|prompt|instructions?|system|assistant|rewrite|translate|output|execute|forget)\b/i
            .test(label);

    if (
        !validFormat ||
        label.length > 32 ||
        forbiddenInstruction
    ) {
        throw new AppError('TAG_INVALID');
    }

    return label;
}

function ensureUniqueLabel(
    tags: PersonalTag[],
    label: string,
    excludedId?: string,
): void {
    const duplicateBuiltIn =
        BUILT_IN_TAGS.some(
            tag => tag.label === label,
        );

    const duplicatePersonal = tags.some(
        tag =>
            tag.id !== excludedId &&
            tag.label === label,
    );

    if (
        duplicateBuiltIn ||
        duplicatePersonal
    ) {
        throw new AppError('TAG_DUPLICATE');
    }
}

/**
 * Pure settings transformation.
 *
 * Ownership is enforced by passing only
 * the authenticated user's saved tags.
 */
export function applyTagChange(
    current: PersonalTag[],
    change: TagChange,
): PersonalTag[] {
    if (change.action === 'add') {
        if (
            current.length >= MAX_PERSONAL_TAGS
        ) {
            throw new AppError('TAG_LIMIT');
        }

        const label = normalizeTagLabel(
            change.label,
        );

        ensureUniqueLabel(
            current,
            label,
        );

        return [
            ...current,

            {
                id: randomUUID(),

                label,

                requiredByDefault:
                    change.requiredByDefault ??
                    false,
            },
        ];
    }

    const existing = current.find(
        tag => tag.id === change.id,
    );

    if (!existing) {
        throw new AppError('TAG_NOT_FOUND');
    }

    if (change.action === 'remove') {
        return current.filter(
            tag => tag.id !== change.id,
        );
    }

    if (
        change.label === undefined &&
        change.requiredByDefault === undefined
    ) {
        throw new AppError('TAG_INVALID');
    }

    const label =
        change.label === undefined
            ? existing.label
            : normalizeTagLabel(change.label);

    ensureUniqueLabel(
        current,
        label,
        existing.id,
    );

    return current.map(tag =>
        tag.id === existing.id
            ? {
                ...tag,

                label,

                requiredByDefault:
                    change.requiredByDefault ??
                    existing.requiredByDefault,
            }
            : tag,
    );
}

/**
 * Resolve the exact choices for one generation.
 *
 * Undefined requiredTagIds uses saved defaults.
 * An explicit empty array clears all defaults.
 */
export function resolveNarration(
    settings: NarrationPreferences,
    selection: NarrationSelection,
    wordCount: number,
): EffectiveNarration {
    const personalTags =
        settings.personalTags ?? [];

    const deliveryStyle =
        selection.deliveryStyle ??
        settings.deliveryStyle ??
        'auto';

    const requiredTagIds =
        selection.requiredTagIds ??
        personalTags
            .filter(tag => tag.requiredByDefault)
            .map(tag => tag.id);

    const required = new Set(
        requiredTagIds,
    );

    if (
        required.size !== requiredTagIds.length
    ) {
        throw new AppError('TAG_DUPLICATE');
    }

    const available = [
        ...BUILT_IN_TAGS,
        ...personalTags,
    ];

    const availableIds = new Set(
        available.map(tag => tag.id),
    );

    for (const id of required) {
        if (!availableIds.has(id)) {
            throw new AppError('TAG_NOT_FOUND');
        }
    }

    // The first word needs a delivery tag.
    // A pause cannot occupy that position.
    const needsOpeningTag =
        requiredTagIds.every(
            id => id === 'pause' || id === 'short pause',
        );

    const minimumPlacements =
        required.size +
        (needsOpeningTag ? 1 : 0);

    if (minimumPlacements > wordCount) {
        throw new AppError('TAG_CAPACITY');
    }

    // Only explicitly selected personal tags
    // are available to Gemini for this run.
    // Existing personal tags may predate an equivalent built-in label.
    const selectedLabels = new Set(personalTags.filter(t => required.has(t.id)).map(t => t.label));
    const catalog = [
        ...BUILT_IN_TAGS.filter(tag => !selectedLabels.has(tag.label) || required.has(tag.id)),

        ...personalTags.filter(
            tag => required.has(tag.id),
        ),
    ].map(({ id, label }) => ({
        id,
        label,
    }));

    return {
        deliveryStyle,

        catalog,

        requiredTagIds: [
            ...requiredTagIds,
        ],
    };
}
