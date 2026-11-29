// fetch.bible's shared section breakdown (the BSB's, the same whatever translation prints it),
// headed in each language it's published in, so a book's sections are headed alike in every
// translation of a language. Fetched directly until fetch-client v2.7.0 (which has
// fetch_section_headings_index()/fetch_section_headings()) is on npm

import {z} from 'zod'

import {escape_typst} from './helpers.js'

import type {BibleBookTypst, PassageReference} from '@gracious.tech/fetch-client'


// The verse range a section covers (fetch.bible's standard versification, which every
// translation is normalised to, though some omit verses inside a range)
export interface SectionRange {
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
}


// External data, so checked before use: a positive whole chapter or verse number
const verse_number = z.number().int().positive()

const SECTION_SCHEMA = z.object({
    start_chapter: verse_number,
    start_verse: verse_number,
    end_chapter: verse_number,
    end_verse: verse_number,
    heading: z.string().trim().min(1),
})

const LANGUAGE_SCHEMA = z.object({language: z.string().min(1), script: z.string().optional()})

const INDEX_SCHEMA = z.record(z.string(), LANGUAGE_SCHEMA)

const FILE_SCHEMA = LANGUAGE_SCHEMA.extend({
    sections: z.record(z.string(), z.array(SECTION_SCHEMA)),
})

// One section of the shared breakdown, headed in its file's language
export type SectionHeading = z.infer<typeof SECTION_SCHEMA>

// The index of published files: file id -> its language (and script, for a language published
// in more than one)
export type SectionHeadingsIndex = z.infer<typeof INDEX_SCHEMA>


// A verse's position for ordering (cccvvv, as fetch-client numbers verses)
function verse_at(chapter:number, verse:number):number {
    return chapter * 1000 + verse
}


// One language's headings, looked up by book and verse
export class SectionHeadings {

    // Each book's sections, in order, covering the book with no gaps or overlaps
    constructor(private readonly books:Record<string, readonly SectionHeading[]>){}

    // A book's sections in order, or none for a book the file doesn't have
    get_sections(book:string):readonly SectionHeading[] {
        return this.books[book] ?? []
    }

    // The section containing a verse, or null for a verse outside the book's sections
    get_for_verse(book:string, chapter:number, verse:number):SectionHeading|null {
        const at = verse_at(chapter, verse)
        return this.get_sections(book).find(section =>
            verse_at(section.start_chapter, section.start_verse) <= at
            && at <= verse_at(section.end_chapter, section.end_verse)) ?? null
    }

    // The heading for a passage: its own section's where it is exactly one, else that of the
    // section it starts in, which holds a story narrowed from its section
    heading_for(book:string, range:SectionRange):string|null {
        const exact = this.get_sections(book).find(section =>
            section.start_chapter === range.start_chapter
            && section.start_verse === range.start_verse
            && section.end_chapter === range.end_chapter
            && section.end_verse === range.end_verse)
        return (exact ?? this.get_for_verse(book, range.start_chapter, range.start_verse))
            ?.heading ?? null
    }
}


// The id of the file headed in a language, written as doc_language() writes it ('vie',
// 'cmn-Hant'), or null when none is published. A script must match where either side names one,
// except that a file naming none serves a language published in one script only
export function section_headings_id(index:SectionHeadingsIndex, language:string):string|null {
    const [code, script] = language.split('-')
    const candidates = Object.entries(index).filter(([, entry]) => entry.language === code)
    const exact = candidates.find(([, entry]) => entry.script === script)
    if (exact){
        return exact[0]
    }
    const unscripted = candidates.find(([, entry]) => !entry.script)
    return unscripted && candidates.length === 1 ? unscripted[0] : null
}


// A cached fetch, remembered from when it started so it can go stale
interface Cached<T> {
    promise:Promise<T>
    at:number
}


// fetch.bible's published headings, each file fetched once (or again once older than `ttl_ms`,
// for a long-lived server). A failure is forgotten, so the next call retries. Malformed data is
// handed to `on_malformed` (it's fetch.bible's to fix); a network failure isn't
export class SectionHeadingsSource {

    private index:Cached<SectionHeadingsIndex>|null = null
    private files = new Map<string, Cached<SectionHeadings>>()

    constructor(private readonly endpoint:string,
        private readonly ttl_ms:number|null = null,
        private readonly on_malformed?:(error:Error) => void){}

    // The headings for a language written as doc_language() writes it, or null when it has none
    // or they can't be fetched (callers then keep to what they did without them)
    async fetch(language:string|undefined):Promise<SectionHeadings|null> {
        if (!language){
            return null
        }
        try {
            const id = section_headings_id(await this.fetch_index(), language)
            return id ? await this.fetch_file(id) : null
        } catch {
            return null
        }
    }

    // Forget everything fetched
    reset():void {
        this.index = null
        this.files.clear()
    }

    // The index of published languages
    private fetch_index():Promise<SectionHeadingsIndex> {
        if (!this.fresh(this.index)){
            const promise = this.fetch_checked('index.json', INDEX_SCHEMA)
            this.index = {promise, at: Date.now()}
            promise.catch(() => {
                if (this.index?.promise === promise){
                    this.index = null
                }
            })
        }
        return this.index!.promise
    }

    // One file's headings
    private fetch_file(id:string):Promise<SectionHeadings> {
        let cached = this.files.get(id)
        if (!this.fresh(cached)){
            const promise = this.fetch_checked(`${id}.json`, FILE_SCHEMA)
                .then(file => new SectionHeadings(file.sections))
            cached = {promise, at: Date.now()}
            this.files.set(id, cached)
            promise.catch(() => {
                if (this.files.get(id)?.promise === promise){
                    this.files.delete(id)
                }
            })
        }
        return cached!.promise
    }

    // Whether a cached fetch can still be used
    private fresh<T>(cached:Cached<T>|null|undefined):cached is Cached<T> {
        return !!cached && (this.ttl_ms === null || Date.now() - cached.at <= this.ttl_ms)
    }

    // Fetch and validate one published JSON file
    private async fetch_checked<T>(file:string, schema:z.ZodType<T>):Promise<T> {
        const response = await fetch(`${this.endpoint}sections/headings/${file}`)
        if (!response.ok){
            throw new Error(`Section headings ${file} failed: ${response.status}`)
        }
        const parsed = schema.safeParse(await response.json())
        if (!parsed.success){
            const error = new Error(`Section headings ${file} malformed: ${parsed.error.message}`)
            this.on_malformed?.(error)
            throw error
        }
        return parsed.data
    }
}


// A translation's own heading lines: section headings of any level, the reference range under
// one (#mr/#sr), and the range a major heading carries as a descriptive line (the BSB's
// "= BOOK I" then "#d[Psalms 1–41]"; a psalm's own superscription is a #d too, but never
// directly under a major heading)
const OWN_HEADINGS = /^(?:=[^=\n][^\n]*\n(?:#d\[[^\n]*\]\n)?|={2,6}\s[^\n]*\n|#[ms]r\[[^\n]*\]\n)/gm


// A translation's markup with its own headings hidden (Blueprint show_headings off). Each heading
// leaves a blank line in its place, since it was often the only thing ending the paragraph before
// it: fetch.bible emits no blank line where a chapter opens, nor after some lines (e.g. #lf), so
// without one the next chapter or section would run on in the same paragraph
export function without_own_headings(markup:string):string {
    return markup.replace(OWN_HEADINGS, '\n')
}


// A heading line for our heading, as a section heading of the level translations use for theirs
function heading_line(heading:string):string {
    // A `//` would start a comment
    return `== ${escape_typst(heading).replace(/\//g, '\\/')}\n`
}


// A passage of a translation headed by the shared breakdown rather than its own headings (major
// ones included): cut at each section that starts inside it, each part opening on that section's
// heading, so a part ends and the next begins cleanly even mid-paragraph or mid-poem (fetch-client
// closes and reopens whatever's open at a cut, as it does at chapter breaks). A passage starting
// partway into a section opens unheaded, as a translation never heads one mid-section
export function passage_with_section_headings(book:BibleBookTypst, ref:PassageReference,
        sections:readonly SectionHeading[]):string {
    // A whole book's reference ends where it starts, so its end is the last section's
    const last = sections.at(-1)!
    const [end_chapter, end_verse] = ref.type === 'book'
        ? [last.end_chapter, last.end_verse] : [ref.end_chapter, ref.end_verse]
    const start = verse_at(ref.start_chapter, ref.start_verse)
    const end = verse_at(end_chapter, end_verse)

    // Where each part starts and the section heading it, in order
    const parts:{section:SectionHeading|null, chapter:number, verse:number}[] = [
        {section: null, chapter: ref.start_chapter, verse: ref.start_verse}]
    for (const section of sections){
        const at = verse_at(section.start_chapter, section.start_verse)
        if (at === start){
            parts[0]!.section = section
        } else if (at > start && at <= end){
            parts.push({section, chapter: section.start_chapter, verse: section.start_verse})
        }
    }
    let markup = ''
    parts.forEach((part, index) => {
        // A part ends on the verse before the next starts: verse 0 of a chapter ends a part on
        // the chapter before's last verse, as fetch-client reads it
        const next = parts[index + 1]
        const text = book.get_passage(part.chapter, part.verse,
            next ? next.chapter : end_chapter, next ? next.verse - 1 : end_verse,
            {attribute: false}).replace(OWN_HEADINGS, '')
        if (!text.trim()){
            return  // A part this translation has no verses of (all omitted)
        }
        // Each heading starts its own line, after any chapter marker (as a translation's own do)
        if (markup && !markup.endsWith('\n')){
            markup += '\n'
        }
        const heading = part.section ? heading_line(part.section.heading) : ''
        const chapter = /^#ch\(\d+\)\n/.exec(text)?.[0] ?? ''
        markup += chapter + heading + text.slice(chapter.length)
    })
    return markup
}
