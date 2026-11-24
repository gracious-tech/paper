
// Listing predefined stories for picking (story_list.ts): the featured ones first, a search by
// heading or reference, and every story grouped per book. Parsing a typed reference is
// fetch-client's job, so it's a stand-in here keyed by the names it's asked to read

import {describe, it, expect, afterEach} from 'vitest'
import {PassageReference} from '@gracious.tech/fetch-client'

import {content, reset_content} from './stubs/content'
import {featured_stories, story_query, search_stories, stories_by_book}
    from '@/services/story_list'

import type {Story} from '@/services/stories'


// A story spanning the given range, unillustrated
function make_story(id:string, book:string, heading:string, start_chapter:number,
        start_verse:number, end_chapter:number, end_verse:number):Story {
    return {id, book, heading, start_chapter, start_verse, end_chapter, end_verse,
        collections: ['wildbible'], verses: []}
}

const storm = make_story('mrk_4:35-41', 'mrk', "Jesus Calms the Storm", 4, 35, 4, 41)
const sower = make_story('mrk_4:1-20', 'mrk', "The Parable of the Sower", 4, 1, 4, 20)
const paralytic = make_story('mrk_2:1-12', 'mrk', "Jesus Heals a Paralytic", 2, 1, 2, 12)
const creation = make_story('gen_1:1-31', 'gen', "The Creation", 1, 1, 1, 31)
const shepherds = make_story('luk_2:8-20', 'luk', "The Shepherds and the Angels", 2, 8, 2, 20)

// Headings as listed, as if the UI's language headed them differently
const as_listed = (story:Story):string => story === creation ? "La Création" : story.heading


// Parse only the given text, and only when read in the given translation's names
function stub_references(text:string, bible:string, ref:PassageReference):void {
    Object.assign(content.collection, {
        string_to_reference: (query:string, names:string) =>
            query === text && names === bible ? ref : null,
    })
}


afterEach(() => {
    reset_content()
    Reflect.deleteProperty(content.collection, 'string_to_reference')
})


describe('featured_stories', () => {

    it("lists featured stories in the order they happened, skipping any not in the collection",
            () => {
        expect(featured_stories([storm, creation, paralytic, shepherds]))
            .toEqual([shepherds, paralytic, storm])
    })
})


describe('story_query', () => {

    it("trims and lowercases what's typed, and treats a cleared field as no search", () => {
        expect(story_query("  Storm ")).toBe("storm")
        expect(story_query(null)).toBe("")
    })
})


describe('search_stories', () => {

    const all = [storm, sower, paralytic, creation]

    it("lists every story when not searching", () => {
        stub_references('', 'eng_bsb', new PassageReference('gen'))
        expect(search_stories(all, '', as_listed, ['eng_bsb'])).toBe(all)
    })

    it("matches headings as listed, not as stored", () => {
        stub_references('', 'eng_bsb', new PassageReference('gen'))
        expect(search_stories(all, 'création', as_listed, ['eng_bsb'])).toEqual([creation])
        expect(search_stories(all, 'the creation', as_listed, ['eng_bsb'])).toEqual([])
    })

    it("matches stories overlapping a reference typed in any of the given book names", () => {
        stub_references('marc 4', 'fra_lsg',
            new PassageReference({book: 'mrk', start_chapter: 4, end_chapter: 4}))
        expect(search_stories(all, 'marc 4', as_listed, ['eng_bsb', 'fra_lsg']))
            .toEqual([storm, sower])
    })
})


describe('stories_by_book', () => {

    it("groups per book in Bible order, each group in the order the stories happened", () => {
        expect(stories_by_book([storm, creation, sower, paralytic])).toEqual([
            {book: 'gen', stories: [creation]},
            {book: 'mrk', stories: [paralytic, sower, storm]},
        ])
    })
})
