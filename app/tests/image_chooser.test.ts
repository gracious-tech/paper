// The image collection's chooser (image_chooser.ts): what's sent to it, which of its messages are
// believed, and the passage a design's cover picture is searched from

import {describe, it, expect} from 'vitest'

import {IMAGE_CHOOSER_ORIGIN, image_chooser_src, image_chooser_config, is_chooser_ready,
    read_chooser_choice, design_reference} from '@/services/image_chooser'
import {collection_image_id, image_endpoint} from '@/services/stories'

import type {ContentItem, PictureStorySlide} from '@/services/types'


// A passage-mode slide of a picture story
function slide(book:string, chapter:number, start:number, end:number):PictureStorySlide {
    return {id: `${book}${chapter}:${start}`, image: null, mode: 'passage', book,
        start_chapter: chapter, start_verse: start, end_chapter: chapter, end_verse: end,
        verse_split: 'after_first', doc: {type: 'doc', content: []}}
}


describe('image_chooser_src', () => {

    it('asks for the UI language and the light theme', () => {
        const url = new URL(image_chooser_src('pt-BR', []))
        expect(url.origin).toBe(IMAGE_CHOOSER_ORIGIN)
        expect(url.searchParams.get('locale')).toBe('pt-BR')
        expect(url.searchParams.get('theme')).toBe('light')
        expect(url.searchParams.has('hide_tags')).toBe(false)
    })

    it('asks it to hide images with the given tags', () => {
        const url = new URL(image_chooser_src('en', ['god']))
        expect(url.searchParams.get('hide_tags')).toBe('god')
    })
})


describe('image_chooser_config', () => {

    it('searches the passage and names the current image', () => {
        expect(image_chooser_config({book: 'mrk', start_chapter: 4, start_verse: 35,
            end_chapter: 4, end_verse: 41}, {collection: 'wildbible', image_id: 'mrk_4:39'}))
            .toEqual({type: 'freely-chooser-config', passage: 'Mark 4:35-41',
                current: {collection_id: 'wildbible', image_id: 'mrk_4:39'}})
    })

    it('searches a whole book by name, and clears any current image', () => {
        expect(image_chooser_config({book: 'jon', start_chapter: null, start_verse: null,
            end_chapter: null, end_verse: null}, null))
            .toEqual({type: 'freely-chooser-config', passage: 'Jonah', current: null})
    })

    it('sends no passage when there is none', () => {
        expect(image_chooser_config(null, null)).toEqual({type: 'freely-chooser-config',
            current: null})
    })
})


describe('chooser messages', () => {

    it('recognises the ready message', () => {
        expect(is_chooser_ready({type: 'freely-chooser-ready'})).toBe(true)
        expect(is_chooser_ready({type: 'freely-image-chosen'})).toBe(false)
        expect(is_chooser_ready(null)).toBe(false)
    })

    it('takes only the ids from a choice, ignoring its urls', () => {
        expect(read_chooser_choice({type: 'freely-image-chosen', collection_id: 'wildbible',
            image_id: 'mrk_4:39b$', urls: {full_jpg: 'https://elsewhere.example/x.jpg'}}))
            .toEqual({collection: 'wildbible', image_id: 'mrk_4:39b$'})
        expect(read_chooser_choice({type: 'freely-image-chosen', collection_id: 'sweetpub',
            image_id: 'flower_rose'})).toEqual({collection: 'sweetpub', image_id: 'flower_rose'})
    })

    it('refuses ids that could leave their place in a url', () => {
        for (const [collection_id, image_id] of [['wildbible', '../x'], ['wildbible', '..'],
                ['wild/bible', 'mrk_4:39'], ['wildbible', 'mrk_4:39/full.jpg'], ['..', 'mrk_4:39'],
                ['wildbible', '.hidden_x'], ['', 'mrk_4:39'], ['wildbible', 7]]){
            expect(read_chooser_choice({type: 'freely-image-chosen', collection_id, image_id}))
                .toBeNull()
        }
    })

    it('ignores other messages', () => {
        expect(read_chooser_choice({type: 'freely-chooser-ready'})).toBeNull()
        expect(read_chooser_choice('freely-image-chosen')).toBeNull()
    })
})


describe('collection_image_id', () => {

    it('reads the ids from any variant of a collection image url', () => {
        expect(collection_image_id(`${image_endpoint}wildbible/mrk_4:39/full.jpg`))
            .toEqual({collection: 'wildbible', image_id: 'mrk_4:39'})
        expect(collection_image_id(`${image_endpoint}sweetpub/mat_8:24/decent.jpg`))
            .toEqual({collection: 'sweetpub', image_id: 'mat_8:24'})
    })

    it('is null for anything else', () => {
        expect(collection_image_id('https://elsewhere.example/wildbible/mrk_4:39/full.jpg'))
            .toBeNull()
        expect(collection_image_id(`${image_endpoint}wildbible`)).toBeNull()
        expect(collection_image_id(null)).toBeNull()
        expect(collection_image_id(undefined)).toBeNull()
    })
})


describe('design_reference', () => {

    it('is the first passage', () => {
        const content = [
            {type: 'title', id: 't'},
            {type: 'passage', id: 'p', book: 'luk', start_chapter: 2, start_verse: 8,
                end_chapter: 2, end_verse: 20},
            {type: 'passage', id: 'q', book: 'act', start_chapter: 1, start_verse: 1,
                end_chapter: 1, end_verse: 11},
        ] as unknown as ContentItem[]
        expect(design_reference(content)).toEqual({book: 'luk', start_chapter: 2,
            start_verse: 8, end_chapter: 2, end_verse: 20})
    })

    it('spans a picture story from its first passage to its last', () => {
        const content = [{type: 'picture_story', id: 's', slides: [
            {...slide('mrk', 4, 35, 36), mode: 'text'}, slide('mrk', 4, 37, 38),
            slide('mrk', 4, 39, 41),
        ]}] as unknown as ContentItem[]
        expect(design_reference(content)).toEqual({book: 'mrk', start_chapter: 4,
            start_verse: 37, end_chapter: 4, end_verse: 41})
    })

    it('takes a story\'s first passage when it spans books', () => {
        const content = [{type: 'picture_story', id: 's', slides: [
            slide('mat', 8, 23, 24), slide('mrk', 4, 39, 41),
        ]}] as unknown as ContentItem[]
        expect(design_reference(content)?.book).toBe('mat')
    })

    it('is null with no passage at all', () => {
        expect(design_reference([{type: 'title', id: 't'}] as unknown as ContentItem[]))
            .toBeNull()
    })
})
