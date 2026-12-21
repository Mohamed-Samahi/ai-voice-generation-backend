import { AppError } from '../../shared/errors/app-error.ts';

export interface NarrationSections {
    title: string;
    hadeeth: string;
    text: string;
}

export function joinSections(parts: NarrationSections): string {
    return [parts.title, parts.hadeeth, parts.text].filter(Boolean).join('\n');
}

// Match metadata on a separate copy. Only original UTF-16 slices may be
// returned, including when a shadda and a vowel occur in either order.
function searchable(source: string) {
    let value = '';
    const offsets: number[] = [];
    for (let i = 0; i < source.length; i++) {
        const c = source[i];
        if (/[\p{M}ـ\u200e\u200f]/u.test(c)) continue;
        offsets.push(i);
        value += c.replace(/[أإآٱ]/u, 'ا');
    }
    offsets.push(source.length);
    return { value, offsets };
}

const chain = /^(?:[٠-٩0-9]+[.)\-–]\s*)?(?:وعن|عن|حدثنا|حدثني|اخبرنا|اخبرني|روي|روى|سمعت|سند الحديث|السند|الاسناد)(?:\s|[:،])/u;
const prophet = /(?:رسول\s+الله|النبي)(?:\s*[-–—(]?[ \t]{0,3}(?:صلى الله عليه وسلم|ﷺ)\s*[-–—)]?)?(?:[\s،]*(?:انه\s+)?(?:يقول|قال)(?=\s|[:«"“]))?/u;
const heading = /(?:^|\n)\s*(?:متن الحديث|المتن|نص الحديث|الحديث)\s*[:：]\s*/u;
const notes = /(?<![\p{L}\p{M}])[(\[]?[ \t]{0,2}(?:رواه|اخرجه|متفق عليه|المصدر|التخريج|معاني الكلمات|شرح المفردات|الترجمة|ترجمة الحديث|ترجمة|معنى الحديث|translation|glossary)(?=[\s:：.)\]]|$)/iu;
const definition = /(?<=\n|[.!؟] )[ \t]*(?!(?:قال|قالت|قلت|قلنا|قالوا|فقال|فقلت|فقالوا|سئل|فسال|قيل|فقالت|فقلنا|يقول)\s*[:：])[\p{Script=Arabic}]{1,30}[ \t]*[:：][ \t]+/u;

function unclear(): never {
    throw new AppError('HADEETH_UNCLEAR');
}

export function extractMatn(source: string): string {
    const raw = source.trim();
    const { value, offsets } = searchable(raw);
    const label = heading.exec(value);
    let start = label ? label.index + label[0].length : 0;
    const body = value.slice(start);
    const attribution = prophet.exec(body);
    const narrated = chain.test(body) ||
        /^[^\n:]{1,100}\sرضي الله عنه(?:ما|ا)?[،\s]/u.test(body);
    const prefix = /^(?:قال|يقول|ان)\s+(?:رسول الله|النبي)/u;
    if (attribution && (narrated || prefix.test(body) ||
        (attribution.index === 0 && /(?:قال|يقول)$/u.test(attribution[0])))) {
        start += attribution.index + attribution[0].length;
    } else if (narrated) {
        const boundary = /(?:قال(?:ت)?|يقول)\s*[:：]\s*(?!سمعت|حدثنا|اخبرنا)/u.exec(body);
        if (!boundary) unclear();
        start += boundary.index + boundary[0].length;
    }
    if (start) {
        start += /^[\s:：،\-–—]*/u.exec(value.slice(start))![0].length;
    }

    const rest = value.slice(start);
    let end = rest.length;
    // A translation or glossary may follow a multi-sentence matn.
    // Delimiters and marks belonging to the matn must survive the cut.
    for (const pattern of [notes, definition, /[a-z]{2,}/iu]) {
        const match = pattern.exec(rest);
        if (match) end = Math.min(end, match.index);
    }
    const matn = raw.slice(offsets[start], offsets[start + end]).trim();
    const check = searchable(matn).value;
    // Reject uncertain boundaries instead of sending residual chain text
    // or a second language to the speech provider.
    const foreignLetters = Array.from(check).some(character =>
        /\p{L}/u.test(character) && !/\p{Script=Arabic}/u.test(character),
    );
    if (
        !/\p{Script=Arabic}/u.test(check) ||
        !/\p{L}/u.test(check) ||
        foreignLetters ||
        chain.test(check) ||
        /(?:حدثنا|اخبرنا|رضي الله عن|(?:^|\n)عن\s)/u.test(check)
    ) unclear();
    return matn;
}

export function prepareSections(input: NarrationSections): NarrationSections {
    return {
        title: input.title.trim(),
        hadeeth: extractMatn(input.hadeeth),
        text: input.text.trim(),
    };
}
