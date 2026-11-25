// fetch.bible's shared section breakdown, headed per language (see section_headings.ts in
// paper-bible-typst, which fetches it for the renderer too): the app titles stories and lists
// them by it, through the shared BibleContent instance so both use the one cached copy

import {doc_language} from 'paper-bible-typst'

import {bible_content, content} from '@/services/content'

import type {SectionHeadings} from 'paper-bible-typst'

export {SectionHeadings, section_headings_id} from 'paper-bible-typst'
export type {SectionHeading, SectionRange, SectionHeadingsIndex} from 'paper-bible-typst'


// The headings for a language written as doc_language() writes it, or null when it has none or
// they can't be fetched (callers then keep to what they did before there were any)
export function fetch_section_headings(language:string|undefined)
        :Promise<SectionHeadings|null> {
    return bible_content.section_headings.fetch(language)
}


// The headings for a translation's language (see fetch_section_headings)
export function fetch_bible_section_headings(bible:string):Promise<SectionHeadings|null> {
    return fetch_section_headings(doc_language({bibles: [bible]}, content.translations))
}


// Forget everything fetched, for tests
export function reset_section_headings():void {
    bible_content.section_headings.reset()
}
