// Pointing images at the copy of them a document should embed (image_copies.ts)

import {describe, it, expect} from 'vitest'

import {with_large_images, with_preview_images} from '../src/image_copies.js'
import {make_blueprint} from './fixtures.js'

import type {ContentItem, ContentPassageImage, PictureStorySlide} from '../src/types.js'


// An image with the given urls
function image(url:string, preview_url?:string):ContentPassageImage {
    return {source: 'url', url, path: null, hash: null, original: null,
        ...(preview_url ? {preview_url} : {})}
}


// A story slide showing an image with a 4K copy, beside the given text (if any)
function slide(name:string, text = ''):PictureStorySlide {
    return {id: name, image: {...image(`full_${name}`, `small_${name}`), large_url: `4k_${name}`},
        mode: 'text', book: '', start_chapter: null, start_verse: null, end_chapter: null,
        end_verse: null, doc: {type: 'doc', content: [
            {type: 'paragraph', content: text ? [{type: 'text', text}] : []}]}}
}


// A picture story of the given slides
function story(...slides:PictureStorySlide[]):ContentItem {
    return {type: 'picture_story', id: 's', title: null, title_subtitle: '', title_icon: null,
        slides}
}


describe('with_preview_images', () => {

    it('points passage and story-slide images at their preview copies', () => {
        const content:ContentItem[] = [
            {type: 'passage', id: 'p', book: 'mrk', start_chapter: 1, start_verse: null,
                end_chapter: 1, end_verse: null, title: null, title_subtitle: '',
                title_icon: null, image: image('full_p', 'small_p')},
            {type: 'picture_story', id: 's', title: null, title_subtitle: '', title_icon: null,
                slides: [{id: 'a', image: image('full_s', 'small_s'), mode: 'text', book: 'mrk',
                    start_chapter: null, start_verse: null, end_chapter: null, end_verse: null,
                    doc: {type: 'doc', content: []}}]},
        ]
        const out = with_preview_images(content)
        expect(out[0]).toMatchObject({image: {url: 'small_p'}})
        expect(out[1]).toMatchObject({slides: [{image: {url: 'small_s'}}]})
        // The preview copy is used up, so nothing downstream can swap back to the full one
        expect(JSON.stringify(out)).not.toContain('full_')
        // The original list is left alone
        expect(content[0]).toMatchObject({image: {url: 'full_p', preview_url: 'small_p'}})
    })

    it('leaves images without a preview copy, and other items, as they are', () => {
        const content:ContentItem[] = [
            {type: 'passage', id: 'p', book: 'mrk', start_chapter: 1, start_verse: null,
                end_chapter: 1, end_verse: null, title: null, title_subtitle: '',
                title_icon: null, image: image('only')},
            {type: 'title', id: 't', title: 'T', title_subtitle: '', title_icon: null},
        ]
        expect(with_preview_images(content)).toEqual(content)
    })

})


describe('with_large_images', () => {

    // The image url of each slide of a blueprint's only story
    const slide_urls = (blue:ReturnType<typeof make_blueprint>) =>
        blue.content.flatMap(item => item.type === 'picture_story'
            ? item.slides.map(item_slide => item_slide.image?.url) : [])

    it('uses the large copy only for a slide its image has to itself', () => {
        const passage = {...slide('c'), mode: 'passage' as const, book: 'mrk'}
        const only_full = {...slide('d'), image: image('full_d')}
        const blue = make_blueprint({story_layout: 'single',
            content: [story(slide('a'), slide('b', 'Some text'), passage, only_full)]})
        expect(slide_urls(with_large_images(blue))).toEqual(['4k_a', 'full_b', 'full_c', 'full_d'])
        // The blueprint given is left alone
        expect(slide_urls(blue)).toEqual(['full_a', 'full_b', 'full_c', 'full_d'])
    })

    it('leaves a grid\'s images, which never fill a page', () => {
        const blue = make_blueprint({story_layout: 'grid', content: [story(slide('a'))]})
        expect(slide_urls(with_large_images(blue))).toEqual(['full_a'])
    })

    it('never swaps a preview back to a large copy', () => {
        const blue = make_blueprint({story_layout: 'single',
            content: with_preview_images([story(slide('a'))])})
        expect(slide_urls(with_large_images(blue))).toEqual(['small_a'])
        expect(JSON.stringify(blue)).not.toContain('4k_')
    })

})
