
// fetch.bible's shared section breakdown (the BSB's, the same whatever translation prints it),
// headed in each language it's published in, so a book's sections and stories are titled alike
// in every translation of a language. Fetched directly until fetch-client v2.7.0 (which has
// fetch_section_headings_index()/fetch_section_headings()) is on npm

import {z} from 'zod'

import {doc_language} from 'paper-bible-typst'

import {content, endpoint} from '@/services/content'


// The verse range a section covers (fetch.bible's standard versification, which every
// translation is normalised to, though some omit verses inside a range)
export interface SectionRange {
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
}


// Where the index and each language's file are published
const HEADINGS_URL = `${endpoint}sections/headings/`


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
        const at = chapter * 1000 + verse
        return this.get_sections(book).find(section =>
            section.start_chapter * 1000 + section.start_verse <= at
            && at <= section.end_chapter * 1000 + section.end_verse) ?? null
    }

    // The heading for a passage: its own section's where it is exactly one, else that of the
    // section it starts in, which holds a story narrowed from its section (see Story)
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


// Fetch and validate one published JSON file. Malformed data is reported (it's fetch.bible's to
// fix), a network failure isn't (the caller falls back as when there's no file)
async function fetch_checked<T>(file:string, schema:z.ZodType<T>):Promise<T> {
    const response = await fetch(`${HEADINGS_URL}${file}`)
    if (!response.ok){
        throw new Error(`Section headings ${file} failed: ${response.status}`)
    }
    const parsed = schema.safeParse(await response.json())
    if (!parsed.success){
        const error = new Error(`Section headings ${file} malformed: ${parsed.error.message}`)
        // Loaded only now, since errors.ts checks the browser as soon as it's imported
        void import('@/services/errors').then(errors => errors.report_error('silent', error))
        throw error
    }
    return parsed.data
}


// The index and each language's headings, fetched once (a failure is forgotten, so the next call
// retries)
let index_promise:Promise<SectionHeadingsIndex>|null = null
const file_promises = new Map<string, Promise<SectionHeadings>>()


// The index of published languages
function fetch_index():Promise<SectionHeadingsIndex> {
    index_promise ??= fetch_checked('index.json', INDEX_SCHEMA).catch((error:unknown) => {
        index_promise = null
        throw error
    })
    return index_promise
}


// One file's headings
function fetch_file(id:string):Promise<SectionHeadings> {
    let promise = file_promises.get(id)
    if (!promise){
        promise = fetch_checked(`${id}.json`, FILE_SCHEMA)
            .then(file => new SectionHeadings(file.sections))
            .catch((error:unknown) => {
                file_promises.delete(id)
                throw error
            })
        file_promises.set(id, promise)
    }
    return promise
}


// The headings for a language written as doc_language() writes it, or null when it has none or
// they can't be fetched (callers then keep to what they did before there were any)
export async function fetch_section_headings(language:string|undefined)
        :Promise<SectionHeadings|null> {
    if (!language){
        return null
    }
    try {
        const id = section_headings_id(await fetch_index(), language)
        return id ? await fetch_file(id) : null
    } catch {
        return null
    }
}


// The headings for a translation's language (see fetch_section_headings)
export function fetch_bible_section_headings(bible:string):Promise<SectionHeadings|null> {
    return fetch_section_headings(doc_language({bibles: [bible]}, content.translations))
}


// Forget everything fetched, for tests
export function reset_section_headings():void {
    index_promise = null
    file_promises.clear()
}
