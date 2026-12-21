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

const heading = /^(?:سند الحديث|السند|الاسناد|متن الحديث|المتن|نص الحديث|الحديث)\s*[:：]\s*/u;
const chain = /^(?:[٠-٩0-9]+[.)\-–]\s*)?(?:وعن|عن|حدثنا|حدثني|اخبرنا|اخبرني|سمعت)\s/u;
const citation = /(?<!\p{L})(?:[(\[]\s*)?(?:(?:رواه|اخرجه)\s+(?:مسلم|البخاري|احمد|ابو داود|الترمذي|النسائي|ابن ماجه|مالك|الدارمي|ابن حبان|الحاكم|الطبراني|البيهقي|الشيخان)|متفق\s+عليه)(?=[\s:：.،(\[)\]]|$)/u;
const translation = /(?<!\p{L})[(\[]?(?:الترجمة|ترجمة الحديث|ترجمة|معاني الكلمات|شرح المفردات|المصدر|التخريج|translation|glossary)(?=\s*[:：]|$)/iu;
const definition = /^(?!(?:قال|قالت|قلت|قلنا|قالوا|فقال|فقلت|فقالوا|سئل|فسال|قيل|فقالت|فقلنا|يقول|سمعت)\s*[:：])(\p{Script=Arabic}{1,30})\s*[:：]\s+\S/u;

// Return original slices, including CRLF and the original order of vowel marks.
// A citation on one line must never discard later narration or commentary.
function removeNotes(source: string, hadeeth: boolean): string {
    const seenWords = new Set<string>();
    const kept: string[] = [];
    let inQuote = false;
    let inGlossary = false;
    let inTranslation = false;
    for (const line of source.trim().split(/(?<=\n)/u)) {
        const { value, offsets } = searchable(line);
        const label = hadeeth && !inQuote ? heading.exec(value.trimStart()) : null;
        const start = label ? value.indexOf(label[0]) + label[0].length : 0;
        const body = value.slice(start).trimEnd();
        if (!inQuote) {
            if (inTranslation) {
                if (body.trim() && !label && !/^\s*(?:الشرح|شرح الحديث|التعليق)\s*[:：]/u.test(body)) continue;
                inTranslation = false;
            }
            if (/^\s*(?:الترجمة|ترجمة الحديث|ترجمة|translation)\s*[:：]?$/iu.test(body)) {
                inTranslation = true;
                continue;
            }
            const glossaryWord = definition.exec(body.trimStart())?.[1];
            if (glossaryWord && (inGlossary || seenWords.has(glossaryWord))) continue;
            if (/^(?:معاني الكلمات|شرح المفردات|glossary)\s*(?:[:：]|$)/iu.test(body.trimStart())) {
                inGlossary = true;
                continue;
            }
            if (body.trim()) inGlossary = false;
            // A standalone translation may use any non-Arabic script.
            if (/\p{L}/u.test(body) && !/\p{Script=Arabic}/u.test(body)) continue;
        }

        // Ignore metadata-like words inside the quotation itself.
        const visible = body.replace(/[«“»”"]|[^«“»”"]+/gu, part => {
            if (part === '"' || part === '«' || part === '“' || part === '»' || part === '”') {
                inQuote = part === '"' ? !inQuote : part === '«' || part === '“';
                return part;
            }
            return inQuote ? ' '.repeat(part.length) : part;
        });
        const end = Math.min(
            citation.exec(visible)?.index ?? Infinity,
            translation.exec(visible)?.index ?? Infinity,
            /(?:^|\s)[(\[]?[a-z]{2,}\s+[a-z]/iu.exec(visible)?.index ?? Infinity,
        );
        if (hadeeth) {
            for (const word of body.slice(0, end).matchAll(/\p{Script=Arabic}+/gu)) {
                seenWords.add(word[0]);
            }
        }
        if (end === Infinity) {
            kept.push(line.slice(offsets[start]));
        } else {
            const retained = line.slice(offsets[start], offsets[start + end]).trimEnd();
            if (retained) kept.push(retained + (line.match(/\r?\n$/u)?.[0] ?? ''));
        }
    }
    return kept.join('').trim();
}

export function extractHadeeth(source: string): string {
    const hadeeth = removeNotes(source, true);
    const { value } = searchable(hadeeth);
    const foreign = /(?=\p{L})\P{Script=Arabic}/u.test(value);
    const arabic = /(?=\p{L})\p{Script=Arabic}/u;
    // A narrator's name alone is not a complete narration. Never use this
    // check to select a new starting offset or to reconstruct the text.
    const introductionOnly = chain.test(value) && (
        /(?:قالت?|يقول|سمعت)[،.\s:：]*$/u.test(value)
        || !/(?:قال|يقول|سمعت|[«“":：\n])/u.test(value)
    );
    if (!arabic.test(value) || foreign || introductionOnly) {
        throw new AppError('HADEETH_UNCLEAR');
    }
    return hadeeth;
}

export function prepareSections(input: NarrationSections): NarrationSections {
    return {
        title: input.title.trim(),
        hadeeth: extractHadeeth(input.hadeeth),
        text: removeNotes(input.text, false),
    };
}
