
import {describe, it, expect} from 'vitest'

import {cover_render_key, cover_config_schema, cover_form_for_render,
    is_builtin_background, is_known_builtin_background, crop_cover_svg, cover_prints_split,
    cover_bound_in}
    from '../src/index.js'
import {make_blueprint} from './fixtures.js'

import type {Blueprint, CoverConfig} from '../src/types.js'


const minimal_blueprint =
    {size_id: '', service_id: 'home', binding_type: '', bibles: ['eng']} as unknown as Blueprint

const make_cover = (bg_image:CoverConfig['bg_image']):CoverConfig =>
    ({form: {}, bg_image, font_families: []})


describe('cover_render_key', () => {

    it('distinguishes two different builtins', () => {
        const a = cover_render_key(make_cover({kind: 'builtin', id: 'a.jpg'}), minimal_blueprint, 100)
        const b = cover_render_key(make_cover({kind: 'builtin', id: 'b.jpg'}), minimal_blueprint, 100)
        expect(a).not.toBe(b)
    })

    it('distinguishes two customs with different hashes', () => {
        const a = cover_render_key(
            make_cover({kind: 'custom', path: 'p1', hash: 'x'}), minimal_blueprint, 100)
        const b = cover_render_key(
            make_cover({kind: 'custom', path: 'p2', hash: 'y'}), minimal_blueprint, 100)
        expect(a).not.toBe(b)
    })

    it('collapses two customs sharing a hash but different paths (preserves dedup)', () => {
        const a = cover_render_key(
            make_cover({kind: 'custom', path: 'p1', hash: 'x'}), minimal_blueprint, 100)
        const b = cover_render_key(
            make_cover({kind: 'custom', path: 'p2', hash: 'x'}), minimal_blueprint, 100)
        expect(a).toBe(b)
    })

    it('distinguishes a builtin from a custom even with a coincidentally matching identifier', () => {
        const builtin = cover_render_key(
            make_cover({kind: 'builtin', id: 'x'}), minimal_blueprint, 100)
        const custom = cover_render_key(
            make_cover({kind: 'custom', path: 'p', hash: 'x'}), minimal_blueprint, 100)
        expect(builtin).not.toBe(custom)
    })

    it('identifies a collection image by its url', () => {
        const key = (url:string) => cover_render_key(make_cover({kind: 'url', url}),
            minimal_blueprint, 100)
        expect(key('https://x.test/a.jpg')).toBe(key('https://x.test/a.jpg'))
        expect(key('https://x.test/a.jpg')).not.toBe(key('https://x.test/b.jpg'))
    })

})


describe('cover_config_schema url backgrounds', () => {

    const credit = {collection: 'wildbible', attribution: 'Wild Bible', license: 'custom-nc',
        license_name: 'Max7 non-commercial license'}
    const parse = (bg_image:unknown) => cover_config_schema.parse(
        {form: {}, bg_image, font_families: [], title_custom: false}).bg_image

    it('keeps a collection image and its credit', () => {
        expect(parse({kind: 'url', url: 'https://x.test/a.jpg', credit}))
            .toEqual({kind: 'url', url: 'https://x.test/a.jpg', credit})
    })

    it('keeps a preview copy\'s url beside the full one', () => {
        expect(parse({kind: 'url', url: 'https://x.test/full.jpg',
            preview_url: 'https://x.test/decent.jpg'})).toEqual({kind: 'url',
            url: 'https://x.test/full.jpg', preview_url: 'https://x.test/decent.jpg'})
    })

    it('drops a malformed credit but keeps the image', () => {
        expect(parse({kind: 'url', url: 'https://x.test/a.jpg', credit: {collection: 'x'}}))
            .toEqual({kind: 'url', url: 'https://x.test/a.jpg'})
    })

    it('drops a url background with no url', () => {
        expect(parse({kind: 'url', url: ''})).toBe(null)
    })

})


describe('cover_form_for_render size_mode', () => {

    // Two independent reasons a cover has no named size, and missing either one sends bookcover
    // a preset size the blueprint isn't actually using

    it('is custom when the blueprint has no named size', () => {
        const form = cover_form_for_render(make_cover(null), minimal_blueprint, 100)
        expect(form['size_mode']).toBe('custom')
    })

    it('is custom for a booklet even when a named size is set', () => {
        // A booklet's chosen size is the sheet that gets folded, so the cover must wrap a
        // reading page (half of it) — dimensions no named size can express
        const booklet = {...minimal_blueprint, size_id: 'a5', booklet: true} as Blueprint
        const form = cover_form_for_render(make_cover(null), booklet, 100)
        expect(form['size_mode']).toBe('custom')
    })

    it('sends a booklet\'s halved named size in the bleed and spine unit', () => {
        // Pocket Book is an inch size, while the bleed and spine are in the user's mm — sent in
        // inches, bookcover read a 10mm spine as 10 inches
        const booklet = {...minimal_blueprint, service_id: 'custom', size_id: 'pocket_book',
            booklet: true, custom_unit: 'mm', custom_bleed: 3, custom_spine: 10} as Blueprint
        const form = cover_form_for_render(make_cover(null), booklet, 100)
        expect(form['custom_unit']).toBe('mm')
        expect(form['custom_trim_width']).toBeCloseTo(6.875 / 2 * 25.4)
        expect(form['custom_trim_height']).toBeCloseTo(4.25 * 25.4)
        expect(form['custom_spine']).toBe(10)
    })

    it('never sends bookcover a cleared custom dimension', () => {
        // bookcover validates the custom size even for a preset, so '' failed every render
        const cleared = {...minimal_blueprint, custom_unit: 'mm', custom_trim_width: 120,
            custom_trim_height: ''} as unknown as Blueprint
        for (const blueprint of [cleared, {...cleared, size_id: 'a5'} as Blueprint]){
            const form = cover_form_for_render(make_cover(null), blueprint, 100)
            expect(form['custom_trim_width']).toBe(120)
            expect(form['custom_trim_height']).toBe(229)
        }
    })

    it('is preset for a non-booklet with a named size', () => {
        const preset = {...minimal_blueprint, size_id: 'a5', booklet: false} as Blueprint
        const form = cover_form_for_render(make_cover(null), preset, 100)
        expect(form['size_mode']).toBe('preset')
        expect(form['size_id']).toBe('a5')
    })

})


describe('is_builtin_background', () => {

    // A shape check, not an allowlist — its whole job is bounding a client-supplied id to a
    // single plain filename that both the app (a URL) and the server (a path against the assets
    // mount) can safely join onto their own base

    it('accepts a plain image filename', () => {
        expect(is_builtin_background('hills.jpg')).toBe(true)
        expect(is_builtin_background('a.jpeg')).toBe(true)
        expect(is_builtin_background('a.png')).toBe(true)
        expect(is_builtin_background('a.webp')).toBe(true)
    })

    it('accepts an uppercase extension', () => {
        expect(is_builtin_background('HILLS.JPG')).toBe(true)
    })

    it('rejects an empty id', () => {
        expect(is_builtin_background('')).toBe(false)
    })

    it('rejects a non-image extension', () => {
        expect(is_builtin_background('evil.svg')).toBe(false)
        expect(is_builtin_background('evil.html')).toBe(false)
        expect(is_builtin_background('noextension')).toBe(false)
    })

    it('rejects anything with a path separator', () => {
        expect(is_builtin_background('sub/dir.jpg')).toBe(false)
        expect(is_builtin_background('sub\\dir.jpg')).toBe(false)
        expect(is_builtin_background('/absolute.jpg')).toBe(false)
    })

    it('rejects traversal even without a separator', () => {
        expect(is_builtin_background('..jpg')).toBe(false)
        expect(is_builtin_background('..%2fevil.jpg')).toBe(false)
    })

    it('rejects an over-long id', () => {
        expect(is_builtin_background(`${'a'.repeat(124)}.jpg`)).toBe(true)
        expect(is_builtin_background(`${'a'.repeat(125)}.jpg`)).toBe(false)
    })
})


describe('is_known_builtin_background', () => {

    // The allowlist for ids fresh from the widget or about to become a server-side path: the
    // shape check plus membership in bookcover-core's baked table

    it('accepts a background bookcover ships', () => {
        expect(is_known_builtin_background('lion.jpg')).toBe(true)
        expect(is_known_builtin_background('rocket.jpg')).toBe(true)
    })

    it('rejects a well-shaped name bookcover does not ship', () => {
        expect(is_known_builtin_background('some_other_published_background.jpg')).toBe(false)
    })

    it('rejects the subdirectories that sit beside the backgrounds', () => {
        expect(is_known_builtin_background('previews_800/lion.jpg')).toBe(false)
        expect(is_known_builtin_background('previews_2700/lion.jpg')).toBe(false)
        expect(is_known_builtin_background('thumbnails/lion.jpg')).toBe(false)
        expect(is_known_builtin_background('originals/lion.jpg')).toBe(false)
    })

    it('rejects traversal', () => {
        expect(is_known_builtin_background('../lion.jpg')).toBe(false)
    })
})


describe('cover_config_schema', () => {

    it('accepts a valid builtin bg_image', () => {
        const result = cover_config_schema.safeParse(
            make_cover({kind: 'builtin', id: 'hills.jpg'}))
        expect(result.success).toBe(true)
    })

    it('accepts a valid custom bg_image', () => {
        const result = cover_config_schema.safeParse(
            make_cover({kind: 'custom', path: 'design_assets/d1/h.jpg', hash: 'h'}))
        expect(result.success).toBe(true)
    })

    it('accepts a null bg_image', () => {
        const result = cover_config_schema.safeParse(make_cover(null))
        expect(result.success).toBe(true)
    })

    it('accepts a builtin bookcover publishes but this app never seeds from', () => {
        // The schema is a shape check, not an allowlist: the user can pick any background
        // bookcover publishes inside the cover widget, and rejecting those would force them to
        // be stored as private uploads instead
        const id = 'some_other_published_background.jpg'
        const result = cover_config_schema.safeParse(make_cover({kind: 'builtin', id}))
        expect(result.success).toBe(true)
        expect(result.data?.bg_image).toEqual({kind: 'builtin', id})
    })

    it('drops a path-traversal attempt disguised as a builtin id', () => {
        const result = cover_config_schema.safeParse(
            make_cover({kind: 'builtin', id: '../../etc/passwd'}))
        // The cover survives without its background rather than being discarded whole — the
        // traversal string itself never reaches the config
        expect(result.success).toBe(true)
        expect(result.data?.bg_image).toBe(null)
    })

    it('drops a builtin id that is not an image filename', () => {
        const result = cover_config_schema.safeParse(
            make_cover({kind: 'builtin', id: 'not_an_image.txt'}))
        expect(result.success).toBe(true)
        expect(result.data?.bg_image).toBe(null)
    })

    it('drops the old flat bg_image_path/bg_image_hash shape', () => {
        const old_shape = {form: {}, bg_image_path: 'some/path.jpg', bg_image_hash: 'h',
            font_families: []}
        const result = cover_config_schema.safeParse(old_shape)
        expect(result.success).toBe(true)
        expect(result.data?.bg_image).toBe(null)
    })

})


describe('crop_cover_svg', () => {

    // A wraparound as Typst writes one: the root sized in points, its viewBox the whole canvas
    const wraparound = '<svg class="typst-doc" viewBox="0 0 1000 500" width="1000"'
        + ' height="500" xmlns="http://www.w3.org/2000/svg"><rect/></svg>'

    it('crops to the trim box, hiding the bleed, and keeps everything else', () => {
        const out = crop_cover_svg(wraparound,
            {crop: {left: 9, top: 9, width: 982, height: 482}, fold_x: []})
        expect(out).toMatch(/^<svg viewBox="9 9 982 482" width="982pt" height="482pt"/)
        expect(out).toContain('class="typst-doc"')
        expect(out).toContain('<rect/>')
        expect(out.match(/viewBox=/g)).toHaveLength(1)
    })

    it('marks each fold with a gray line the full height of the cover', () => {
        const out = crop_cover_svg(wraparound, {crop: null, fold_x: [480, 520]})
        expect(out).toMatch(/^<svg viewBox="0 0 1000 500"/)
        expect(out).toContain('<line x1="480" y1="0" x2="480" y2="500"')
        expect(out).toContain('<line x1="520" y1="0" x2="520" y2="500"')
        expect(out.endsWith('</svg>')).toBe(true)
    })
})


describe('cover_prints_split', () => {

    it('splits only a home-printed cover that is not a booklet', () => {
        expect(cover_prints_split(make_blueprint({service_id: 'home', booklet: false}))).toBe(true)
        expect(cover_prints_split(make_blueprint({service_id: 'home', booklet: true}))).toBe(false)
        expect(cover_prints_split(make_blueprint({service_id: 'lulu', booklet: false})))
            .toBe(false)
        expect(cover_prints_split(make_blueprint({service_id: 'custom', booklet: false})))
            .toBe(false)
    })

    it('splits the cover of a service that binds it into the interior', () => {
        expect(cover_prints_split(make_blueprint({service_id: 'officeworks', booklet: false})))
            .toBe(true)
        expect(cover_prints_split(make_blueprint({service_id: 'vistaprint_au', booklet: false})))
            .toBe(true)
    })

    it('splits the cover of a service that wants its faces as separate pages', () => {
        const blueprint = make_blueprint({service_id: 'cooper_family', booklet: false,
            size_id: 'us_letter', binding_type: 'paperback_coil'})
        expect(cover_prints_split(blueprint)).toBe(true)
        // As a file of its own, not bound into the interior
        expect(cover_bound_in({...blueprint, cover: make_cover(null)})).toBe(false)
    })

    it('splits a custom-service cover only when asked', () => {
        const custom = make_blueprint({service_id: 'custom', cover_split: true, custom_spine: 5})
        expect(cover_prints_split(custom)).toBe(true)
        expect(cover_prints_split({...custom, cover_split: false})).toBe(false)
        // The choice belongs to the custom service alone
        expect(cover_prints_split({...custom, service_id: 'lulu'})).toBe(false)
    })

    // The faces are printed apart, so a spine the user set is dropped while they are, and comes
    // back when they aren't
    it('renders a split custom cover without its spine', () => {
        const custom = make_blueprint({service_id: 'custom', cover_split: true, custom_spine: 5})
        expect(cover_form_for_render(make_cover(null), custom, 100)['custom_spine']).toBe(0)
        expect(cover_form_for_render(make_cover(null), {...custom, cover_split: false}, 100)
            ['custom_spine']).toBe(5)
    })

})
