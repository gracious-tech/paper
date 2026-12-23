
import {describe, it, expect} from 'vitest'

import {build_schema, make_blank_form_values} from 'bookcover-core'

import {gen_copyright_typst, cover_typst_substitutions} from '../src/copyright.js'

import {make_blueprint} from './fixtures.js'

import type {EmbedFormState} from 'bookcover-core'
import type {Blueprint, ContentPassageImage, ImageCredit} from '../src/types.js'
import type {GetResourcesItem, RuntimeLicense} from '@gracious.tech/fetch-client'


type Restrictions = RuntimeLicense['restrictions']


// No restrictions at all — a public-domain translation
const FREE:Restrictions = {
    forbid_attributionless: false,
    forbid_commercial: false,
    forbid_derivatives: false,
    forbid_limitless: false,
    forbid_other: false,
}


// Build the resource metadata the copyright builder reads, with only the fields it touches
function make_resource(id:string, overrides:{restrictions?:Partial<Restrictions>,
        license_id?:string|null, license_name?:string, license_url?:string,
        name_local?:string, name_english?:string, attribution?:string, language?:string} = {})
        :GetResourcesItem {
    return {
        id,
        language: overrides.language ?? 'eng',
        name_local: overrides.name_local ?? 'Berean Standard Bible',
        name_english: overrides.name_english ?? 'Berean Standard Bible',
        attribution: overrides.attribution ?? 'BSB Committee',
        licenses: [{
            id: overrides.license_id === undefined ? 'cc0' : overrides.license_id,
            name: overrides.license_name ?? 'CC0',
            url: overrides.license_url ?? 'https://example.org/license',
            restrictions: {...FREE, ...overrides.restrictions},
        }],
    } as unknown as GetResourcesItem
}


const RESOURCES = {eng_bsb: make_resource('eng_bsb')}


describe('blanket statement', () => {

    it('allows modification when nothing forbids it', () => {
        const out = gen_copyright_typst(make_blueprint(), RESOURCES)
        expect(out).toContain('freely copied, modified, and translated')
    })

    it('downgrades to share-only when a translation forbids derivatives outright', () => {
        const resources = {eng_bsb: make_resource('eng_bsb',
            {restrictions: {forbid_derivatives: true}})}
        const out = gen_copyright_typst(make_blueprint(), resources)
        expect(out).toContain('freely copied and shared')
        expect(out).not.toContain('modified')
    })

    it('still allows modification under share-alike', () => {
        // Share-alike is a condition on modification, not a ban on it
        const resources = {eng_bsb: make_resource('eng_bsb',
            {restrictions: {forbid_derivatives: 'same-license'}})}
        const out = gen_copyright_typst(make_blueprint(), resources)
        expect(out).toContain('freely copied, modified, and translated')
    })

    it('makes no blanket claim when a translation needs permission', () => {
        const resources = {eng_bsb: make_resource('eng_bsb',
            {restrictions: {forbid_other: true}})}
        const out = gen_copyright_typst(make_blueprint(), resources)
        expect(out).not.toContain('freely copied')
    })

    it('makes no blanket claim when the creator reserves rights', () => {
        // public_domain off means the creator's own material forbids "other" uses, which is
        // enough on its own to drop the blanket statement
        const out = gen_copyright_typst(make_blueprint({public_domain: false}), RESOURCES)
        expect(out).not.toContain('freely copied')
    })

    it('limits to non-commercial purposes when a translation forbids commercial use', () => {
        const resources = {eng_bsb: make_resource('eng_bsb',
            {restrictions: {forbid_commercial: true}})}
        const out = gen_copyright_typst(make_blueprint(), resources)
        expect(out).toContain(
            'freely copied, modified, and translated for non-commercial purposes')
    })

    it('limits share-only to non-commercial purposes for a CC BY-NC-ND translation', () => {
        const resources = {eng_bsb: make_resource('eng_bsb',
            {restrictions: {forbid_commercial: true, forbid_derivatives: true}})}
        const out = gen_copyright_typst(make_blueprint(), resources)
        expect(out).toContain('freely copied and shared for non-commercial purposes')
    })

    it('leaves the statement unlimited with study notes, which allow commercial use', () => {
        const out = gen_copyright_typst(make_blueprint({notes: 'tyndale'}), RESOURCES)
        expect(out).toContain('freely copied, modified, and translated.')
        expect(out).not.toContain('non-commercial')
    })

    it('takes the strictest terms across two translations', () => {
        const resources = {
            eng_bsb: make_resource('eng_bsb'),
            xyz_str: make_resource('xyz_str', {restrictions: {forbid_derivatives: true}}),
        }
        const out = gen_copyright_typst(
            make_blueprint({bibles: ['eng_bsb', 'xyz_str']}), resources)
        expect(out).toContain('freely copied and shared')
    })
})


describe('attribution rows', () => {

    it('lists each translation with its name and attribution', () => {
        const out = gen_copyright_typst(make_blueprint(), RESOURCES)
        expect(out).toContain('Resources used:')
        expect(out).toContain('- Berean Standard Bible — BSB Committee (CC0)')
    })

    it('falls back to the English name when there is no local one', () => {
        const resources = {eng_bsb: make_resource('eng_bsb',
            {name_local: '', name_english: 'English Name'})}
        expect(gen_copyright_typst(make_blueprint(), resources)).toContain('English Name')
    })

    it('shows a license URL only for a license with no well-known id', () => {
        const known = gen_copyright_typst(make_blueprint(), RESOURCES)
        expect(known).not.toContain('https://example.org/license')

        const resources = {eng_bsb: make_resource('eng_bsb',
            {license_id: null, license_url: 'https://example.org/license'})}
        expect(gen_copyright_typst(make_blueprint(), resources))
            .toContain('https://example.org/license')
    })

    it('adds a study-notes row when notes are enabled', () => {
        const out = gen_copyright_typst(make_blueprint({notes: 'tyndale'}), RESOURCES)
        expect(out).toContain('Study notes — Tyndale House Publishers')
    })

    it('lists one row per selected translation', () => {
        const resources = {
            eng_bsb: make_resource('eng_bsb', {name_local: 'First'}),
            xyz_str: make_resource('xyz_str', {name_local: 'Second'}),
        }
        const out = gen_copyright_typst(
            make_blueprint({bibles: ['eng_bsb', 'xyz_str']}), resources)
        expect(out).toContain('First')
        expect(out).toContain('Second')
    })

    it('escapes Typst-significant characters in a translation name', () => {
        const resources = {eng_bsb: make_resource('eng_bsb', {name_local: 'Name #with $markup'})}
        const out = gen_copyright_typst(make_blueprint(), resources)
        expect(out).not.toContain('Name #with $markup')
        expect(out).toContain('\\#')
    })
})


// A collection's credit, as the app copies it from the image manifest
function make_credit(collection:string, overrides:Partial<ImageCredit> = {}):ImageCredit {
    return {collection, attribution: 'Sweet Publishing', license: 'cc-by-sa',
        license_name: 'CC BY-SA', ...overrides}
}


// An image from a collection (or the user's own, with no credit)
function make_image(credit?:ImageCredit,
        original:ContentPassageImage['original'] = null):ContentPassageImage {
    return {source: 'url', url: 'https://example.org/i.jpg', path: null, hash: null, original,
        ...(credit ? {credit} : {})}
}


// A blueprint whose content is one picture story with the given slide images
function story_blueprint(images:(ContentPassageImage|null)[],
        overrides:Partial<Blueprint> = {}):Blueprint {
    return make_blueprint({content: [{type: 'picture_story', id: 's', title: null,
        title_subtitle: '', title_icon: null, slides: images.map((image, index) => ({
            id: `slide${index}`, image, mode: 'passage', book: 'mrk', start_chapter: 1,
            start_verse: 1, end_chapter: 1, end_verse: 2, doc: {type: 'doc', content: []},
        }))}], ...overrides})
}


describe('image rows', () => {

    it('credits each collection once, however many of its images are used', () => {
        const credit = make_credit('sweetpub')
        const out = gen_copyright_typst(
            story_blueprint([make_image(credit), make_image(credit)]), RESOURCES)
        expect(out.split('Images — Sweet Publishing (CC BY-SA)')).toHaveLength(2)
    })

    it('credits collections across passages and stories, in order of first use', () => {
        const wild = make_credit('wildbible', {attribution: 'Wild Bible', license: 'custom-nc',
            license_name: 'Max7 non-commercial license'})
        const blue = story_blueprint([make_image(wild)])
        blue.content.unshift({type: 'passage', id: 'p', book: 'mrk', start_chapter: 1,
            start_verse: null, end_chapter: 1, end_verse: null, title: null, title_subtitle: '',
            title_icon: null, image: make_image(make_credit('sweetpub'))})
        const out = gen_copyright_typst(blue, RESOURCES)
        const sweet_at = out.indexOf('Images — Sweet Publishing (CC BY-SA)')
        const wild_at = out.indexOf('Images — Wild Bible (Max7 non-commercial license)')
        expect(sweet_at).toBeGreaterThan(-1)
        expect(wild_at).toBeGreaterThan(sweet_at)
    })

    it('never prints a licence URL for an image row', () => {
        const out = gen_copyright_typst(story_blueprint([make_image(make_credit('wildbible',
            {license: 'custom-nc', license_name: 'Max7 non-commercial license'}))]), RESOURCES)
        expect(out).not.toContain('max7.org')
        expect(out).not.toContain('#linebreak()')
    })

    it('credits a masked copy by its original when it lacks a credit of its own', () => {
        const original = {source: 'url' as const, url: 'https://example.org/i.jpg', path: null,
            hash: null, credit: make_credit('sweetpub')}
        const out = gen_copyright_typst(story_blueprint([make_image(undefined, original)]),
            RESOURCES)
        expect(out).toContain('Images — Sweet Publishing')
    })

    it('credits a collection image used as the cover\'s background, ahead of the content', () => {
        const blue = story_blueprint([make_image(make_credit('sweetpub'))], {cover: {form: {},
            font_families: [], title_custom: false, bg_image: {kind: 'url', url: 'x',
                credit: make_credit('wildbible', {attribution: 'Wild Bible'})}}})
        const out = gen_copyright_typst(blue, RESOURCES)
        expect(out.indexOf('Images — Wild Bible')).toBeGreaterThan(-1)
        expect(out.indexOf('Images — Wild Bible'))
            .toBeLessThan(out.indexOf('Images — Sweet Publishing'))
    })

    it('adds nothing for images without a credit (uploads, other URLs)', () => {
        const out = gen_copyright_typst(story_blueprint([make_image(), null]), RESOURCES)
        expect(out).not.toContain('Images —')
    })

    it('downgrades to share-only for a no-derivatives collection', () => {
        const out = gen_copyright_typst(story_blueprint([make_image(make_credit('x',
            {license: 'cc-by-nd', license_name: 'CC BY-ND'}))]), RESOURCES)
        expect(out).toContain('freely copied and shared')
    })

    it('keeps the modify statement under share-alike, limited by a non-commercial collection', () => {
        const out = gen_copyright_typst(story_blueprint([
            make_image(make_credit('sweetpub')),
            make_image(make_credit('wildbible', {license: 'custom-nc'})),
        ]), RESOURCES)
        expect(out).toContain(
            'freely copied, modified, and translated for non-commercial purposes')
    })

    it('limits share-only to non-commercial for a CC BY-NC-ND collection', () => {
        const out = gen_copyright_typst(story_blueprint([make_image(make_credit('x',
            {license: 'cc-by-nc-nd', license_name: 'CC BY-NC-ND'}))]), RESOURCES)
        expect(out).toContain('freely copied and shared for non-commercial purposes')
    })

    it('leaves the statement unlimited for a collection allowing commercial use', () => {
        const out = gen_copyright_typst(story_blueprint([make_image(make_credit('sweetpub'))]),
            RESOURCES)
        expect(out).not.toContain('non-commercial')
    })

    it('escapes Typst-significant characters in an attribution', () => {
        const out = gen_copyright_typst(story_blueprint([make_image(make_credit('x',
            {attribution: 'Studio #1 $'}))]), RESOURCES)
        expect(out).not.toContain('Studio #1 $')
    })
})


describe('creator material', () => {

    it('adds the public-domain dedication when opted in', () => {
        expect(gen_copyright_typst(make_blueprint(), RESOURCES))
            .toContain('dedicated to the public domain')
    })

    it('omits the dedication when rights are reserved', () => {
        expect(gen_copyright_typst(make_blueprint({public_domain: false}), RESOURCES))
            .not.toContain('dedicated to the public domain')
    })
})


describe('app and design links', () => {

    it('adds the "Created with" line when app_link is on', () => {
        const out = gen_copyright_typst(make_blueprint(), RESOURCES)
        expect(out).toContain('Created with')
        expect(out).toContain('https://paper.bible')
    })

    it('omits it when app_link is off', () => {
        expect(gen_copyright_typst(make_blueprint({app_link: false}), RESOURCES))
            .not.toContain('Created with')
    })

    it('adds a QR code and link when design_link is on and a url is given', () => {
        const out = gen_copyright_typst(make_blueprint(), RESOURCES,
            'https://paper.bible/designs/d1/v1')
        expect(out).toContain('Customize and print this yourself')
        expect(out).toContain('curve.move(')
        expect(out).toContain('link("https://paper.bible/designs/d1/v1")')
    })

    it('shows the url without its scheme but links to the full one', () => {
        const out = gen_copyright_typst(make_blueprint(), RESOURCES,
            'https://paper.bible/designs/d1/v1')
        expect(out).toContain('[paper.bible/designs/d1/v1]')
    })

    it('omits the QR block when design_link is off', () => {
        const out = gen_copyright_typst(make_blueprint({design_link: false}), RESOURCES,
            'https://paper.bible/designs/d1/v1')
        expect(out).not.toContain('Customize and print this yourself')
        expect(out).not.toContain('curve.move(')
    })

    it('omits the QR block when no url is supplied', () => {
        expect(gen_copyright_typst(make_blueprint(), RESOURCES))
            .not.toContain('Customize and print this yourself')
    })
})


describe('block structure', () => {

    it('scopes its paragraph overrides to a content block', () => {
        const out = gen_copyright_typst(make_blueprint(), RESOURCES)
        expect(out.startsWith('#[')).toBe(true)
        expect(out.trimEnd().endsWith('];')).toBe(true)
        expect(out).toContain('#set par(first-line-indent: 0em')
    })

    it('renders with no translations selected at all', () => {
        const out = gen_copyright_typst(make_blueprint({bibles: [] as unknown as [string]}), {})
        expect(out).toContain('Resources used:')
    })
})


describe('cover substitutions', () => {

    // Bookcover's schema for a cover whose blurb is the given paragraph content
    function blurb_with(...content:Record<string, unknown>[]):string {
        const form = make_blank_form_values() as unknown as Record<string, unknown>
        form['blurb'] = {type: 'doc', content: [{type: 'paragraph', content}]}
        const typst_substitutions = cover_typst_substitutions(make_blueprint(), RESOURCES)
        return build_schema(form as unknown as EmbedFormState, [],
            {typst_substitutions})['blurb'] as string
    }

    it('has bookcover put the statement in place of the marker', () => {
        const blurb = blurb_with({type: 'text', text: 'AUTO-COPYRIGHT'})
        expect(blurb).toContain(gen_copyright_typst(make_blueprint(), RESOURCES, undefined, true))
        expect(blurb).not.toContain('COPYRIGHT')
    })

    it('spaces lines relative to the blurb on a cover, and by a fixed amount inside', () => {
        const relative = 'leading: par.leading * 1.5, spacing: par.leading * 1.5'
        const cover = cover_typst_substitutions(make_blueprint(), RESOURCES)['AUTO-COPYRIGHT']!
        expect(cover).toMatch(/^#context \[/)
        expect(cover).toContain(relative)
        expect(gen_copyright_typst(make_blueprint(), RESOURCES))
            .toContain('leading: 1.5em, spacing: 1.5em')
    })

    it('replaces a marker inside styled text', () => {
        const blurb = blurb_with({type: 'text', text: 'See AUTO-COPYRIGHT below',
            marks: [{type: 'bold'}]})
        expect(blurb).toContain('Resources used:')
        expect(blurb).not.toContain('COPYRIGHT')
    })
})


describe('language', () => {

    // Worded in the primary translation's language — the language the book itself is in

    it('prints in the primary translation\'s language', () => {
        const resources = {vie_bd2011: make_resource('vie_bd2011', {language: 'vie'})}
        const out = gen_copyright_typst(make_blueprint({bibles: ['vie_bd2011']}), resources)
        expect(out).toContain('Tài liệu đã sử dụng:')
        expect(out).not.toContain('Resources used:')
    })

    it('keeps the link markup inside a translated "Created with" line', () => {
        const resources = {vie_bd2011: make_resource('vie_bd2011', {language: 'vie'})}
        const out = gen_copyright_typst(make_blueprint({bibles: ['vie_bd2011'], app_link: true}),
            resources)
        expect(out).toContain('Được tạo bằng #link("https://paper.bible")[/paper.bible/];')
    })

    it('falls back to English for a language with no translation', () => {
        const resources = {xyz_test: make_resource('xyz_test', {language: 'xyz'})}
        const out = gen_copyright_typst(make_blueprint({bibles: ['xyz_test']}), resources)
        expect(out).toContain('Resources used:')
    })

    it('lays the block out in the direction of the language it\'s worded in', () => {
        // Arabic + English is an LTR book, but its copyright block is in Arabic
        const resources = {
            arb_test: make_resource('arb_test', {language: 'arb'}),
            eng_bsb: make_resource('eng_bsb'),
        }
        const out = gen_copyright_typst(make_blueprint({bibles: ['arb_test', 'eng_bsb']}),
            resources)
        expect(out.startsWith('#[\n#set text(dir: rtl)\n')).toBe(true)
        // A language with no strings of its own prints English, so runs LTR
        const fallback = gen_copyright_typst(make_blueprint({bibles: ['xyz_test']}),
            {xyz_test: make_resource('xyz_test', {language: 'xyz'})})
        expect(fallback.startsWith('#[\n#set text(dir: ltr)\n')).toBe(true)
    })

    it('follows the primary translation, not the second', () => {
        const resources = {
            eng_bsb: make_resource('eng_bsb'),
            vie_bd2011: make_resource('vie_bd2011', {language: 'vie'}),
        }
        const out = gen_copyright_typst(make_blueprint({bibles: ['eng_bsb', 'vie_bd2011']}),
            resources)
        expect(out).toContain('Resources used:')
    })
})
