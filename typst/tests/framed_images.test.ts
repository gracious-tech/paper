// The shape painted/torn images are cropped to before their edge is painted on, and where the
// processed copy lives. The blueprint is A4 at home, not a booklet (no binding gutter, no halved
// sheet), with 20mm top/bottom and 15mm side margins: a 180mm by 257mm content area, the trim's
// half-way line 128.5mm below the top margin

import {describe, it, expect} from 'vitest'

import {framed_image_crops, framed_image_path} from '../src/framed_images.js'
import {make_blueprint} from './fixtures.js'

import type {Blueprint, ContentItem, ContentPassageImage, PictureStorySlide} from '../src/types.js'


const IMAGE:ContentPassageImage = {source: 'upload', url: 'u', path: 'p', hash: 'h', original: null}


// A passage, with or without an image
function passage(image:ContentPassageImage|null = IMAGE):ContentItem {
    return {type: 'passage', id: 'p', book: 'gen', start_chapter: 1, start_verse: null,
        end_chapter: null, end_verse: null, title: null, title_subtitle: '', title_icon: null, image}
}


// A picture story slide: a passage one (with text), or a text one whose text may be empty
function slide(image:ContentPassageImage|null, text:string|null = null):PictureStorySlide {
    const doc = {type: 'doc', content: text === null ? [] : [{type: 'paragraph',
        content: text ? [{type: 'text', text}] : []}]}
    return {id: 's', image, mode: text === null ? 'passage' : 'text', book: 'gen',
        start_chapter: 1, start_verse: 1, end_chapter: 1, end_verse: 1, doc}
}


// A picture story of the given slides
function story(...slides:PictureStorySlide[]):ContentItem {
    return {type: 'picture_story', id: 'st', title: null, title_subtitle: '', title_icon: null,
        slides}
}


// The A4 page blueprint, with the given changes
function blueprint(overrides:Partial<Blueprint>):Blueprint {
    return make_blueprint({booklet: false, ...overrides})
}


// Each crop's ratio to 3 places, for comparing without float noise
function rounded(crops:ReturnType<typeof framed_image_crops>) {
    return crops.map(crop => crop && {...crop, ratio: Number(crop.ratio.toFixed(3))})
}


describe('framed_image_crops', () => {

    it('fills each space exactly with the page\'s shape', () => {
        const blue = blueprint({image_ratio: 'page', content: [
            passage(), story(slide(IMAGE), slide(IMAGE, ''), slide(null))]})
        expect(rounded(framed_image_crops(blue))).toEqual([
            {ratio: 1.401, exact: true},    // passage: 180 x 128.5
            {ratio: 1.401, exact: true},    // slide with text: half the content area
            {ratio: 0.700, exact: true},    // slide with an empty text: the whole content area
        ])
    })

    it('only caps tall images with their own shape, and keeps a page to itself whole', () => {
        const blue = blueprint({image_ratio: 'own', content: [
            passage(), story(slide(IMAGE), slide(IMAGE, ''))]})
        expect(rounded(framed_image_crops(blue))).toEqual([
            {ratio: 1.401, exact: false},
            {ratio: 1.401, exact: false},
            null,
        ])
    })

    it('fits grid cells: half the row beside text, the whole row alone', () => {
        const content = [story(slide(IMAGE, 'Words'), slide(IMAGE, ''))]
        const page = blueprint({story_layout: 'grid', image_ratio: 'page', content})
        expect(rounded(framed_image_crops(page))).toEqual([
            {ratio: 1.401, exact: true},    // 90 x 64.25
            {ratio: 2.802, exact: true},    // 180 x 64.25
        ])
        const own = blueprint({story_layout: 'grid', image_ratio: 'own', content})
        expect(framed_image_crops(own)).toEqual([null, null])
    })

    it('skips items and slides without an image, keeping content order', () => {
        const blue = blueprint({image_ratio: 'page', content: [
            passage(null), story(slide(null), slide(IMAGE, '')), passage()]})
        expect(rounded(framed_image_crops(blue))).toEqual([
            {ratio: 0.700, exact: true}, {ratio: 1.401, exact: true}])
    })
})


describe('framed_image_path', () => {

    it('names the copy by style, position, crop and source hash', () => {
        expect(framed_image_path('d1', 'painted', 2, 'abc', {ratio: 1.4008, exact: true}))
            .toBe('design_cache/d1/painted_v2_e1.401_abc.jpg')
        expect(framed_image_path('d1', 'torn', 0, 'abc', {ratio: 0.75, exact: false}))
            .toBe('design_cache/d1/torn_v0_m0.750_abc.jpg')
        expect(framed_image_path('d1', 'torn', 0, 'abc', null))
            .toBe('design_cache/d1/torn_v0_whole_abc.jpg')
    })
})
