
import {describe, it, expect} from 'vitest'
import {get_common_sizes} from 'printing-services'

import {resolve_trim, resolve_reading_trim, convert_unit, typst_unit, usable_length}
    from '../src/index.js'
import {resolve_binding_gutter, resolve_interior_bleed, fit_margins} from '../src/trim.js'
import {make_blueprint} from './fixtures.js'

import type {Blueprint, ContentItem} from '../src/types.js'


// A custom-dimensions blueprint (no named size) of the given trim size
const custom_blueprint = (width:number, height:number, unit:'mm'|'inch'):Blueprint =>
    ({size_id: '', service_id: 'custom', custom_unit: unit, custom_trim_width: width,
        custom_trim_height: height} as unknown as Blueprint)


describe('typst_unit', () => {

    it('maps the blueprint spelling to the one typst understands', () => {
        expect(typst_unit('mm')).toBe('mm')
        expect(typst_unit('inch')).toBe('in')
    })

})


describe('usable_length', () => {

    it('keeps an ordinary length', () => {
        expect(usable_length(12.5)).toBe(12.5)
        expect(usable_length(0)).toBe(0)
    })

    it('treats a length stepped below zero as no space', () => {
        expect(usable_length(0.95 - 1)).toBe(0)
        expect(usable_length(-3.41)).toBe(0)
    })

    it('treats a cleared or non-numeric field as no space', () => {
        expect(usable_length('' as unknown as number)).toBe(0)
        expect(usable_length(NaN)).toBe(0)
        expect(usable_length(Infinity)).toBe(0)
    })

})


describe('fit_margins', () => {

    it('leaves margins that leave a third of the page for text as they are', () => {
        expect(fit_margins(20, 25, 229)).toEqual([20, 25])
        // One margin over half the page is fine while the pair still leaves room
        expect(fit_margins(120, 10, 229)).toEqual([120, 10])
    })

    it('shrinks a pair that leaves too little, keeping their proportions', () => {
        // 90mm page: at most 60mm of margin in all
        const [top, bottom] = fit_margins(60, 30, 90)
        expect(top + bottom).toBeCloseTo(60)
        expect(top / bottom).toBeCloseTo(2)
        // Margins wider than the page itself
        const [inner, outer] = fit_margins(100, 100, 108)
        expect(inner).toBeCloseTo(36)
        expect(outer).toBeCloseTo(36)
    })

})


describe('convert_unit', () => {

    it('is a no-op when units match', () => {
        expect(convert_unit(5, 'inch', 'inch')).toBe(5)
        expect(convert_unit(120, 'mm', 'mm')).toBe(120)
    })

    it('converts mm <-> inches', () => {
        expect(convert_unit(25.4, 'mm', 'inch')).toBeCloseTo(1)
        expect(convert_unit(2, 'inch', 'mm')).toBeCloseTo(50.8)
    })

})


describe('resolve_trim', () => {

    it('returns the custom dimensions verbatim when no named size is set', () => {
        expect(resolve_trim(custom_blueprint(5, 8, 'inch')))
            .toEqual({width: 5, height: 8, unit: 'inch'})
        expect(resolve_trim(custom_blueprint(120, 190, 'mm')))
            .toEqual({width: 120, height: 190, unit: 'mm'})
    })

    it('resolves a named size from the common list for the service-less modes', () => {
        const blue = {size_id: 'a5', service_id: 'home'} as unknown as Blueprint
        const trim = resolve_trim(blue)
        expect(trim.width).toBeGreaterThan(0)
        expect(trim.height).toBeGreaterThan(trim.width)
    })

    it('lays out a cleared custom dimension at the default size', () => {
        // A cleared field hands back '', which reached Typst as the bare unit (`width: mm`)
        const cleared = custom_blueprint('' as unknown as number, 8, 'inch')
        expect(resolve_trim(cleared)).toEqual({width: 152 / 25.4, height: 8, unit: 'inch'})
        expect(resolve_trim(custom_blueprint(120, 0, 'mm')))
            .toEqual({width: 120, height: 229, unit: 'mm'})
        expect(resolve_trim(custom_blueprint(-5, NaN, 'mm')))
            .toEqual({width: 152, height: 229, unit: 'mm'})
    })

    it('raises a tiny custom dimension to 70mm', () => {
        // Typing 355 passes through 3, and a 3mm page traps the WASM compiler
        expect(resolve_trim(custom_blueprint(3, 190, 'mm')))
            .toEqual({width: 70, height: 190, unit: 'mm'})
        expect(resolve_trim(custom_blueprint(0.5, 8, 'inch')))
            .toEqual({width: 70 / 25.4, height: 8, unit: 'inch'})
        // An A7 page is still laid out as entered
        expect(resolve_trim(custom_blueprint(74, 105, 'mm')))
            .toEqual({width: 74, height: 105, unit: 'mm'})
    })

    it('holds a booklet\'s half-sheet to 70mm too, by raising the sheet it\'s printed on', () => {
        const booklet = (width:number, height:number, unit:'mm' | 'inch' = 'mm'):Blueprint =>
            ({...custom_blueprint(width, height, unit), booklet: true} as Blueprint)
        // An A6 sheet folds to an A7 page, which is fine
        expect(resolve_trim(booklet(105, 148))).toEqual({width: 105, height: 148, unit: 'mm'})
        expect(resolve_reading_trim(booklet(105, 148))).toEqual({width: 74, height: 105, unit: 'mm'})
        // A 100mm sheet would fold to 50mm pages, so the sheet's longer side becomes 140mm, and
        // two pages side by side (apply_booklet) make exactly that sheet
        expect(resolve_trim(booklet(80, 100))).toEqual({width: 80, height: 140, unit: 'mm'})
        expect(resolve_reading_trim(booklet(80, 100))).toEqual({width: 70, height: 80, unit: 'mm'})
        // Landscape sheets raise their width, and other units convert
        expect(resolve_trim(booklet(100, 80))).toEqual({width: 140, height: 80, unit: 'mm'})
        expect(resolve_trim(booklet(3, 4, 'inch'))).toEqual({width: 3, height: 140 / 25.4, unit: 'inch'})
    })

    it('folds every named sheet into pages of at least 70mm', () => {
        for (const size of get_common_sizes({numbers: 'number'})) {
            const blue = {size_id: size.id, service_id: 'home', booklet: true} as unknown as Blueprint
            const page = resolve_reading_trim(blue)
            const min = convert_unit(70, 'mm', page.unit)
            expect(Math.min(page.width, page.height), size.id).toBeGreaterThanOrEqual(min)
        }
    })

    it('falls back to custom dimensions for an unknown named size', () => {
        const blue = {size_id: 'not_a_real_size', service_id: 'home', custom_unit: 'inch',
            custom_trim_width: 4, custom_trim_height: 6} as unknown as Blueprint
        expect(resolve_trim(blue)).toEqual({width: 4, height: 6, unit: 'inch'})
    })

})


describe('resolve_binding_gutter', () => {

    // A Lulu US-trade paperback, in mm
    const lulu = (overrides:Partial<Blueprint> = {}):Blueprint => make_blueprint({
        service_id: 'lulu', size_id: 'us_trade', binding_type: 'paperback', booklet: false,
        margin_unit: 'mm', ...overrides} as Partial<Blueprint>)

    it('asks the printing service, and a thicker book needs a deeper gutter', () => {
        const thin = resolve_binding_gutter(lulu(), 100)
        expect(thin).toBeCloseTo(3.175)
        expect(resolve_binding_gutter(lulu(), 600)).toBeGreaterThan(thin)
    })

    it('measures a custom trim size by its dimensions', () => {
        const custom = lulu({size_id: '', custom_unit: 'mm', custom_trim_width: 152,
            custom_trim_height: 229} as Partial<Blueprint>)
        expect(resolve_binding_gutter(custom, 100)).toBeGreaterThan(0)
    })

    it('adds nothing where no service binds the book', () => {
        for (const service_id of ['home', 'custom', '']){
            expect(resolve_binding_gutter(lulu({service_id} as Partial<Blueprint>), 100)).toBe(0)
        }
        expect(resolve_binding_gutter(lulu({booklet: true}), 100)).toBe(0)
    })

    // Neither an unknown service nor a binding it doesn't offer may break the compile
    it('adds nothing for a service or binding printing-services does not know', () => {
        expect(resolve_binding_gutter(lulu({service_id: 'no_such_service'} as Partial<Blueprint>),
            100)).toBe(0)
        expect(resolve_binding_gutter(lulu({binding_type: 'no_such_binding'} as Partial<Blueprint>),
            100)).toBe(0)
    })
})


describe('resolve_interior_bleed', () => {

    // A borderless Lulu US-trade paperback with one pictured passage, in mm. Content items
    // carry only what decides whether they print an image
    const image = {kind: 'url', url: 'https://example.com/a.jpg'}
    const make_passage_content = (fields = {}) =>
        ({type: 'passage', image: null, ...fields}) as unknown as ContentItem
    const make_picture_story_content = (slide = {}) =>
        ({type: 'picture_story', slides: [{image: null}, slide]}) as unknown as ContentItem
    const pictured = (overrides:Partial<Blueprint> = {}):Blueprint => make_blueprint({
        service_id: 'lulu', size_id: 'us_trade', binding_type: 'paperback', booklet: false,
        margin_unit: 'mm', image_style: 'borderless',
        content: [make_passage_content({image})], ...overrides} as Partial<Blueprint>)

    it('takes the printing service\'s bleed, in the margin unit', () => {
        expect(resolve_interior_bleed(pictured(), 100))
            .toEqual({bleed: expect.closeTo(3.175), inside: true})
        expect(resolve_interior_bleed(pictured({margin_unit: 'inch'}), 100).bleed)
            .toBeCloseTo(0.125)
    })

    it('leaves the spine edge alone where the service bleeds only the outer three (KDP)', () => {
        const kdp = pictured({service_id: 'kdp', size_id: 'novella'} as Partial<Blueprint>)
        expect(resolve_interior_bleed(kdp, 100))
            .toEqual({bleed: expect.closeTo(3.175), inside: false})
    })

    it('counts a picture story slide\'s image too', () => {
        const story = pictured({content: [make_picture_story_content({image})]} as
            Partial<Blueprint>)
        expect(resolve_interior_bleed(story, 100).bleed).toBeGreaterThan(0)
    })

    it('needs borderless images to bleed', () => {
        expect(resolve_interior_bleed(pictured({image_style: 'padded'}), 100).bleed).toBe(0)
        expect(resolve_interior_bleed(pictured({content: [make_passage_content()]} as
            Partial<Blueprint>), 100).bleed).toBe(0)
    })

    it('takes the custom service\'s entered bleed, converted to the margin unit', () => {
        const custom = (fields:Partial<Blueprint>) => pictured({service_id: 'custom',
            custom_unit: 'inch', custom_bleed: 0.125, ...fields} as Partial<Blueprint>)
        expect(resolve_interior_bleed(custom({}), 100))
            .toEqual({bleed: expect.closeTo(3.175), inside: true})
        expect(resolve_interior_bleed(custom({custom_bleed: 0}), 100).bleed).toBe(0)
        expect(resolve_interior_bleed(custom({custom_bleed: '' as unknown as number}), 100).bleed)
            .toBe(0)
        expect(resolve_interior_bleed(custom({booklet: true}), 100).bleed).toBe(0)
        expect(resolve_interior_bleed(custom({image_style: 'padded'}), 100).bleed).toBe(0)
    })

    it('always bleeds where the service binds the cover into the interior', () => {
        // Officeworks' cover pages bleed 5mm, so every page must, pictures or not
        const officeworks = pictured({service_id: 'officeworks', size_id: 'a5',
            binding_type: 'paperback_stitch', image_style: 'padded',
            content: [make_passage_content()]} as Partial<Blueprint>)
        expect(resolve_interior_bleed(officeworks, 20)).toEqual({bleed: 5, inside: true})
    })

    it('never bleeds where no printing service is known', () => {
        for (const service_id of ['home', '', 'no_such_service']){
            expect(resolve_interior_bleed(pictured({service_id} as Partial<Blueprint>), 100).bleed)
                .toBe(0)
        }
        expect(resolve_interior_bleed(pictured({booklet: true}), 100).bleed).toBe(0)
    })
})
