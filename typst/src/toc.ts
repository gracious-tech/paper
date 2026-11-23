
import {PassageReference} from '@gracious.tech/fetch-client'

import {prose_to_text} from './prose.js'

import type {ContentItem, ContentToc, PictureStorySlide} from './types.js'


// Longest a custom page's opening words run as its line, when it has no label of its own
const CUSTOM_TEXT_MAX = 60


// A line the contents page could have, for one content item: whether it's listed and whether
// it's a group heading, each by default and in the end (after the contents page's own `include`
// and `group` overrides). Only a title page can be a group heading. Every line points at the
// first page of the item `id` names
export interface TocCandidate {
    id:string
    type:ContentItem['type']
    text:string
    default_group:boolean
    group:boolean
    default_listed:boolean
    listed:boolean
}


// A reference's display string in the document's primary translation (the caller's collection)
export type DescribeRef = (ref:PassageReference) => string


// A picture story's reference, spanning its first to last passage-mode slide (e.g. "Genesis
// 1-3"), or null with no passage-mode slides to take one from
export function story_reference(slides:PictureStorySlide[], describe:DescribeRef):string|null {
    const passages = slides.filter(slide => slide.mode === 'passage' && slide.book)
    if (!passages.length) {
        return null
    }
    return describe(PassageReference.from_refs(
        new PassageReference(passages[0]!), new PassageReference(passages.at(-1)!)))
}


// Every line the contents page could list, in content order. Passages and stories are listed
// under their title, else their reference (or always their reference, as `label` says), and
// listed by default as `passages` says. Titled title pages are listed, and are group headings
// when a listed line follows before the next listed title page, else ordinary lines, since a
// heading over nothing would read as a stray bold line.
// Custom pages are only listed when included, under their label else their opening words.
// `include` overrides whether any line is listed, `group` whether a title page is a heading
export function toc_candidates(content:ContentItem[], toc:ContentToc, describe:DescribeRef)
        :TocCandidate[] {
    const candidates:TocCandidate[] = []
    // A passage or story's title, unless lines are labelled by reference
    const own_title = (title:string|null) => toc.label === 'title' ? title?.trim() : undefined

    // Add a line, applying the contents page's override (title pages' roles are settled below)
    const add = (item:ContentItem, text:string, default_listed:boolean) => {
        candidates.push({id: item.id, type: item.type, text, default_group: false, group: false,
            default_listed, listed: toc.include[item.id] ?? default_listed})
    }

    for (const item of content) {
        if (item.type === 'passage') {
            const text = own_title(item.title) || describe(new PassageReference(item))
            add(item, text, toc.passages)
        } else if (item.type === 'picture_story') {
            // A story with no passage slides has no reference, so falls back to its title
            const text = own_title(item.title) || story_reference(item.slides, describe)
                || item.title?.trim()
            if (text) {
                add(item, text, toc.passages)
            }
        } else if (item.type === 'title') {
            if (item.title.trim()) {
                add(item, item.title.trim(), true)
            }
        } else if (item.type === 'custom') {
            const text = custom_text(item.name, prose_to_text(item.doc))
            if (text) {
                add(item, text, false)
            }
        }
    }

    // Walking backwards, a title page heads a group when any listed line came after it before
    // the next listed title page
    let heads_listed = false
    for (let index = candidates.length - 1; index >= 0; index--) {
        const line = candidates[index]!
        if (line.type !== 'title') {
            heads_listed ||= line.listed
            continue
        }
        line.default_group = heads_listed
        line.group = toc.group[line.id] ?? heads_listed
        if (line.listed) {
            heads_listed = false
        }
    }
    return candidates
}


// A custom page's line: its label, else its opening words cut at a word boundary
function custom_text(name:string, text:string):string {
    if (name.trim()) {
        return name.trim()
    }
    if (text.length <= CUSTOM_TEXT_MAX) {
        return text
    }
    const cut = text.slice(0, CUSTOM_TEXT_MAX)
    const space = cut.lastIndexOf(' ')
    return `${space > 0 ? cut.slice(0, space) : cut}…`
}
