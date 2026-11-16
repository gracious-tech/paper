// Pointing a content list's images at their preview copies (preview_images.ts)

import {describe, it, expect} from 'vitest'

import {with_preview_images} from '../src/preview_images.js'

import type {ContentItem, ContentPassageImage} from '../src/types.js'


// An image with the given urls
function image(url:string, preview_url?:string):ContentPassageImage {
    return {source: 'url', url, path: null, hash: null, original: null,
        ...(preview_url ? {preview_url} : {})}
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
