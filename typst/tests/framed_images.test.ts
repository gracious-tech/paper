// The shape painted/torn images are cropped to before their edge is painted on, and where the
// processed copy lives. The blueprint is A4 at home, not a booklet (no binding gutter, no halved
// sheet), with 20mm top/bottom and 15mm side margins: a 180mm by 257mm content area, the trim's
// half-way line 128.5mm below the top margin

import {describe, it, expect} from 'vitest'

import {framed_image_crops, framed_image_variants, crop_region,
    frame_orientation} from '../src/framed_images.js'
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
    return crops.map(crop => crop && {ratio: Number(crop.ratio.toFixed(3))})
}


describe('framed_image_crops', () => {

    it('crops an image beside text to the book\'s shape, and one alone to its page', () => {
        const blue = blueprint({content: [
            passage(), story(slide(IMAGE), slide(IMAGE, ''), slide(null))]})
        expect(rounded(framed_image_crops(blue, 1.6))).toEqual([
            {ratio: 1.6},      // passage
            {ratio: 1.6},      // slide with text
            {ratio: 0.700},    // slide with an empty text: the whole content area, 180 x 257
        ])
    })

    it('shows every image whole when the design doesn\'t crop', () => {
        const blue = blueprint({image_crop: false, content: [
            passage(), story(slide(IMAGE), slide(IMAGE, ''))]})
        expect(framed_image_crops(blue, null)).toEqual([null, null, null])
    })

    it('fills a grid row with an image alone', () => {
        const content = [story(slide(IMAGE, 'Words'), slide(IMAGE, ''))]
        expect(rounded(framed_image_crops(blueprint({story_layout: 'grid', content}), 1.5)))
            .toEqual([
                {ratio: 1.5},      // beside text: the book's shape
                {ratio: 2.93},     // alone: the whole row, 180 x (64.25 less the 8pt gap)
            ])
    })

    it('skips items and slides without an image, keeping content order', () => {
        const blue = blueprint({content: [
            passage(null), story(slide(null), slide(IMAGE, '')), passage()]})
        expect(rounded(framed_image_crops(blue, 1.5))).toEqual([{ratio: 0.700}, {ratio: 1.5}])
    })
})


describe('framed_image_variants', () => {

    it('numbers each image in content order, skipping imageless passages and slides', () => {
        const first = {...IMAGE, url: 'a'}
        const second = {...IMAGE, url: 'b'}
        const third = {...IMAGE, url: 'c'}
        const variants = framed_image_variants(blueprint({content: [passage(first),
            passage(null), story(slide(second), slide(null), slide(third))]}))
        expect([...variants.entries()]).toEqual([[first, 0], [second, 1], [third, 2]])
    })
})


describe('crop_region', () => {

    it('trims a wider photo at the sides to fill exactly', () => {
        expect(crop_region(2000, 1000, {ratio: 1.5}))
            .toEqual({x: 250, y: 0, width: 1500, height: 1000})
    })

    it('trims a taller photo top and bottom to fill exactly', () => {
        expect(crop_region(1000, 1000, {ratio: 2}))
            .toEqual({x: 0, y: 250, width: 1000, height: 500})
    })

    it('keeps the whole photo without a crop', () => {
        expect(crop_region(640, 480, null)).toEqual({x: 0, y: 0, width: 640, height: 480})
    })
})


describe('frame_orientation', () => {

    // The 8 variants are 2 turns a quarter apart (starting from the one matching the image's
    // orientation) times the 4 combinations of mirroring, all distinct
    it('gives 8 distinct orientations, starting from the matching rotation', () => {
        const all = Array.from({length: 8}, (_, variant) =>
            JSON.stringify(frame_orientation(variant, true, true)))
        expect(new Set(all).size).toBe(8)
        expect(frame_orientation(0, true, true))
            .toEqual({quarter_turns: 0, mirror_h: false, mirror_v: false})
        expect(frame_orientation(0, true, false).quarter_turns).toBe(1)
        expect(frame_orientation(7, true, false))
            .toEqual({quarter_turns: 2, mirror_h: true, mirror_v: true})
    })
})
