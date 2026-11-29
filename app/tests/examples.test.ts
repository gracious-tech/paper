
// Building an example design (examples.ts): which translations it's read in and in what order
// (the user's own leading, or an original-language edition's), its books in canonical order,
// home printing folding a booklet on the user's likely paper, its optional message page, the
// cover carrying the example's own title, and a picture example handed to the wizard as the
// draft that would make it. The cover preset, the wizard's build and design creation are
// stand-ins

import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest'

import {content, reset_content, set_translations} from './stubs/content'


// The cover preset, the wizard's build and the design it's saved as
const mocks = vi.hoisted(() => ({
    create_design: vi.fn(async () => 'design_new'),
    build_new_blueprint: vi.fn(async () => ({content: [{type: 'picture_story'}],
        cover: {preset: 'painted', title_custom: false, form: {}, bg_image: null}})),
    apply_title_lines: vi.fn(),
    // Records the form as it is when the spine is matched to the title
    match_spine_title: vi.fn((form:Record<string, unknown>) => ({...form})),
    // The image to show for each collection image (see fetch_shown_images), all of them by default
    shown: vi.fn((_collection:string, image_id:string):string|null => image_id),
}))

vi.mock('@/services/cover', () => ({
    seed_cover_preset: vi.fn((preset:string) => ({preset, title_custom: false, form: {},
        bg_image: null})),
    apply_title_lines: mocks.apply_title_lines,
    match_spine_title: mocks.match_spine_title,
}))
vi.mock('@/services/designs', () => ({create_design: mocks.create_design}))
vi.mock('@/services/stories', async importOriginal => ({
    ...await importOriginal<typeof import('@/services/stories')>(),
    fetch_shown_images: async () => mocks.shown,
    fetch_image_credits: async () => ({}),
}))
vi.mock('@/services/new_design', async importOriginal => ({
    ...await importOriginal<typeof import('@/services/new_design')>(),
    build_new_blueprint: mocks.build_new_blueprint,
}))


import {build_example_blueprint, create_example_design} from '@/services/examples'
import {translate} from '@/services/i18n'

import type {ContentCustom, CoverBgImage} from '@/services/types'
import type {ExampleDesign} from '@/services/example_designs'


// An example with the given extras over a plain home-printed one
function example(overrides:Partial<ExampleDesign> = {}):ExampleDesign{
    return {id: 'test', pages: 10, books: ['jhn', 'gen'], cover: 'pattern', diff: {},
        ...overrides}
}


// A message page, as create_example_design makes one
const MESSAGE = {type: 'custom', id: 'm1', name: 'Message', doc: {type: 'doc', content: []},
    position: 'middle'} as ContentCustom


beforeEach(() => {
    vi.clearAllMocks()
    mocks.shown.mockImplementation((_collection, image_id) => image_id)
    // Nothing remembered (the paper size guess reads it), since these tests run in node
    vi.stubGlobal('localStorage', {getItem: () => null, setItem: () => undefined})
    reset_content()
    set_translations(['eng_bsb', 'grc_sr', 'cmn_bibs'])
    // The Bible's books in canonical order, whatever order an example lists them in
    Object.assign(content.collection, {get_books: () =>
        ['gen', 'exo', 'mrk', 'jhn', '1jn'].map(id => ({id}))})
})


afterEach(() => {
    vi.unstubAllGlobals()
})


describe('build_example_blueprint', () => {

    it('lays its books out in canonical order, as whole books, after a contents page', async () => {
        const layout = async (overrides:Partial<ExampleDesign>) =>
            (await build_example_blueprint(example(overrides), {title: 'T', subtitle: 'S'}, null,
                'eng_bsb', 'en')).content.map(item => item.type === 'passage'
                    ? [item.book, item.start_chapter] : item.type)
        expect(await layout({diff: {service_id: 'lulu', size_id: 'a5'}}))
            .toEqual(['toc', ['gen', null], ['jhn', null]])
        // when printed professionally, as the wizard's designs are
        expect(await layout({})).toEqual([['gen', null], ['jhn', null]])
    })

    it('leads with the user\'s translation, then the example\'s own, never twice', async () => {
        const blueprint = await build_example_blueprint(example({trans: ['cmn_bibs', 'eng_bsb']}),
            {title: 'T', subtitle: 'S'}, null, 'eng_bsb', 'en')
        expect(blueprint.bibles).toEqual(['eng_bsb', 'cmn_bibs'])
    })

    it('leads with the example\'s translation for an original-language edition', async () => {
        const blueprint = await build_example_blueprint(example({trans: ['grc_sr'], trans_first: true}),
            {title: 'T', subtitle: 'S'}, null, 'eng_bsb', 'en')
        expect(blueprint.bibles).toEqual(['grc_sr', 'eng_bsb'])
    })

    it('folds a home-printed example into a booklet, and nothing printed elsewhere', async () => {
        expect((await build_example_blueprint(example(), {title: 'T', subtitle: 'S'}, null, 'eng_bsb', 'en')).booklet)
            .toBe(true)
        const pro = await build_example_blueprint(example({diff: {service_id: 'lulu', size_id: 'a5'}}),
            {title: 'T', subtitle: 'S'}, null, 'eng_bsb', 'en')
        expect(pro.booklet).toBe(false)
        // A professional trim the example names is kept as is
        expect(pro.size_id).toBe('a5')
    })

    it('opens with the message page when it has one', async () => {
        const blueprint = await build_example_blueprint(example({message: true}), {title: 'T', subtitle: 'S'}, MESSAGE,
            'eng_bsb', 'en')
        expect(blueprint.content[0]).toBe(MESSAGE)
        expect(blueprint.content.map(item => item.type))
            .toEqual(['custom', 'passage', 'passage'])
    })

    it('titles its cover with the example\'s own words, the design itself left unnamed', async () => {
        const blueprint = await build_example_blueprint(example({cover_bg_image: 'lion.jpg'}),
            {title: 'The Gospel', subtitle: 'of John'}, null, 'eng_bsb', 'en')
        expect(blueprint.cover!.title_custom).toBe(true)
        expect(blueprint.cover!.form['subtitle']).toBe('of John')
        expect(blueprint.cover!.bg_image).toEqual({kind: 'builtin', id: 'lion.jpg'})
        expect(blueprint.name).toBe('')
    })

    it('matches the spine title to the title once its own refinements are in', async () => {
        const blueprint = await build_example_blueprint(example({cover_overrides:
            {title1_weight: 300, title1_color: '#123456'}}), {title: 'T', subtitle: 'S'}, null,
            'eng_bsb', 'en')
        expect(mocks.match_spine_title).toHaveBeenCalledWith(blueprint.cover!.form)
        expect(mocks.match_spine_title.mock.results[0]!.value).toMatchObject(
            {title1_weight: 300, title1_color: '#123456'})
    })

    it('has the wizard make a picture story from the draft that would make it', async () => {
        const blueprint = await build_example_blueprint(example({books: [], cover: 'painted',
            pictures: {stories: ['mrk_4:35-41']}, diff: {service_id: 'lulu', size_id: 'executive',
                ink_type: 'color'}}), {title: 'Stories', subtitle: 'from Mark'}, null, 'eng_bsb', 'en')
        expect(mocks.build_new_blueprint).toHaveBeenCalledWith(expect.objectContaining({
            type: 'picture_story', stories: ['mrk_4:35-41'], title: 'Stories',
            subtitle: 'from Mark', bibles: ['eng_bsb'], service_id: 'lulu',
            size_id: 'executive', cover: 'painted'}), null, null)
        // The rest of its diff is what the wizard doesn't ask about
        expect(blueprint.ink_type).toBe('color')
        expect(blueprint.cover!.form['subtitle']).toBe('from Mark')
        expect(blueprint.cover!.title_custom).toBe(true)
    })

    it('reads a picture example in the English translation the wizard starts its type in',
            async () => {
        set_translations(['eng_bsb', 'eng_ev'])
        const expect_bibles = async (pictures:NonNullable<ExampleDesign['pictures']>,
                bibles:string[]) => {
            await build_example_blueprint(example({books: ['mrk'], pictures}),
                {title: 'T', subtitle: 'S'}, null, 'eng_bsb', 'en')
            expect(mocks.build_new_blueprint)
                .toHaveBeenLastCalledWith(expect.objectContaining({bibles}), null, null)
        }
        await expect_bibles({stories: ['mrk_2:1-12']}, ['eng_ev'])
        await expect_bibles({style: 'wildbible'}, ['eng_bsb'])
    })

    it('sets a title with a lead-in as a small line over a big one', async () => {
        const blueprint = await build_example_blueprint(example({books: [], cover: 'two_thirds',
            pictures: {stories: ['mrk_2:1-12']}}),
            {title: 'Through the Roof', title_lead: 'The Man Who Came', subtitle: null}, null,
            'eng_bsb', 'en')
        expect(mocks.build_new_blueprint).toHaveBeenCalledWith(expect.objectContaining({
            title: 'The Man Who Came Through the Roof', subtitle: null}), null, null)
        expect(mocks.apply_title_lines).toHaveBeenCalledWith(blueprint.cover!.form, [
            {text: 'The Man Who Came', small: true}, {text: 'Through the Roof'}])
    })

    describe('its cover picture', () => {

        // The URL of the picture the wizard is given for the cover of an example with the given
        // cover pictures, to place as it would one of its own
        const cover_url = async (overrides:Partial<ExampleDesign>) => {
            await build_example_blueprint(example({books: [], cover: 'full_front',
                pictures: {stories: ['mrk_11:1-11']}, ...overrides}),
                {title: 'T', subtitle: 'S'}, null, 'eng_bsb', 'en')
            const [, , photo] = mocks.build_new_blueprint.mock.lastCall as unknown as
                [unknown, unknown, CoverBgImage|null]
            return photo && photo.kind === 'url' ? photo.url : null
        }
        const picture = {collection: 'wildbible', image_id: 'mrk_11:19'}
        const no_god = {collection: 'wildbible', image_id: 'mrk_16:4'}

        it('is its own picture when that is shown', async () => {
            expect(await cover_url({cover_picture: picture, cover_picture_no_god: no_god}))
                .toContain('/wildbible/mrk_11:19/full.jpg')
        })

        it("is the picture's version without God in it, if it has one", async () => {
            mocks.shown.mockImplementation((_collection, image_id) => `${image_id}~2c`)
            expect(await cover_url({cover_picture: picture, cover_picture_no_god: no_god}))
                .toContain('/wildbible/mrk_11:19~2c/full.jpg')
        })

        it('is its stand-in when the picture is hidden', async () => {
            mocks.shown.mockImplementation(() => null)
            expect(await cover_url({cover_picture: picture, cover_picture_no_god: no_god}))
                .toContain('/wildbible/mrk_16:4/full.jpg')
        })

        it("is the wizard's pick when the picture is hidden with no stand-in", async () => {
            mocks.shown.mockImplementation(() => null)
            expect(await cover_url({cover_picture: picture})).toBeNull()
        })
    })

    // Its title in capitals, as the wizard prints an illustrated Bible's automatic one (a picture
    // story's stays as written, see above)
    it('has the wizard illustrate a picture-per-section example\'s books', async () => {
        await build_example_blueprint(example({books: ['jhn'], cover: 'full_front',
            pictures: {style: 'wildbible'}}), {title: 'John', subtitle: 'Illustrated'}, null, 'eng_bsb', 'en')
        expect(mocks.build_new_blueprint).toHaveBeenCalledWith(expect.objectContaining({
            type: 'illustrated', books: ['jhn'], illustration_style: 'wildbible',
            service_id: 'home', title: 'JOHN'}), null, null)
    })

})


describe('create_example_design', () => {

    it('creates the example read in a translation in the app\'s language', async () => {
        await expect(create_example_design('journal', translate)).resolves.toBe('design_new')
        const [blueprint] = mocks.create_design.mock.calls[0] as unknown as [
            {bibles:string[], content:{type:string}[]}]
        expect(blueprint.bibles).toEqual(['eng_bsb'])
        // The journal is a gift edition: it opens with a message page to personalise
        expect(blueprint.content[0]!.type).toBe('custom')
    })

})
