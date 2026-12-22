// Predefined picture stories (stories.ts): how one is ranked, ordered, labelled and turned into
// the slides a user then edits. The story list and sections are fetched from outside services,
// so the fetches are stand-ins here and what's under test is what's done with the data

import {describe, it, expect, afterEach, beforeEach, vi} from 'vitest'

import {content, reset_content, set_books, set_translations} from './stubs/content'
import {collection_cover_image, cover_image_large, fetch_stories, fetch_image_credits, fetch_section_images,
    fetch_collection_image, get_story_significance, image_endpoint, license_display_name,
    story_canonical_cmp, story_cover_image, story_reference_label, story_subtitle,
    story_to_slides, illustration_styles, illustrated_book_content, illustrated_cover_image,
    design_collections, suggest_section_image, story_thumb, story_heading_range,
    match_story_heading, own_sections, story_heading, story_in, story_list_headings,
    shown_choices} from '@/services/stories'
import {reset_section_headings} from '@/services/section_headings'

import type {SectionData} from '@gracious.tech/fetch-client'
import type {CollectionSection, Story, StoryVerse} from '@/services/stories'
import type {Blueprint, ContentPassage, ImageCredit} from '@/services/types'


// The parts of a design its pictures are read from
type DesignPictures = Pick<Blueprint, 'content'|'cover'>


// A story spanning the given range, illustrated as each verse says
function make_story(overrides:Partial<Story> = {}):Story {
    return {
        id: 'story',
        book: 'luk',
        heading: 'The shepherds',
        start_chapter: 2,
        start_verse: 8,
        end_chapter: 2,
        end_verse: 20,
        collections: ['wildbible'],
        verses: [],
        ...overrides,
    }
}


// A verse with wildbible images (or none)
function verse(chapter:number, verse_num:number, images:string[] = []):StoryVerse {
    return {chapter, verse: verse_num, images: images.length ? {wildbible: images} : {}}
}


// A stand-in for fetch-client's sections, returning the given overlaps for any reference
function sections_with(overlapping:{importance:number, popularity:number}[]):SectionData {
    return {get_for_ref: () => overlapping} as unknown as SectionData
}


afterEach(() => {
    reset_content()
    vi.unstubAllGlobals()
})


describe('get_story_significance', () => {

    it('defaults to 3/3 when no section overlaps the story', () => {
        expect(get_story_significance(make_story(), sections_with([])))
            .toEqual({importance: 3, popularity: 3})
    })

    it('takes the highest of each across every overlapping section, independently', () => {
        // A story spanning several finer sections ranks by the most significant part of it
        const sections = sections_with([
            {importance: 2, popularity: 5},
            {importance: 4, popularity: 1},
        ])
        expect(get_story_significance(make_story(), sections))
            .toEqual({importance: 4, popularity: 5})
    })

    it('asks about the story\'s whole passage', () => {
        // The reference handed to the sections is the story's own range
        const get_for_ref = vi.fn(() => [])
        get_story_significance(make_story({book: 'gen', start_chapter: 1, start_verse: 1,
            end_chapter: 2, end_verse: 3}), {get_for_ref} as unknown as SectionData)
        expect(get_for_ref).toHaveBeenCalledWith(expect.objectContaining({book: 'gen',
            start_chapter: 1, start_verse: 1, end_chapter: 2, end_verse: 3}))
    })

})


describe('story_canonical_cmp', () => {

    it('orders by book in canonical order, then chapter, then verse', () => {
        const stories = [
            make_story({id: 'jhn', book: 'jhn', start_chapter: 1, start_verse: 1}),
            make_story({id: 'luk2:20', book: 'luk', start_chapter: 2, start_verse: 20}),
            make_story({id: 'gen', book: 'gen', start_chapter: 50, start_verse: 1}),
            make_story({id: 'luk2:8', book: 'luk', start_chapter: 2, start_verse: 8}),
            make_story({id: 'luk1', book: 'luk', start_chapter: 1, start_verse: 30}),
        ]
        expect(stories.sort(story_canonical_cmp).map(story => story.id))
            .toEqual(['gen', 'luk1', 'luk2:8', 'luk2:20', 'jhn'])
    })

})


// A section of Mark from "c:v" to "c:v", as a translation's extras list it
function mark_section(start:string, end:string, heading:string|null)
        :Parameters<typeof match_story_heading>[1][number] {
    const [start_chapter, start_verse] = start.split(':').map(Number) as [number, number]
    const [end_chapter, end_verse] = end.split(':').map(Number) as [number, number]
    return {start_chapter, start_verse, end_chapter, end_verse, heading}
}


// A story of Mark from "c:v" to "c:v"
function mark_story(start:string, end:string):Story {
    const {start_chapter, start_verse, end_chapter, end_verse} = mark_section(start, end, null)
    return make_story({book: 'mrk', heading: 'BSB heading', start_chapter, start_verse,
        end_chapter, end_verse})
}


// A stand-in for a translation's extras, with the given sections for any book it has
function extra_with(sections:ReturnType<typeof mark_section>[],
        chapter_headings:Record<number, string> = {}):Parameters<typeof own_sections>[0] {
    return {
        get_sections: (book:string) => {
            if (book !== 'mrk'){
                throw new Error(`Book doesn't exist: ${book}`)
            }
            return sections
        },
        get_chapter_heading: (_book:string, chapter:number) => chapter_headings[chapter],
    } as unknown as Parameters<typeof own_sections>[0]
}


describe('story_heading_range', () => {

    it('is the part of the story its id\'s section covers', () => {
        const range = (id:string, start:string, end:string) =>
            story_heading_range({...mark_story(start, end), id})
        // Just the verses of a passage, without the heading a section has
        const span = (start:string, end:string) => {
            const {start_chapter, start_verse, end_chapter, end_verse} = mark_section(start, end, null)
            return {start_chapter, start_verse, end_chapter, end_verse}
        }
        expect(range('mrk_4:13-20', '4:10', '4:20')).toEqual(span('4:13', '4:20'))
        expect(range('mrk_14:1-2', '14:1', '14:11')).toEqual(span('14:1', '14:2'))
        expect(range('luk_2:1-3:2', '2:1', '3:5')).toEqual(span('2:1', '3:2'))
        // A story narrowed from its section is headed by its own range
        expect(range('mrk_4:35-41', '4:37', '4:41')).toEqual(span('4:37', '4:41'))
        expect(range('story', '4:37', '4:41')).toMatchObject(span('4:37', '4:41'))
    })
})


describe('match_story_heading', () => {

    it('takes the section matching the story', () => {
        expect(match_story_heading(mark_story('4:35', '4:41'), [mark_section('4:1', '4:34', 'Parables'),
            mark_section('4:35', '4:41', 'The storm'), mark_section('5:1', '5:20', 'Legion')]))
            .toBe('The storm')
    })

    it('takes a section starting a few verses before the story', () => {
        expect(match_story_heading(mark_story('4:35', '4:41'), [mark_section('4:33', '4:41', 'Storm')]))
            .toBe('Storm')
    })

    it('breaks a tie between two halves by the section starting first', () => {
        expect(match_story_heading(mark_story('4:31', '4:40'),
            [mark_section('4:27', '4:35', 'First'), mark_section('4:36', '4:41', 'Second')])).toBe('First')
    })

    it('falls back on a broader section holding the whole story', () => {
        expect(match_story_heading(mark_story('4:10', '4:12'),
            [mark_section('4:1', '4:20', 'The sower and its meaning')]))
            .toBe('The sower and its meaning')
    })

    it('rejects a section mostly about another subject that only part of the story is in', () => {
        expect(match_story_heading(mark_story('8:11', '8:13'),
            [mark_section('8:1', '8:12', 'Four thousand fed'), mark_section('8:13', '8:21', 'Leaven')]))
            .toBeNull()
    })

    it('ignores sections without a heading', () => {
        expect(match_story_heading(mark_story('4:35', '4:41'),
            [mark_section('4:35', '4:41', null), mark_section('4:35', '4:41', '  ')])).toBeNull()
    })

})


describe('own_sections', () => {

    it('keeps a book\'s sections, chapter-opening ones headed by their chapter included', () => {
        const sections = [mark_section('4:1', '4:34', 'Parables'), mark_section('4:35', '4:41', 'Storm')]
        expect(own_sections(extra_with(sections, {4: 'Parables'}), 'mrk')).toEqual(sections)
    })

    it('drops them when every heading is only its chapter\'s', () => {
        const sections = [mark_section('1:1', '16:20', 'The beginning of the gospel…')]
        expect(own_sections(extra_with(sections, {1: 'The beginning of the gospel…'}), 'mrk'))
            .toEqual([])
    })

})


describe('story_heading / story_in', () => {

    // fetch.bible's shared headings: Mark 4:35-41 in Vietnamese and English only
    function serve_headings(languages = ['vie', 'eng']):void {
        const storm = {vie: 'Chúa Giê-xu Dẹp Yên Bão Tố', eng: 'Shared storm'}
        vi.stubGlobal('fetch', vi.fn(async (url:string) => {
            const name = url.split('/sections/headings/')[1]?.replace('.json', '') ?? ''
            if (name === 'index'){
                return new Response(JSON.stringify(Object.fromEntries(
                    languages.map(language => [language, {language}]))))
            }
            const heading = storm[name as keyof typeof storm]
            return heading ? new Response(JSON.stringify({language: name, sections: {mrk: [
                {start_chapter: 4, start_verse: 35, end_chapter: 4, end_verse: 41, heading}]}}))
                : new Response('', {status: 404})
        }))
    }

    beforeEach(() => {
        serve_headings()
    })

    afterEach(() => {
        reset_section_headings()
    })

    it('is the stored heading without a translation', async () => {
        expect(await story_heading(mark_story('4:35', '4:41'), undefined)).toBe('BSB heading')
    })

    it('is fetch.bible\'s shared heading in the translation\'s language, over its own', async () => {
        set_translations(['vie_bib'])
        const fetch_extras = vi.fn(
            () => Promise.resolve(extra_with([mark_section('4:35', '4:41', 'Bão')])))
        content.collection.fetch_translation_extras = fetch_extras
        expect(await story_heading(mark_story('4:35', '4:41'), 'vie_bib'))
            .toBe('Chúa Giê-xu Dẹp Yên Bão Tố')
        // A story narrowed from its section is headed as the section
        expect(await story_heading(mark_story('4:37', '4:41'), 'vie_bib'))
            .toBe('Chúa Giê-xu Dẹp Yên Bão Tố')
        // As is one taking in a shorter section before its own, which its id names
        expect(await story_heading({...mark_story('4:30', '4:41'), id: 'mrk_4:35-41'}, 'vie_bib'))
            .toBe('Chúa Giê-xu Dẹp Yên Bão Tố')
        expect(fetch_extras).not.toHaveBeenCalled()
    })

    // The pickers' list, in the UI's language rather than any book's
    it('lists stories in the UI\'s language where it has shared headings, else as stored',
            async () => {
        const stories = [{...mark_story('4:35', '4:41'), id: 'storm'},
            {...make_story(), id: 'shepherds'}]
        const preferred = vi.fn(([locale]:string[]) =>
            ({id: `${locale}_x`, language: locale === 'vi' ? 'vie' : 'eng'}))
        content.collection.get_preferred_resource =
            preferred as unknown as typeof content.collection.get_preferred_resource
        // Luke has no shared Vietnamese heading here, so keeps its stored one
        expect(await story_list_headings(stories, 'vi'))
            .toEqual({storm: 'Chúa Giê-xu Dẹp Yên Bão Tố', shepherds: 'The shepherds'})
        expect(await story_list_headings(stories, 'en'))
            .toEqual({storm: 'BSB heading', shepherds: 'The shepherds'})
    })

    it('is the shared English heading in English', async () => {
        set_translations(['eng_ev'])
        expect(await story_heading(mark_story('4:35', '4:41'), 'eng_ev')).toBe('Shared storm')
    })

    it('is the translation\'s own heading for the story', async () => {
        content.collection.fetch_translation_extras =
            () => Promise.resolve(extra_with([mark_section('4:35', '4:41', 'La tempête apaisée')]))
        const story = mark_story('4:35', '4:41')
        expect(await story_in(story, 'fra_own')).toEqual({...story, heading: 'La tempête apaisée'})
    })

    // Without fetch.bible's, English keeps the BSB's, never a translation's own
    it('is the stored heading in English without shared headings', async () => {
        set_translations(['eng_ev'])
        serve_headings([])
        const fetch_extras = vi.fn(
            () => Promise.resolve(extra_with([mark_section('4:35', '4:41', 'Storm')])))
        content.collection.fetch_translation_extras = fetch_extras
        expect(await story_heading(mark_story('4:35', '4:41'), 'eng_ev')).toBe('BSB heading')
        expect(fetch_extras).not.toHaveBeenCalled()
    })

    // Rather than a heading in another language from the rest of its book
    it('is its reference in the translation\'s words when no section matches or the book is missing',
            async () => {
        content.collection.fetch_translation_extras =
            () => Promise.resolve(extra_with([mark_section('5:1', '5:20', 'Legion')]))
        set_books('fra_none', {mrk: {available: true, name: 'Marc'}, luk: {available: false,
            name: 'Luc'}})
        expect(await story_heading(mark_story('4:35', '4:41'), 'fra_none')).toBe('Marc 4:35-41')
        expect(await story_heading(make_story(), 'fra_none')).toBe('Luc 2:8-20')
    })

    it('is its reference when the extras fail, and tries them again next time', async () => {
        const fetch_extras = vi.fn().mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue(extra_with([mark_section('4:35', '4:41', 'Storm')]))
        content.collection.fetch_translation_extras = fetch_extras
        set_books('fra_retry', {mrk: {available: true, name: 'Marc'}})
        expect(await story_heading(mark_story('4:35', '4:41'), 'fra_retry')).toBe('Marc 4:35-41')
        expect(await story_heading(mark_story('4:35', '4:41'), 'fra_retry')).toBe('Storm')
        expect(await story_heading(mark_story('4:35', '4:41'), 'fra_retry')).toBe('Storm')
        expect(fetch_extras).toHaveBeenCalledTimes(2)
    })

})


describe('story_reference_label', () => {

    // The book names the default Bible gives, as the real collection would
    function set_book_names(names:Record<string, string>):void {
        const collection = content.collection as unknown as Record<string, unknown>
        collection['get_books'] = () => Object.fromEntries(
            Object.entries(names).map(([id, name]) => [id, {id, name}]))
    }

    it('labels a story within one chapter with a verse range', () => {
        set_book_names({luk: 'Luke'})
        expect(story_reference_label(make_story())).toBe('Luke 2:8-20')
    })

    it('labels a story crossing chapters with both chapters', () => {
        set_book_names({gen: 'Genesis'})
        expect(story_reference_label(make_story({book: 'gen', start_chapter: 37, start_verse: 1,
            end_chapter: 39, end_verse: 6}))).toBe('Genesis 37:1-39:6')
    })

    it('falls back to the book id when the Bible has no name for it', () => {
        set_book_names({})
        expect(story_reference_label(make_story())).toBe('luk 2:8-20')
    })

})


describe('story_subtitle', () => {

    it('is the story\'s reference, or nothing when that\'s its heading already', () => {
        set_books('fra_x', {luk: {available: true, name: 'Luc'}})
        expect(story_subtitle(make_story(), 'fra_x')).toBe('Luc 2:8-20')
        expect(story_subtitle(make_story({heading: 'Luc 2:8-20'}), 'fra_x')).toBe('')
    })

})


// Every image shown as itself (see fetch_shown_images)
const ALL_SHOWN = (_collection:string, image_id:string) => image_id


describe('story_to_slides', () => {

    it('makes one unillustrated slide of the whole story when no verse has an image', () => {
        const slides = story_to_slides(make_story({verses: [verse(2, 8), verse(2, 9)]}),
            'wildbible', {}, ALL_SHOWN)
        expect(slides).toHaveLength(1)
        expect(slides[0]).toMatchObject({image: null, mode: 'passage', book: 'luk',
            start_chapter: 2, start_verse: 8, end_chapter: 2, end_verse: 20})
    })

    it('starts a slide at each illustrated verse, folding earlier verses into it', () => {
        // Verses 8-9 lead into 10's image; 11-13 into 14's; the trailing run joins the last
        const slides = story_to_slides(make_story({verses: [
            verse(2, 8), verse(2, 9), verse(2, 10, ['a']), verse(2, 11),
            verse(2, 14, ['b']), verse(2, 15),
        ]}), 'wildbible', {}, ALL_SHOWN)
        expect(slides.map(slide => [slide.start_chapter, slide.start_verse, slide.end_chapter,
            slide.end_verse])).toEqual([[2, 8, 2, 10], [2, 11, 2, 20]])
    })

    it('carries ranges across chapters', () => {
        const slides = story_to_slides(make_story({start_chapter: 1, start_verse: 30,
            end_chapter: 2, end_verse: 5, verses: [verse(1, 33, ['a']), verse(2, 2, ['b'])]}),
            'wildbible', {}, ALL_SHOWN)
        expect(slides.map(slide => [slide.start_chapter, slide.start_verse, slide.end_chapter,
            slide.end_verse])).toEqual([[1, 30, 1, 33], [1, 34, 2, 5]])
    })

    it('uses each verse\'s first wildbible image, as fetchable jpgs', () => {
        // Jpg since Typst can't decode avif: the full-size copy for the book, decent to preview
        const slides = story_to_slides(make_story({verses: [
            {chapter: 2, verse: 10, images: {other: ['x'], wildbible: ['first', 'second']}},
        ]}), 'wildbible', {}, ALL_SHOWN)
        expect(slides[0]!.image).toEqual({source: 'url',
            url: `${image_endpoint}wildbible/first/full.jpg`,
            preview_url: `${image_endpoint}wildbible/first/decent.jpg`, path: null, hash: null,
            original: null})
    })

    it('credits every image with the collection\'s credit when one is known', () => {
        const credit:ImageCredit = {collection: 'wildbible', attribution: 'Wild Bible',
            license: 'custom-nc', license_name: 'Max7 non-commercial license'}
        const slides = story_to_slides(make_story({verses: [verse(2, 9, ['a']),
            verse(2, 12, ['b'])]}), 'wildbible', {wildbible: credit}, ALL_SHOWN)
        expect(slides.map(slide => slide.image?.credit)).toEqual([credit, credit])
    })

    it('only uses images from the given collection', () => {
        const story = make_story({verses: [{chapter: 2, verse: 10, images: {other: ['x']}}]})
        const slides = story_to_slides(story, 'wildbible', {}, ALL_SHOWN)
        expect(slides).toHaveLength(1)
        expect(slides[0]!.image).toBe(null)
        expect(story_to_slides(story, 'other', {}, ALL_SHOWN)[0]!.image?.url)
            .toBe(`${image_endpoint}other/x/full.jpg`)
    })

    it('gives a verse\'s sentence-variant image a second slide on that verse', () => {
        // 10b continues after 10's first sentence; 14b$ is only 14's last sentence
        const slides = story_to_slides(make_story({verses: [
            verse(2, 9), verse(2, 10, ['luk_2:10', 'luk_2:10b']), verse(2, 11),
            verse(2, 14, ['luk_2:14', 'luk_2:14b$']), verse(2, 15),
        ]}), 'wildbible', {}, ALL_SHOWN)
        expect(slides.map(slide => [slide.start_verse, slide.end_verse, slide.verse_split,
            slide.image?.url?.slice(image_endpoint.length).split('/')[1]])).toEqual([
            [8, 10, 'after_first', 'luk_2:10'],
            [10, 10, 'after_first', 'luk_2:10b'],
            [11, 14, 'after_first', 'luk_2:14'],
            // The story's trailing verses join the last slide, the variant's
            [14, 20, 'before_last', 'luk_2:14b$'],
        ])
    })

    it('has a story starting mid-verse drop its first verse\'s first sentence', () => {
        // The Good Samaritan as published from 10:30, which splits between its two images
        const slides = story_to_slides(make_story({id: 'luk_10:25-37', start_chapter: 10,
            start_verse: 30, end_chapter: 10, end_verse: 37, starts_mid_verse: true, verses: [
                verse(10, 30, ['luk_10:30', 'luk_10:30b']), verse(10, 31, ['luk_10:31']),
            ]}), 'wildbible', {}, ALL_SHOWN)
        expect(slides.map(slide => [slide.start_verse, slide.end_verse,
            slide.drop_first_sentence])).toEqual([
            [30, 30, true],
            [30, 30, undefined],
            [31, 37, undefined],
        ])
    })

    it('ignores a second image that isn\'t the same verse\'s variant', () => {
        const slides = story_to_slides(make_story({verses: [
            verse(2, 10, ['luk_2:10', 'luk_2:10-12']), verse(2, 13, ['luk_2:13', 'luk_2:130b']),
        ]}), 'wildbible', {}, ALL_SHOWN)
        expect(slides.map(slide => [slide.start_verse, slide.end_verse])).toEqual([[8, 10], [11, 20]])
    })

    it('keeps a hidden image\'s slide as text only, and doesn\'t split for a hidden variant', () => {
        const shown = (_collection:string, id:string) =>
            id === 'luk_2:10' || id === 'luk_2:14b$' ? null : id
        const slides = story_to_slides(make_story({verses: [
            verse(2, 10, ['luk_2:10', 'luk_2:10b']), verse(2, 14, ['luk_2:14', 'luk_2:14b$']),
        ]}), 'wildbible', {}, shown)
        expect(slides.map(slide => [slide.start_verse, slide.end_verse, slide.verse_split,
            slide.image?.url?.slice(image_endpoint.length).split('/')[1] ?? null])).toEqual([
            [8, 10, 'after_first', null],
            [10, 10, 'after_first', 'luk_2:10b'],
            [11, 20, 'after_first', 'luk_2:14'],
        ])
    })

    it('shows a version without God in place of its image, splitting by the story\'s ids', () => {
        const shown = (_collection:string, id:string) =>
            id === 'luk_2:14' || id === 'luk_2:14b$' ? `${id}~2c` : id
        const slides = story_to_slides(make_story({verses: [
            verse(2, 14, ['luk_2:14', 'luk_2:14b$']),
        ]}), 'wildbible', {}, shown)
        expect(slides.map(slide => [slide.start_verse, slide.end_verse, slide.verse_split,
            slide.image?.url?.slice(image_endpoint.length).split('/')[1] ?? null])).toEqual([
            [8, 14, 'after_first', 'luk_2:14~2c'],
            [14, 20, 'before_last', 'luk_2:14b$~2c'],
        ])
    })

    it('gives every slide its own id and an empty, editable body', () => {
        const slides = story_to_slides(make_story({verses: [verse(2, 9, ['a']),
            verse(2, 12, ['b'])]}), 'wildbible', {}, ALL_SHOWN)
        expect(new Set(slides.map(slide => slide.id)).size).toBe(2)
        for (const slide of slides){
            expect(slide.doc).toEqual({type: 'doc', content: [{type: 'paragraph'}]})
        }
    })

})


describe('fetch_stories', () => {

    it('fetches the story list once and reuses it', async () => {
        const stories = [make_story()]
        const fetch = vi.fn(async () => new Response(JSON.stringify({stories})))
        vi.stubGlobal('fetch', fetch)
        expect(await fetch_stories()).toEqual(stories)
        expect(await fetch_stories()).toEqual(stories)
        expect(fetch).toHaveBeenCalledTimes(1)
        expect(fetch).toHaveBeenCalledWith(`${image_endpoint}stories.json`)
    })

})


// A manifest.json with the given collections (only the fields credits read)
function manifest_response(orgs:Record<string, object>):Response {
    return new Response(JSON.stringify({orgs, images: {}}))
}


describe('license_display_name', () => {

    it('prefers the collection\'s own licence name, else spells the CC id', () => {
        expect(license_display_name({license: 'custom-nc', attribution: 'x',
            license_name: 'Max7 non-commercial license'})).toBe('Max7 non-commercial license')
        expect(license_display_name({license: 'cc-by-nc-sa', attribution: 'x'}))
            .toBe('CC BY-NC-SA')
        expect(license_display_name({license: 'cc0', attribution: 'x'})).toBe('CC0')
    })

})


describe('fetch_image_credits / fetch_collection_image', () => {

    it('builds each collection\'s credit from the manifest, and credits its images', async () => {
        const fetch = vi.fn(async () => manifest_response({
            sweetpub: {license: 'cc-by-sa', attribution: 'Sweet Publishing', title: 'x'},
            wildbible: {license: 'custom-nc', license_name: 'Max7', attribution: 'Wild Bible',
                title: 'x', has_4k: true},
        }))
        vi.stubGlobal('fetch', fetch)
        const credit = {collection: 'sweetpub', attribution: 'Sweet Publishing',
            license: 'cc-by-sa', license_name: 'CC BY-SA'}
        const wild_credit = {collection: 'wildbible', attribution: 'Wild Bible',
            license: 'custom-nc', license_name: 'Max7'}
        const credits = await fetch_image_credits()
        expect(credits).toEqual({sweetpub: credit, wildbible: {...wild_credit, has_4k: true}})
        // The image comes as its full and preview copies, credited
        expect(await fetch_collection_image({collection: 'sweetpub', image_id: 'gen_1:1'}))
            .toEqual({source: 'url', url: `${image_endpoint}sweetpub/gen_1:1/full.jpg`,
                preview_url: `${image_endpoint}sweetpub/gen_1:1/decent.jpg`, path: null,
                hash: null, original: null, credit})
        // With 4K copies, a cover uses one, and any other image has one for filling a page. Whether
        // there are any isn't part of the credit stored with an image
        const base = `${image_endpoint}wildbible/mrk_4:39`
        expect(collection_cover_image('wildbible', 'mrk_4:39', credits)).toEqual({kind: 'url',
            url: `${base}/4k.jpg`, preview_url: `${base}/decent.jpg`, credit: wild_credit})
        expect(await fetch_collection_image({collection: 'wildbible', image_id: 'mrk_4:39'}))
            .toEqual({source: 'url', url: `${base}/full.jpg`, large_url: `${base}/4k.jpg`,
                preview_url: `${base}/decent.jpg`, path: null, hash: null, original: null,
                credit: wild_credit})
        // A collection the manifest doesn't know has no credit
        expect(await fetch_collection_image({collection: 'other', image_id: 'x'})).toEqual({
            source: 'url', url: `${image_endpoint}other/x/full.jpg`,
            preview_url: `${image_endpoint}other/x/decent.jpg`, path: null, hash: null,
            original: null})
        expect(fetch).toHaveBeenCalledTimes(1)
        expect(fetch).toHaveBeenCalledWith(`${image_endpoint}manifest.json`)
    })

})


describe('fetch_section_images / story_cover_image', () => {

    it('maps each section to the collection\'s chosen image, skipping sections without one',
            async () => {
        const fetch = vi.fn(async () => new Response(JSON.stringify({sections: [
            {id: 'mrk_1:1-8', chosen: {wildbible: {image_id: 'mrk_1:4'},
                sweetpub: {image_id: 'mrk_1:2'}}},
            {id: 'gen_1:1-31', chosen: {sweetpub: {image_id: 'gen_1:1'}}},
        ]})))
        vi.stubGlobal('fetch', fetch)
        expect(await fetch_section_images('wildbible')).toEqual({'mrk_1:1-8': 'mrk_1:4'})
        expect(await fetch_section_images('sweetpub'))
            .toEqual({'mrk_1:1-8': 'mrk_1:2', 'gen_1:1-31': 'gen_1:1'})
        expect(fetch).toHaveBeenCalledWith(`${image_endpoint}sections.json`)
    })

    it('makes a credited url background of a story\'s section image', () => {
        const credit:ImageCredit = {collection: 'wildbible', attribution: 'Wild Bible',
            license: 'custom-nc', license_name: 'Max7 non-commercial license'}
        expect(story_cover_image('mrk_1:1-8', 'wildbible', {'mrk_1:1-8': 'mrk_1:4'},
            {wildbible: credit}))
            .toEqual({kind: 'url', url: `${image_endpoint}wildbible/mrk_1:4/full.jpg`,
                preview_url: `${image_endpoint}wildbible/mrk_1:4/decent.jpg`, credit})
        expect(story_cover_image('mrk_9:1', 'wildbible', {'mrk_1:1-8': 'mrk_1:4'}, {}))
            .toBe(null)
    })

    it('says where a cover background\'s largest copy is, only for the collection\'s own', () => {
        const base = `${image_endpoint}wildbible/mrk_1:4`
        const preview_url = `${base}/decent.jpg`
        expect(cover_image_large({kind: 'url', url: `${base}/4k.jpg`, preview_url}))
            .toEqual({url: `${base}/4k.jpg`, longest_side: 3840})
        expect(cover_image_large({kind: 'url', url: `${base}/full.jpg`, preview_url}))
            .toEqual({url: `${base}/full.jpg`})
        // The File sent is already the largest, or it's from elsewhere, or has no url at all
        expect(cover_image_large({kind: 'url', url: `${base}/full.jpg`})).toBe(null)
        expect(cover_image_large({kind: 'url', url: 'https://elsewhere.test/4k.jpg', preview_url}))
            .toBe(null)
        expect(cover_image_large({kind: 'builtin', id: 'beach.jpg'})).toBe(null)
    })

    it('shows a story by its section image, else its first illustrated verse', () => {
        const story = make_story({id: 'luk_2:8-20',
            verses: [verse(2, 8), verse(2, 9, ['luk_2:9', 'luk_2:9b']),
                verse(2, 16, ['luk_2:16'])]})
        expect(story_thumb(story, 'wildbible', {'luk_2:8-20': 'luk_2:13'}, ALL_SHOWN))
            .toBe(`${image_endpoint}wildbible/luk_2:13/thumb.avif`)
        expect(story_thumb(story, 'wildbible', {}, ALL_SHOWN))
            .toBe(`${image_endpoint}wildbible/luk_2:9/thumb.avif`)
        // Only the given collection's pictures count
        expect(story_thumb(story, 'sweetpub', {}, ALL_SHOWN)).toBe(null)
        expect(story_thumb(make_story({verses: [verse(2, 8)]}), 'wildbible', {}, ALL_SHOWN)).toBe(null)
        // A verse image with none to show is passed over, and one with a stand-in shows it
        expect(story_thumb(story, 'wildbible', {}, (_collection, id) => id === 'luk_2:9' ? null : id))
            .toBe(`${image_endpoint}wildbible/luk_2:9b/thumb.avif`)
        expect(story_thumb(story, 'wildbible', {}, (_collection, id) => `${id}~2c`))
            .toBe(`${image_endpoint}wildbible/luk_2:9~2c/thumb.avif`)
    })

})


// A section of sections.json, illustrated by the given collections' images
function section(book:string, start:[number, number], end:[number, number],
        chosen:Record<string, string> = {}):CollectionSection {
    return {id: `${book}_${start.join(':')}`, book, heading: `Heading ${start.join(':')}`,
        start_chapter: start[0], start_verse: start[1],
        end_chapter: end[0], end_verse: end[1], chosen: Object.fromEntries(
            Object.entries(chosen).map(([collection, image_id]) => [collection, {image_id}]))}
}


// A few sections: Mark illustrated by both collections bar one gap, Exodus only by sweetpub,
// listed out of canonical order
const SECTIONS = [
    section('mrk', [1, 9], [1, 13], {wildbible: 'mrk_1:10', sweetpub: 'mrk_1:9'}),
    section('mrk', [1, 1], [1, 8], {wildbible: 'mrk_1:4'}),
    section('mrk', [1, 14], [1, 20]),
    section('exo', [1, 1], [1, 7], {sweetpub: 'exo_1:1'}),
]


describe('shown_choices', () => {

    it('drops choices with none to show, keeping sections that change nothing as they were', () => {
        const shown = (collection:string, id:string) =>
            collection === 'wildbible' && id === 'mrk_1:10' ? null : id
        const result = shown_choices(SECTIONS, shown)
        expect(result[0]!.chosen).toEqual({sweetpub: {image_id: 'mrk_1:9'}})
        expect(SECTIONS[0]!.chosen['wildbible']).toEqual({image_id: 'mrk_1:10'})
        expect(result.slice(1).every((section, i) => section === SECTIONS[i + 1])).toBe(true)
    })

    it('swaps in a version without God', () => {
        const shown = (_collection:string, id:string) => id === 'mrk_1:4' ? 'mrk_1:4~2c' : id
        const result = shown_choices(SECTIONS, shown)
        expect(result[1]!.chosen).toEqual({wildbible: {image_id: 'mrk_1:4~2c'}})
        expect(result[0]).toBe(SECTIONS[0])
    })

})


describe('illustration_styles', () => {

    it('offers each collection that illustrates anything, with its books and a sample', () => {
        const styles = illustration_styles(SECTIONS, {
            wildbible: {title: 'Wild Bible'}, sweetpub: {title: 'Read n Grow'},
            unused: {title: 'Nothing yet'}})
        // The manifest's order, books in canonical order, sampled from the first in that order
        expect(styles).toEqual([
            {id: 'wildbible', title: 'Wild Bible', books: ['mrk'], sample: {
                thumb: `${image_endpoint}wildbible/mrk_1:4/thumb.avif`,
                fallback: `${image_endpoint}wildbible/mrk_1:4/decent.jpg`}},
            {id: 'sweetpub', title: 'Read n Grow', books: ['exo', 'mrk'], sample: {
                thumb: `${image_endpoint}sweetpub/exo_1:1/thumb.avif`,
                fallback: `${image_endpoint}sweetpub/exo_1:1/decent.jpg`}},
        ])
    })

    it('samples the image a collection names to represent it, where it names one', () => {
        const [style] = illustration_styles(SECTIONS, {
            wildbible: {title: 'Wild Bible', image: 'mrk_11:10'}})
        expect(style?.sample).toEqual({
            thumb: `${image_endpoint}wildbible/mrk_11:10/thumb.avif`,
            fallback: `${image_endpoint}wildbible/mrk_11:10/decent.jpg`})
    })

})


describe('illustrated_book_content', () => {

    const credit:ImageCredit = {collection: 'wildbible', attribution: 'Wild Bible',
        license: 'custom-nc', license_name: 'Max7 non-commercial license'}

    it('makes every pictured section of the book a passage, in order, with its picture', () => {
        // Mark's sections run on into chapter 2 mid-section, then start chapter 3
        const sections = [...SECTIONS, section('mrk', [3, 1], [3, 6], {wildbible: 'mrk_3:1'}),
            section('mrk', [1, 21], [2, 12])]
        const items = illustrated_book_content('mrk', 'Mark', 'wildbible',
            sections, {wildbible: credit})
        // The book opens on its own title page. The unpictured 1:14-20 and 1:21-2:12 both extend
        // the 1:9 passage before them, across the chapter
        expect(items.map(item => item.type === 'title' ? item.title
            : `${item.start_chapter}:${item.start_verse}-${item.end_chapter}:${item.end_verse}`))
            .toEqual(['Mark', '1:1-1:8', '1:9-2:12', '3:1-3:6'])
        expect(items[0]).toEqual({type: 'title', id: expect.any(String), title: 'Mark',
            title_subtitle: '', title_icon: null})
        const passages = items.filter((item):item is ContentPassage => item.type === 'passage')
        expect(passages.every(item => item.title === '')).toBe(true)
        expect(passages[0]!.image).toEqual({source: 'url',
            url: `${image_endpoint}wildbible/mrk_1:4/full.jpg`,
            preview_url: `${image_endpoint}wildbible/mrk_1:4/decent.jpg`, path: null, hash: null,
            original: null, credit})
        expect(passages[1]!.image?.url).toBe(`${image_endpoint}wildbible/mrk_1:10/full.jpg`)
        expect(new Set(items.map(item => item.id)).size).toBe(4)
    })

    it('starts an unpictured passage for an unpictured opening section, extended by the next',
            () => {
        const sections = [section('mrk', [1, 1], [1, 8]), section('mrk', [1, 9], [1, 13]),
            section('mrk', [1, 14], [1, 20], {wildbible: 'mrk_1:14'})]
        const passages = illustrated_book_content('mrk', 'Mark', 'wildbible',
            sections, {}).filter((item):item is ContentPassage => item.type === 'passage')
        expect(passages.map(item => [item.start_verse, item.end_verse, item.image === null]))
            .toEqual([[1, 13, true], [14, 20, false]])
    })

    it('leaves the book\'s title page out when asked', () => {
        const items = illustrated_book_content('mrk', 'Mark', 'wildbible',
            [section('mrk', [1, 1], [1, 8]), section('mrk', [1, 9], [2, 12])], {}, false)
        expect(items.map(item => item.type)).toEqual(['passage'])
    })

    it('opens a book of a single section on its own title page too', () => {
        const items = illustrated_book_content('jud', 'Jude', 'wildbible',
            [section('jud', [1, 1], [1, 25])], {})
        expect(items.map(item => [item.type, item.title])).toEqual([['title', 'Jude'],
            ['passage', '']])
    })

    it('is empty for a book the collection doesn\'t cover', () => {
        expect(illustrated_book_content('gen', 'Genesis', 'sweetpub', SECTIONS,
            {})).toEqual([])
    })

})


describe('illustrated_cover_image', () => {

    it('takes the style\'s first picture across the chosen books, in canonical order', () => {
        expect(illustrated_cover_image(['mrk', 'exo'], 'sweetpub', SECTIONS, {}, {})).toEqual({
            kind: 'url', url: `${image_endpoint}sweetpub/exo_1:1/full.jpg`,
            preview_url: `${image_endpoint}sweetpub/exo_1:1/decent.jpg`})
        expect(illustrated_cover_image(['exo'], 'wildbible', SECTIONS, {}, {})).toBe(null)
    })

    // The collection's image representing a book, for its style, wins over its first section's;
    // a later book's is never used, nor a book the style doesn't illustrate
    it('prefers the picture representing the first illustrated book', () => {
        const book_images = {exo: {sweetpub: {image_id: 'exo_3:2', auto: false}},
            mrk: {sweetpub: {image_id: 'mrk_4:39', auto: false}},
            gen: {wildbible: {image_id: 'gen_1:1', auto: false}}}
        expect(illustrated_cover_image(['mrk', 'exo'], 'sweetpub', SECTIONS, book_images, {}))
            .toMatchObject({url: `${image_endpoint}sweetpub/exo_3:2/full.jpg`})
        expect(illustrated_cover_image(['exo'], 'wildbible', SECTIONS, book_images, {})).toBe(null)
    })

})


describe('design_collections', () => {

    // A collection image reference credited to the given collection
    const credited = (collection:string) => ({source: 'url' as const, url: 'u', path: null,
        hash: null, original: null, credit: {collection, attribution: '', license: '',
            license_name: ''}})

    it('lists the collections the design\'s pictures come from, most used first', () => {
        const passage = (collection:string|null) => ({type: 'passage' as const, id: 'p',
            book: 'mrk', start_chapter: 1, start_verse: 1, end_chapter: 1, end_verse: 8,
            title: null, title_subtitle: '', title_icon: null,
            image: collection ? credited(collection) : null})
        const slide = (collection:string) => ({id: 's', image: credited(collection),
            mode: 'passage' as const, book: 'mrk', start_chapter: 1, start_verse: 1,
            end_chapter: 1, end_verse: 1, doc: {type: 'doc', content: []}})
        expect(design_collections({
            content: [passage('sweetpub'), passage(null),
                {type: 'picture_story', id: 'st', title: null, title_subtitle: '',
                    title_icon: null, slides: [slide('wildbible'), slide('wildbible')]}],
            cover: {bg_image: {kind: 'url', url: 'u', credit: credited('wildbible').credit}},
        } as DesignPictures)).toEqual(['wildbible', 'sweetpub'])
        expect(design_collections({content: [], cover: null})).toEqual([])
    })

})


describe('suggest_section_image', () => {

    const credits:Record<string, ImageCredit> = {
        wildbible: {collection: 'wildbible', attribution: 'W', license: 'x', license_name: 'X'},
        sweetpub: {collection: 'sweetpub', attribution: 'S', license: 'y', license_name: 'Y'},
    }
    const ref = (start:[number|null, number|null], end:[number|null, number|null]) => ({
        book: 'mrk', start_chapter: start[0], start_verse: start[1], end_chapter: end[0],
        end_verse: end[1]})
    const image_of = (found:ReturnType<typeof suggest_section_image>) => found?.image.url

    it('takes the picture of the section the passage starts in', () => {
        const found = suggest_section_image(ref([1, 10], [1, 11]), SECTIONS, [], credits)
        expect(found).toEqual({
            image: {source: 'url', url: `${image_endpoint}wildbible/mrk_1:10/full.jpg`,
                preview_url: `${image_endpoint}wildbible/mrk_1:10/decent.jpg`, path: null,
                hash: null, original: null, credit: credits['wildbible']},
            thumb: `${image_endpoint}wildbible/mrk_1:10/thumb.avif`})
    })

    it('prefers the design\'s own collections, then any, in the manifest\'s order', () => {
        expect(image_of(suggest_section_image(ref([1, 9], [1, 13]), SECTIONS, ['sweetpub'],
            credits))).toBe(`${image_endpoint}sweetpub/mrk_1:9/full.jpg`)
        // A preferred collection that pictures none of it gives way to one that does
        expect(image_of(suggest_section_image(ref([1, 1], [1, 5]), SECTIONS, ['sweetpub'],
            credits))).toBe(`${image_endpoint}wildbible/mrk_1:4/full.jpg`)
    })

    it('reads missing chapters and verses as whole books and chapters', () => {
        // The whole book starts in its first section; a whole chapter likewise
        expect(image_of(suggest_section_image(ref([null, null], [null, null]), SECTIONS, [],
            credits))).toBe(`${image_endpoint}wildbible/mrk_1:4/full.jpg`)
        expect(image_of(suggest_section_image(ref([1, null], [null, null]), SECTIONS, [],
            credits))).toBe(`${image_endpoint}wildbible/mrk_1:4/full.jpg`)
    })

    it('moves on to a later section it reaches when the first has no picture', () => {
        expect(image_of(suggest_section_image(ref([1, 14], [1, 20]), SECTIONS, [], credits)))
            .toBe(undefined)
        const later = [...SECTIONS, section('mrk', [1, 21], [1, 28], {sweetpub: 'mrk_1:21'})]
        expect(image_of(suggest_section_image(ref([1, 15], [1, 22]), later, ['wildbible'],
            credits))).toBe(`${image_endpoint}sweetpub/mrk_1:21/full.jpg`)
    })

    it('suggests nothing for a book no collection pictures', () => {
        expect(suggest_section_image({...ref([1, 1], [1, 3]), book: 'gen'}, SECTIONS, [],
            credits)).toBe(null)
    })

})
