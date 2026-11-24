// Covers on the main thread (cover.ts): the worker client that renders them (one init, matched
// replies, diagnostic errors, a crash failing everything in flight), the bounded render cache that
// lets book-only edits reuse a cover, loading and uploading backgrounds, the presets a new cover
// is seeded from, and the snapshot a version freezes. The worker, Storage and the network are
// stand-ins, so what's asserted is what gets posted, fetched, stored and returned

import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest'
import {make_blank_form_values, list_vector_backgrounds, TRACKING_OPTIONS} from 'bookcover-core'
import {books_ordered} from '@gracious.tech/fetch-client'
import {COPYRIGHT_MARKER, COVER_TITLE_KEY} from 'paper-bible-typst'

import {make_blueprint} from './helpers/blueprint'

import type {CustomFont} from 'typst-fonts'
import type {Blueprint, CoverConfig} from '@/services/types'


// Storage: objects by path, every upload, and every download
const objects = vi.hoisted(() => new Map<string, Uint8Array>())
const storage = vi.hoisted(() => ({
    uploadBytes: vi.fn(async (path:string, bytes:Uint8Array, _meta:{contentType:string}) => {
        objects.set(path, bytes)
    }),
    getBytes: vi.fn(async (path:string) => {
        const bytes = objects.get(path)
        if (!bytes){
            throw new Error(`storage/object-not-found: ${path}`)
        }
        return bytes.buffer
    }),
}))
vi.mock('firebase/storage', () => ({ref: (_storage:unknown, path:string) => path, ...storage}))
vi.mock('@/services/firebase', () => ({firebase_storage: {}}))
vi.mock('@/services/typst', () => ({ASSETS_PREFIX: 'https://assets.test/'}))
vi.mock('@/services/compile_mode', () => ({track_browser_compile: (work:Promise<unknown>) => work}))

// The open design's uploaded fonts (the real module syncs them from Firestore)
const custom_fonts = vi.hoisted(() => [] as CustomFont[])
vi.mock('@/services/custom_fonts', () => ({custom_fonts}))


// The cover worker: every message posted to it, answered by `reply` unless a test answers itself
interface Posted {
    id:number
    action:string
    [key:string]:unknown
}
let posted:Posted[] = []
let workers:FakeWorker[] = []
let reply:((message:Posted) => unknown)|null = null

class FakeWorker {
    onmessage:((event:{data:unknown}) => void)|null = null
    onerror:((event:{message:string, preventDefault:() => void}) => void)|null = null
    terminated = false
    constructor(){
        workers.push(this)
    }
    terminate(){
        this.terminated = true
    }
    postMessage(message:Posted){
        posted.push(message)
        const answer = reply?.(message)
        if (answer !== undefined){
            queueMicrotask(() => this.onmessage?.({data: answer}))
        }
    }
    // Answer a request as the worker would
    respond(data:object){
        this.onmessage?.({data})
    }
}


// A worker's error event, as onerror gets it. Handling one means cancelling it, or the browser
// passes the crash on to the page's own error listeners as well
function crash_event(message:string){
    return {message, preventDefault: vi.fn()}
}


// A successful render result, telling apart which request produced it
function render_result(message:Posted){
    return {id: message.id, ok: true, result: message.action === 'init' ? null
        : {data: `cover#${message.id}`, front: `front#${message.id}`, back: 'back'}}
}


// The network: background images by url
const fetched:string[] = []
function stub_fetch(responses:Record<string, Uint8Array<ArrayBuffer>|number> = {}):void{
    vi.stubGlobal('fetch', vi.fn(async (url:string) => {
        fetched.push(url)
        const answer = responses[url] ?? JPEG
        return typeof answer === 'number' ? new Response('', {status: answer})
            : new Response(answer)
    }))
}

// Leading bytes of each format, as the type sniffing reads them
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50])


// A fresh copy of the module, so its worker, render cache and background cache start empty. The
// content stub is fresh too, so it's given the default design's translation here, for the
// copyright statement a cover's blurb resolves
async function load(){
    vi.resetModules()
    const {content} = await import('@/services/content')
    content.translations = {eng_bsb: {id: 'eng_bsb', language: 'eng',
        name_local: 'Berean Standard Bible', name_english: 'Berean Standard Bible',
        attribution: 'BSB Committee', licenses: [{id: 'cc0', name: 'CC0',
            url: 'https://example.org/license', restrictions: {forbid_attributionless: false,
                forbid_limitless: false, forbid_commercial: false, forbid_derivatives: false,
                forbid_other: false}}]}} as unknown as typeof content.translations
    return await import('@/services/cover')
}

// A design with a cover, from the module's own preset so the form is a real one
async function design_with_cover(cover:Partial<CoverConfig> = {},
        overrides:Partial<Blueprint> = {}):Promise<Blueprint>{
    const {seed_cover_preset} = await load_cached()
    const blueprint = make_blueprint({name: 'Psalms', ...overrides})
    return {...blueprint, cover: {...seed_cover_preset('icon', blueprint), ...cover}}
}

// The module copy the current test loaded (presets need no fresh state of their own)
let module_copy:Awaited<ReturnType<typeof load>>|null = null
async function load_cached(){
    module_copy ??= await load()
    return module_copy
}


beforeEach(async () => {
    posted = []
    workers = []
    reply = render_result
    fetched.length = 0
    objects.clear()
    custom_fonts.length = 0
    vi.clearAllMocks()
    vi.stubGlobal('Worker', FakeWorker)
    stub_fetch()
    module_copy = await load()
})

afterEach(() => {
    vi.unstubAllGlobals()
})


describe('rendering through the worker', () => {

    // The worker starts once, pointed at the shared assets, and is reused after that
    it('starts one worker, initialised with the assets prefix, for every render', async () => {
        const cover = await load_cached()
        const blueprint = await design_with_cover()
        expect(await cover.render_cover_pdf(blueprint, 100, 'final')).toBe('cover#1')
        await cover.render_cover_pdf(blueprint, 200, 'final')
        expect(workers).toHaveLength(1)
        expect(posted.map(message => message.action)).toEqual(['init', 'generate', 'generate'])
        expect(posted[0]).toMatchObject({action: 'init', assets_prefix: 'https://assets.test/'})
    })

    // Book-only edits reuse the render; anything the cover shows renders again
    it('reuses a render whose inputs are unchanged', async () => {
        const cover = await load_cached()
        const blueprint = await design_with_cover()
        const first = await cover.render_cover_pdf(blueprint, 100, 'final')
        expect(await cover.render_cover_pdf({...blueprint, content: []}, 100, 'final'))
            .toBe(first)
        // A different spine (page count) or quality is a different cover
        await cover.render_cover_pdf(blueprint, 300, 'final')
        await cover.render_cover_pdf(blueprint, 100, 'preview')
        expect(posted.filter(message => message.action === 'generate')).toHaveLength(3)
    })

    // Home printing without a booklet gets its PDF as separate front and back pages
    it('asks for a split PDF only when the cover prints as separate pages', async () => {
        const cover = await load_cached()
        const split = await design_with_cover({}, {service_id: 'home', booklet: false})
        await cover.render_cover_pdf(split, 100, 'final')
        await cover.render_cover_pdf({...split, booklet: true}, 100, 'final')
        await cover.render_cover_panels(split, 100)
        const generates = posted.filter(message => message.action === 'generate')
        expect(generates.map(message => message['split_pages'])).toEqual([true, undefined,
            undefined])
    })

    // Bounded: once more covers than it holds have rendered, the oldest renders again
    it('forgets the oldest render once more than six are held', async () => {
        const cover = await load_cached()
        const blueprint = await design_with_cover()
        for (const pages of [10, 20, 30, 40, 50, 60, 70]){
            await cover.render_cover_pdf(blueprint, pages, 'final')
        }
        const generates = () => posted.filter(message => message.action === 'generate').length
        expect(generates()).toBe(7)
        // The newest six are still held, the first isn't
        await cover.render_cover_pdf(blueprint, 70, 'final')
        expect(generates()).toBe(7)
        await cover.render_cover_pdf(blueprint, 10, 'final')
        expect(generates()).toBe(8)
    })

    // What a render hands the worker: plain data, a builtin by its id, preview caps for previews
    it('sends a builtin background by id, at the copy the quality calls for', async () => {
        const cover = await load_cached()
        const blueprint = await design_with_cover({bg_image: {kind: 'builtin', id: 'hills.jpg'}})
        await cover.render_cover_pdf(blueprint, 100, 'preview')
        await cover.render_cover_pdf(blueprint, 100, 'final')
        const [preview, final] = posted.filter(message => message.action === 'generate')
        expect(preview).toMatchObject({image_builtin: 'hills.jpg', image_max_dpi: 192,
            format: 'pdf', image: {type: 'image/jpeg', key: 'preview:builtin:hills.jpg'}})
        expect(final!['image_max_dpi']).toBeUndefined()
        expect(fetched).toEqual([
            'https://assets.test/backgrounds/previews_2700/hills.jpg',
            'https://assets.test/backgrounds/hills.jpg',
        ])
    })

    // The default blurb's copyright marker is resolved here, where the licensing is known
    it('resolves the blurb\'s copyright marker into substitutions for the worker', async () => {
        const cover = await load_cached()
        const blueprint = await design_with_cover()
        expect(JSON.stringify(blueprint.cover!.form['blurb'])).toContain(COPYRIGHT_MARKER)
        await cover.render_cover_pdf(blueprint, 100, 'final', undefined, 'https://paper.bible/v/x')
        expect(posted[1]!['typst_substitutions']).toBeDefined()

        // A blurb without the marker sends none
        const plain = await design_with_cover()
        plain.cover!.form['blurb'] = {type: 'doc', content: []}
        await cover.render_cover_pdf(plain, 100, 'final')
        expect(posted[2]!['typst_substitutions']).toBeUndefined()
    })

    // Font bytes are expensive to post, so they only go when the set changes
    it('posts the cover\'s custom fonts only when the set changes', async () => {
        const cover = await load_cached()
        const fonts_a = [{family: 'Mine', style: 'serif', files: [new Uint8Array([1])]}]
        const fonts_b = [{family: 'Mine', style: 'serif', files: [new Uint8Array([2])]}]
        const blueprint = await design_with_cover({font_families: ['Mine']})
        await cover.render_cover_pdf(blueprint, 100, 'final', fonts_a as CustomFont[])
        await cover.render_cover_pdf(blueprint, 200, 'final', fonts_a as CustomFont[])
        // Same family name, different bytes: a different set
        await cover.render_cover_pdf(blueprint, 300, 'final', fonts_b as CustomFont[])
        const generates = posted.filter(message => message.action === 'generate')
        expect(generates.map(message => 'fonts' in message)).toEqual([true, false, true])
        expect(generates[0]!['fonts_key']).not.toBe(generates[2]!['fonts_key'])
        // Only the families the cover uses go at all
        const unused = [{family: 'Other', style: 'serif', files: [new Uint8Array([3])]}]
        await cover.render_cover_pdf(blueprint, 400, 'final', unused as CustomFont[])
        expect(posted.at(-1)!['fonts']).toEqual([])
    })

    // Asking for a cover the design doesn't have is a programming error
    it('refuses to render a design without a cover', async () => {
        const cover = await load_cached()
        await expect(cover.render_cover_pdf(make_blueprint(), 100, 'final'))
            .rejects.toThrow('without a cover')
    })

    // The panels come back separately, for the preview and the 3D picture
    it('renders the panels as SVG at preview quality', async () => {
        const cover = await load_cached()
        const panels = await cover.render_cover_panels(await design_with_cover(), 100)
        expect(panels).toEqual({wraparound: 'cover#1', front: 'front#1', back: 'back'})
        expect(posted[1]).toMatchObject({format: 'svg', image_max_dpi: 192})
    })

    // A failed render names where it was in the worker's life, with the worker's own stack
    it('fails with the worker\'s error, its stack, and the call\'s place', async () => {
        const cover = await load_cached()
        reply = message => message.action === 'init' ? render_result(message)
            : {id: message.id, ok: false, error: 'out of memory', stack: 'at render (worker.js)'}
        const error = await cover.render_cover_pdf(await design_with_cover(), 100, 'final')
            .catch((thrown:Error) => thrown)
        expect((error as Error).message)
            .toMatch(/^out of memory \(cover worker: action=generate, call=#1, age=\d+s\)$/)
        expect((error as Error).stack).toContain('Worker stack:\nat render (worker.js)')
    })

    // A reply for no request in flight (one already settled) is ignored
    it('ignores a reply to no request', async () => {
        const cover = await load_cached()
        await cover.render_cover_pdf(await design_with_cover(), 100, 'final')
        expect(() => workers[0]!.respond({id: 99, ok: true, result: null})).not.toThrow()
    })

    // The worker script itself crashing fails everything in flight, since nothing will answer
    it('fails every render in flight when the worker crashes', async () => {
        const cover = await load_cached()
        reply = message => message.action === 'init' ? render_result(message) : undefined
        const blueprint = await design_with_cover()
        const first = cover.render_cover_pdf(blueprint, 100, 'final')
        const second = cover.render_cover_pdf(blueprint, 200, 'final')
        await vi.waitFor(() => expect(posted).toHaveLength(3))
        const crash = crash_event('')
        workers[0]!.onerror!(crash)
        expect(crash.preventDefault).toHaveBeenCalled()
        await expect(first).rejects.toThrow(/^Cover worker failed \(cover worker: action=worker crash/)
        await expect(second).rejects.toThrow('Cover worker failed')
    })

    // A worker that crashed would never answer again, so the next render gets a fresh one, which
    // is sent the fonts again too
    it('renders on a fresh worker after a crash', async () => {
        const cover = await load_cached()
        reply = message => message.action === 'init' ? render_result(message) : undefined
        custom_fonts.push({family: 'Upload', style: 'serif', files: [new Uint8Array([1])]})
        const blueprint = await design_with_cover()
        const first = cover.render_cover_pdf(blueprint, 100, 'final')
        await vi.waitFor(() => expect(posted).toHaveLength(2))
        workers[0]!.onerror!(crash_event(''))
        await expect(first).rejects.toThrow('Cover worker failed')

        reply = render_result
        expect(await cover.render_cover_pdf(blueprint, 100, 'final')).toBe('cover#1')
        expect(workers).toHaveLength(2)
        expect(workers[0]!.terminated).toBe(true)
        expect(posted.slice(2).map(message => message.action)).toEqual(['init', 'generate'])
        expect(posted.at(-1)).toHaveProperty('fonts')
    })

    // A render whose worker crashes while it waits on its background's download would otherwise
    // post to the dead worker, which never answers
    it('fails a render whose worker crashed while its background downloaded', async () => {
        const cover = await load_cached()
        reply = render_result
        objects.set('design_assets/d1/abc.jpg', WEBP)
        let release:() => void = () => {}
        storage.getBytes.mockImplementationOnce(async (path:string) => {
            await new Promise<void>(resolve => { release = resolve })
            return objects.get(path)!.buffer
        })
        const blueprint = await design_with_cover(
            {bg_image: {kind: 'custom', path: 'design_assets/d1/abc.jpg', hash: 'abc'}})
        const rendered = cover.render_cover_pdf(blueprint, 100, 'final')
        await vi.waitFor(() => expect(storage.getBytes).toHaveBeenCalled())
        workers[0]!.onerror!(crash_event('Uncaught RuntimeError: unreachable'))
        release()
        await expect(rendered).rejects.toThrow(
            /^Uncaught RuntimeError: unreachable \(cover worker: action=generate/)
        expect(posted.map(message => message.action)).toEqual(['init'])
    })

    // One bad start used to be handed back to every render for the rest of the session
    it('starts again after a worker that failed to start', async () => {
        const cover = await load_cached()
        reply = message => message.action === 'init' ? undefined : render_result(message)
        const blueprint = await design_with_cover()
        const first = cover.render_cover_pdf(blueprint, 100, 'final')
        await vi.waitFor(() => expect(posted).toHaveLength(1))
        workers[0]!.onerror!(crash_event(''))
        await expect(first).rejects.toThrow('action=worker crash, call=#0')

        reply = render_result
        expect(await cover.render_cover_pdf(blueprint, 100, 'final')).toBe('cover#1')
        expect(workers).toHaveLength(2)
    })

})


describe('backgrounds', () => {

    // A custom background comes from Storage, once, typed by its bytes rather than its name
    it('loads a custom background once, typed by what its bytes are', async () => {
        const cover = await load_cached()
        objects.set('design_assets/d1/abc.jpg', WEBP)
        const config = {bg_image: {kind: 'custom', path: 'design_assets/d1/abc.jpg', hash: 'abc'}}
        const first = await cover.load_cover_bg(config as CoverConfig, 'final')
        await cover.load_cover_bg(config as CoverConfig, 'preview')
        expect(first).toEqual({data: WEBP, type: 'image/webp'})
        // One hash, one download, whichever copy is asked for
        expect(storage.getBytes).toHaveBeenCalledOnce()
    })

    // A collection image previews from its small copy and prints from its full one
    it('loads a collection background\'s small copy to preview, its full one for print',
            async () => {
        const cover = await load_cached()
        const config = {bg_image: {kind: 'url', url: 'https://images.test/w/a/full.jpg',
            preview_url: 'https://images.test/w/a/decent.jpg'}} as CoverConfig
        fetched.length = 0
        await cover.load_cover_bg(config, 'preview')
        await cover.load_cover_bg(config, 'final')
        expect(fetched).toEqual(['https://images.test/w/a/decent.jpg',
            'https://images.test/w/a/full.jpg'])
        // Without a small copy, previews use the full one
        fetched.length = 0
        const bare = {bg_image: {kind: 'url', url: 'https://images.test/w/b/full.jpg'}}
        await cover.load_cover_bg(bare as CoverConfig, 'preview')
        expect(fetched).toEqual(['https://images.test/w/b/full.jpg'])
    })

    // No background, nothing to load
    it('loads nothing for a cover without a background', async () => {
        const cover = await load_cached()
        expect(await cover.load_cover_bg({bg_image: null} as CoverConfig, 'final')).toBe(null)
    })

    // A failed download isn't remembered, so the next render tries again
    it('downloads a background again after a failure', async () => {
        const cover = await load_cached()
        const config = {bg_image: {kind: 'builtin', id: 'gone.jpg'}} as CoverConfig
        stub_fetch({'https://assets.test/backgrounds/gone.jpg': 404})
        await expect(cover.load_cover_bg(config, 'final')).rejects.toThrow(/404/)
        stub_fetch()
        expect((await cover.load_cover_bg(config, 'final'))!.type).toBe('image/jpeg')
    })

    // An upload lands under the design, named by its hash and real type, and is then held
    it('uploads a background under the design by its hash and real type', async () => {
        const cover = await load_cached()
        const {path, hash} = await cover.upload_cover_bg('d1', PNG, 'image/jpeg')
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        expect(path).toBe(`design_assets/d1/${hash}.png`)
        expect(storage.uploadBytes).toHaveBeenCalledWith(path, PNG, {contentType: 'image/png'})

        // The bytes are in hand already, so rendering with it downloads nothing
        await cover.load_cover_bg({bg_image: {kind: 'custom', path, hash}} as CoverConfig, 'final')
        expect(storage.getBytes).not.toHaveBeenCalled()
    })

    // An unrecognised upload keeps the browser's label, defaulting to jpg for the name
    it('keeps the browser\'s type for bytes it can\'t recognise', async () => {
        const cover = await load_cached()
        const bytes = new Uint8Array([1, 2, 3])
        expect((await cover.upload_cover_bg('d1', bytes, 'image/gif')).path).toMatch(/\.jpg$/)
        expect(storage.uploadBytes.mock.calls[0]![2]).toEqual({contentType: 'image/gif'})
    })

    // A suggested background is handed to the widget as the File its own upload would make
    it('hands a suggested background over as a File named by its basename', async () => {
        const cover = await load_cached()
        objects.set('design_assets/other/f00d.jpg', PNG)
        const file = await cover.load_bg_suggestion('design_assets/other/f00d.jpg')
        expect(file.name).toBe('f00d.jpg')
        expect(file.type).toBe('image/png')
        expect(new Uint8Array(await file.arrayBuffer())).toEqual(PNG)
    })

    // A version's background moved back into a live design, typed by its extension
    it('plans moving a version\'s background back into a design', async () => {
        const cover = await load_cached()
        expect(cover.plan_cover_bg_into_design('version_assets/d1/abc.webp', 'd2')).toEqual({
            path: 'design_assets/d2/abc.webp',
            copy: {from: 'version_assets/d1/abc.webp', to: 'design_assets/d2/abc.webp',
                content_type: 'image/webp'},
        })
    })

    // The wizard's cards use bookcover's small copies
    it('points at bookcover\'s 800px copy of a builtin', async () => {
        const cover = await load_cached()
        expect(cover.builtin_bg_800_url('hills.jpg'))
            .toBe('https://assets.test/backgrounds/previews_800/hills.jpg')
    })

})


describe('presets', () => {

    // The default title follows the design, and the blurb carries the copyright marker
    it('seeds a first cover with the design\'s title and the copyright marker', async () => {
        const cover = await load_cached()
        const form = cover.default_cover_preset(make_blueprint({name: 'Psalms'}))
        expect(form[COVER_TITLE_KEY]).toBe('Psalms')
        expect(JSON.stringify(form['blurb'])).toContain(COPYRIGHT_MARKER)
        expect(form['title_margin_top']).toBe(8)
        expect(form['bg_image']).toBeUndefined()
    })

    // Home printers can't reach the edge, so their covers get a matte and wider margins
    it('gives home-printed covers a white margin and wider panels', async () => {
        const cover = await load_cached()
        const form = cover.default_cover_preset(make_blueprint({service_id: 'home'}))
        expect([form['home_print_margin'], form['margin_front'], form['margin_back']])
            .toEqual([true, 10, 7])
    })

    // A narrow book's back panel needs a tighter margin to fit its blurb (not folded, so the
    // trim is the page)
    it('tightens the back margin on a narrow book', async () => {
        const cover = await load_cached()
        const narrow = cover.default_cover_preset(make_blueprint({service_id: 'custom',
            booklet: false, size_id: '', custom_unit: 'inch', custom_trim_width: 5,
            custom_trim_height: 8}))
        expect(narrow['home_print_margin']).toBe(false)
        expect(narrow['margin_back']).toBe(3)
        const wide = cover.default_cover_preset(make_blueprint({service_id: 'custom',
            booklet: false, size_id: '', custom_unit: 'inch', custom_trim_width: 6,
            custom_trim_height: 9}))
        // A wide one keeps bookcover's own default
        expect(wide['margin_back']).toBe(make_blank_form_values()['margin_back'])
        expect(wide['margin_back']).not.toBe(3)
    })

    // Each wizard style: a tinted vector, an icon on a pattern, a book-themed photo, or a black
    // icon and frame on white
    it('seeds each wizard style', async () => {
        const cover = await load_cached()
        const blueprint = make_blueprint({content: [{type: 'passage', id: 'p1', book: 'gen',
            start_chapter: 1, start_verse: null, end_chapter: 1, end_verse: null} as never]})
        const pattern = cover.seed_cover_preset('pattern', blueprint)
        expect(pattern.form['bg_vector_id']).toBe('big-leaves')
        expect(pattern.form['bg_color_gradient']).toBe(true)
        expect(pattern.bg_image).toBe(null)
        const icon = cover.seed_cover_preset('icon', blueprint)
        expect(icon.form['icon_id']).toBeTruthy()
        expect(icon.form['pattern_id']).toBe('border:fret')
        expect(icon.form['title1_color']).toBeTruthy()
        // The icon's colour is left for bookcover to derive from the background
        expect(icon.form['icon_color']).toBe(null)
        expect(icon.form['pattern_color']).toBe(icon.form['title1_color'])
        expect(icon.form['bg_color_gradient']).toBe(true)
        expect(icon.form['icon_size']).toBe(1)
        expect(icon.form['icon_margin_top']).toBe(20)
        // The spine title in the front title's weight, letter-spacing and colour, automatic where
        // the title is
        for (const seeded of [pattern, icon]){
            expect(seeded.form['spine_title_weight']).toBe(400)
            expect(seeded.form['spine_title_tracking']).toBe(TRACKING_OPTIONS.wider)
            expect(seeded.form['spine_title_color']).toBe(seeded.form['title1_color'])
        }
        const photo = cover.seed_cover_preset('photo', blueprint)
        expect(photo.form['spine_title_weight']).toBe(400)
        expect(photo.form['spine_title_tracking']).toBe(TRACKING_OPTIONS.wider)
        expect(photo.form['spine_title_color']).toBe(null)
        expect(photo.bg_image).toEqual({kind: 'builtin', id: 'earth_whole.jpg'})
        expect(photo.form['bg_image_coverage']).toBe('front')
        // A photo whose subject would miss the front covers the front only, others the spread
        const psalms = cover.seed_cover_preset('photo', make_blueprint({content: [{type: 'passage',
            id: 'p1', book: 'psa', start_chapter: 1, start_verse: null, end_chapter: 1,
            end_verse: null} as never]}))
        expect(psalms.bg_image).toEqual({kind: 'builtin', id: 'lake.jpg'})
        expect(psalms.form['bg_image_coverage']).toBe('full')
        const acts = cover.seed_cover_preset('photo', make_blueprint({content: [{type: 'passage',
            id: 'p1', book: 'act', start_chapter: 1, start_verse: null, end_chapter: 1,
            end_verse: null} as never]}))
        expect(acts.bg_image).toEqual({kind: 'builtin', id: 'church.jpg'})
        expect(acts.form['bg_image_coverage']).toBe('front')
        const minimal = cover.seed_cover_preset('minimal', blueprint)
        expect(minimal.bg_image).toBe(null)
        expect(minimal.form['bg_color']).toBe(null)
        expect(minimal.form['bg_vector_id']).toBeFalsy()
        expect(minimal.form['icon_color']).toBe('#000000')
        expect(minimal.form['pattern_color']).toBe('#000000')
        // Minimal is the icon style's layout, differing only in colours and gradient
        const colourless = (form:Record<string, unknown>) => Object.fromEntries(Object.entries(form)
            .filter(([key]) => !key.endsWith('_color') && key !== 'bg_color_gradient'))
        expect(colourless(minimal.form)).toEqual(colourless(icon.form))

        // With no passage, the photo falls back to a fixed default and the icon to an open book
        const empty = make_blueprint({content: []})
        expect(cover.seed_cover_preset('photo', empty).bg_image)
            .toEqual({kind: 'builtin', id: 'cross_sun.jpg'})
        expect(cover.seed_cover_preset('icon', empty).form['icon_id']).toBe('game-icons:open-book')
    })

    // A picture story's or illustrated Bible's own picture is the picture styles' background:
    // over the whole front, its lower two thirds, or inset with painted edges
    it('places a book\'s own picture by style', async () => {
        const cover = await load_cached()
        const blueprint = make_blueprint({content: [{type: 'passage', id: 'p1', book: 'jhn',
            start_chapter: 1, start_verse: null, end_chapter: 1, end_verse: null} as never]})
        const photo = {kind: 'url', url: 'https://example.com/full.jpg'} as const
        const expected = {full_front: 'front', two_thirds: 'front_partial', painted: 'painted'} as const
        for (const [kind, coverage] of Object.entries(expected)){
            const seeded = cover.seed_cover_preset(kind as keyof typeof expected, blueprint, photo)
            expect(seeded.bg_image).toEqual(photo)
            expect(seeded.form['bg_image_coverage']).toBe(coverage)
            // Nothing drawn over or round it
            expect(seeded.form['bg_vector_id']).toBeFalsy()
            expect(seeded.form['icon_id']).toBeFalsy()
            expect(seeded.form['pattern_id']).toBeFalsy()
        }
        // Minimal ink is the painted style on plain white paper
        const painted = cover.seed_cover_preset('painted', blueprint, photo, true)
        const minimal = cover.seed_cover_preset('minimal', blueprint, photo, true)
        expect(minimal.bg_image).toEqual(photo)
        expect(minimal.form).toEqual({...painted.form, bg_color: '#ffffff',
            bg_color_gradient: false, pattern_id: null})

        // Until there's a picture, each is drawn as the regular style it stands in for
        for (const kind of Object.keys(expected) as (keyof typeof expected)[]){
            expect(cover.seed_cover_preset(kind, blueprint))
                .toEqual(cover.seed_cover_preset(cover.PICTURE_PRESET_STAND_IN[kind], blueprint))
        }
    })

    // A listed picture's text moves to the bottom on the full front style only: both the title
    // and subtitle, or the subtitle alone. A painted picture (minimal ink's too) always has its
    // subtitle under it, for a picture story and an illustrated Bible alike
    it('moves a listed picture\'s text to the bottom of a full front cover', async () => {
        const cover = await load_cached()
        const blueprint = make_blueprint({content: []})
        const picture = (id:string) => ({kind: 'url',
            url: `https://collection.images.freely.giving/wildbible/${id}/full.jpg`} as const)
        const positions = (kind:'full_front'|'two_thirds'|'painted'|'minimal', id:string,
                picture_story = true) => {
            const form = cover.seed_cover_preset(kind, blueprint, picture(id), picture_story).form
            return [form['title_position'], form['subtitle_position']]
        }
        expect(positions('full_front', 'luk_2:16')).toEqual(['bottom', 'bottom'])
        expect(positions('full_front', 'mrk_8:38')).toEqual(['top', 'bottom'])
        expect(positions('full_front', 'mrk_4:39')).toEqual(['top', 'top'])
        expect(positions('two_thirds', 'luk_2:16')).toEqual(['top', 'top'])
        for (const picture_story of [true, false]){
            expect(positions('painted', 'luk_2:16', picture_story)).toEqual(['top', 'bottom'])
            expect(positions('minimal', 'mrk_4:39', picture_story)).toEqual(['top', 'bottom'])
        }
        expect(cover.picture_key(picture('luk_2:16'))).toBe('wildbible/luk_2:16')
        expect(cover.picture_key({kind: 'builtin', id: 'sword.jpg'})).toBe(null)
    })

    // Every picture listed is one the collection still has, so none is a typo
    it('lists only pictures the collection has', async () => {
        const {PICTURE_TEXT_AT_BOTTOM} = await import('@/services/picture_text')
        const {existsSync} = await import('node:fs')
        const dir = new URL('../../../paper_images/collection/', import.meta.url).pathname
        if (!existsSync(dir)){
            return  // The collection is built locally only
        }
        for (const key of Object.keys(PICTURE_TEXT_AT_BOTTOM)){
            expect(existsSync(dir + key)).toBe(true)
        }
    })

    // The pattern style's vector suits its book only when all its passages share that book
    it('picks the pattern style\'s vector by book', async () => {
        const cover = await load_cached()
        // A blueprint of whole-chapter passages from the given books
        const of_books = (...books:string[]) => make_blueprint({content: books.map((book, i) =>
            ({type: 'passage', id: `p${i}`, book, start_chapter: 1, start_verse: null,
                end_chapter: 1, end_verse: null}) as never)})
        const vector = (blueprint:Blueprint) =>
            cover.seed_cover_preset('pattern', blueprint).form['bg_vector_id']
        expect(vector(of_books('jon'))).toBe('fish')
        expect(vector(of_books('luk', 'luk'))).toBe('fish')
        // A book without a design of its own, a mix of books and no passages all get the cross
        expect(vector(of_books('rom'))).toBe('cross-v3')
        expect(vector(of_books('jon', 'mat'))).toBe('cross-v3')
        expect(vector(make_blueprint({content: []}))).toBe('cross-v3')
    })

    // Every per-book vector is a design pickers list, so none is a superseded version or a typo
    it('names only current vector designs per book', async () => {
        const cover = await load_cached()
        const current = list_vector_backgrounds().map(design => design.id)
        for (const id of Object.values(cover.BOOK_BG_VECTOR)){
            expect(current).toContain(id)
        }
        for (const theme of Object.values(cover.GROUP_THEMES)){
            expect(current).toContain(theme.vector)
        }
    })

    // The coloured styles title in a dark shade of their tint, and the pattern style frames its
    // front in a line of that shade; the photo and minimal styles keep bookcover's own title colour
    it('shades the coloured styles\' titles and frames the pattern style', async () => {
        const cover = await load_cached()
        const blueprint = make_blueprint({content: [{type: 'passage', id: 'p1', book: 'jhn',
            start_chapter: 1, start_verse: null, end_chapter: 1, end_verse: null} as never]})
        const pattern = cover.seed_cover_preset('pattern', blueprint).form
        expect(pattern['bg_color']).toBe('#bbdefb')
        expect(pattern['title1_color']).toBe(cover.dark_shade('#bbdefb'))
        expect(pattern['pattern_id']).toBe('border:line')
        expect(pattern['pattern_color']).toBe(pattern['title1_color'])
        expect(cover.seed_cover_preset('icon', blueprint).form['title1_color'])
            .toBe(cover.dark_shade('#bbdefb'))
        for (const kind of ['photo', 'minimal'] as const){
            expect(cover.seed_cover_preset(kind, blueprint).form['title1_color']).toBe(null)
        }
        // With no book to tint by, the title colour is left to bookcover too
        expect(cover.seed_cover_preset('icon', make_blueprint({content: []})).form['title1_color'])
            .toBe(null)
    })

    // A dark shade keeps its colour's hue, darkened, with saturation capped
    it('makes a dark shade of a colour', async () => {
        const cover = await load_cached()
        expect(cover.dark_shade('#bbdefb')).toBe('#1a4366')
        expect(cover.dark_shade('#c8e6c9')).toBe('#285829')
        expect(cover.dark_shade('#ffffff')).toBe('#404040')
    })

    // Yellow and orange would darken to olive, so their shade turns to a warm brown instead
    it('makes a warm brown shade of yellow and orange rather than olive', async () => {
        const cover = await load_cached()
        expect(cover.dark_shade('#fff9c4')).toBe(cover.dark_shade('#ffe0b2'))
        expect(cover.dark_shade('#fff9c4')).toBe('#663d1a')
    })

    // Every style sets a regular Raleway title spaced widely over a smaller, light Raleway
    // subtitle, and the photo style puts its title nearer the top
    it('sets every style\'s title and subtitle in Raleway, spaced', async () => {
        const cover = await load_cached()
        const blueprint = make_blueprint({content: []})
        for (const kind of ['photo', 'pattern', 'icon', 'minimal'] as const){
            const form = cover.seed_cover_preset(kind, blueprint).form
            expect([form['title1_font'], form['title1_weight'], form['title1_tracking']])
                .toEqual(['Raleway', 400, 0.22])
            expect([form['subtitle_font'], form['subtitle_weight'], form['subtitle_size'],
                form['subtitle_tracking']]).toEqual(['Raleway', 300, 0.85, 0.15])
            expect(form['title_margin_top']).toBe(kind === 'photo' ? 3 : 8)
        }
    })

    // A picture story keeps its own typography: its font, unspaced, with a regular subtitle, its
    // photo style's title near the top as other designs' is
    it('leaves a picture story\'s typography as it was', async () => {
        const cover = await load_cached()
        const form = cover.seed_cover_preset('photo', make_blueprint({content: []}), null, true).form
        expect([form['subtitle_weight'], form['title1_tracking'], form['subtitle_tracking'],
            form['title_margin_top']]).toEqual([400, 0, 0, 3])
    })

    // A picture story's automatic text is black or white, and its title sits higher above a
    // picture that starts a third of the way down, its reference clear of the picture on two
    // thirds and under it, at the bottom, on painted
    it('sets a picture story\'s text colour and its title\'s place over its picture', async () => {
        const cover = await load_cached()
        const blueprint = make_blueprint({content: []})
        const photo = {kind: 'url', url: 'https://example.com/full.jpg'} as const
        const margins = (form:Record<string, unknown>) => [form['title_margin_top'],
            form['subtitle_margin_top'], form['subtitle_margin_bottom']]
        for (const kind of ['full_front', 'two_thirds', 'painted', 'minimal'] as const){
            expect(cover.seed_cover_preset(kind, blueprint, photo, true).form['auto_text_tint'])
                .toBe(false)
            expect(cover.seed_cover_preset(kind, blueprint, photo).form['auto_text_tint']).toBe(true)
        }
        expect(margins(cover.seed_cover_preset('two_thirds', blueprint, photo, true).form))
            .toEqual([1.5, 2, 5])
        expect(margins(cover.seed_cover_preset('painted', blueprint, photo, true).form))
            .toEqual([1.5, 3, 3])
        for (const kind of ['two_thirds', 'painted'] as const){
            // Not without a picture
            expect(margins(cover.seed_cover_preset(kind, blueprint, null, true).form))
                .toEqual([8, 3, 3])
        }
        // An illustrated Bible's short title sits nearer the top on the two thirds style only
        expect(margins(cover.seed_cover_preset('two_thirds', blueprint, photo).form))
            .toEqual([3, 3, 3])
        expect(margins(cover.seed_cover_preset('painted', blueprint, photo).form))
            .toEqual([8, 3, 3])
        expect(margins(cover.seed_cover_preset('full_front', blueprint, photo, true).form))
            .toEqual([3, 3, 3])
    })

    // A picture story's two thirds picture has a wave along its top, lined, with the text above
    // it aligned to the wave's deep side; nothing else's picture is given an edge
    it('waves a picture story\'s two thirds picture, its text to the deep side', async () => {
        const cover = await load_cached()
        const blueprint = make_blueprint({content: []})
        const photo = {kind: 'url', url: 'https://example.com/full.jpg'} as const
        const edge = (form:Record<string, unknown>) => [form['bg_image_edge'],
            form['bg_image_edge_lines'], form['title_alignment'], form['subtitle_alignment'],
            form['author_alignment']]
        expect(edge(cover.seed_cover_preset('two_thirds', blueprint, photo, true).form))
            .toEqual(['wave', true, 'left', 'left', 'center'])
        // Not an illustrated Bible's, another style, or before there's a picture: bookcover's
        // blank form (straight, its lines on by default) and centred text
        for (const form of [cover.seed_cover_preset('two_thirds', blueprint, photo).form,
                cover.seed_cover_preset('painted', blueprint, photo, true).form,
                cover.seed_cover_preset('two_thirds', blueprint, null, true).form]){
            expect(edge(form)).toEqual(['straight', true, 'center', 'center', 'center'])
        }
    })

    // A picture story's heading in lines: big ones at one size, small ones at 0.6 of it, a gap
    // for the deepest line above any gap, shrunk together by bookcover
    it('lays a picture story\'s title out in lines', async () => {
        const cover = await load_cached()
        const form = cover.default_cover_preset(make_blueprint({content: []}))
        cover.apply_title_lines(form, [{text: 'The', small: true}, {text: 'Greatest'},
            {text: 'in the Kingdom', small: true}])
        expect([form['title1'], form['title2'], form['title3']])
            .toEqual(['The', 'Greatest', 'in the Kingdom'])
        expect([form['title1_size'], form['title2_size'], form['title3_size']])
            .toEqual([0.96, 1.6, 0.96])
        // No line above a gap reaches below the baseline, so the big line's plain gap
        expect(form['title_spacing']).toBeCloseTo(1.6 * 1.8)
        expect(form['title_shrink_together']).toBe(true)

        // A big line with descenders above a gap widens every gap
        cover.apply_title_lines(form, [{text: 'Temptations'}, {text: 'and', small: true},
            {text: 'Trespasses'}])
        expect(form['title_spacing']).toBeCloseTo(1.6 * 2.6)

        // Two lines leave the third empty, at the one-line size
        cover.apply_title_lines(form, [{text: 'Jesus Heals'}, {text: 'at Peter’s House', small: true}])
        expect([form['title3'], form['title3_size']]).toEqual(['', 1.4])
    })

    // A picture story's title, subtitle and author are in its own font for every style, while
    // its blurb and other designs keep bookcover's default
    it('sets a picture story\'s title, subtitle and author fonts', async () => {
        const cover = await load_cached()
        const blueprint = make_blueprint({content: [], bibles: ['eng_bsb']})
        const fonts = (form:Record<string, unknown>) =>
            [form['title1_font'], form['subtitle_font'], form['author_font'], form['blurb_font']]
        const default_blurb = cover.default_cover_preset(blueprint)['blurb_font']
        for (const kind of ['photo', 'pattern', 'icon', 'minimal'] as const){
            expect(fonts(cover.seed_cover_preset(kind, blueprint, null, true).form))
                .toEqual(['Playpen Sans', 'Playpen Sans', 'Playpen Sans', default_blurb])
        }
        const khmer = make_blueprint({content: [], bibles: ['khm_std']})
        expect(fonts(cover.seed_cover_preset('photo', khmer, null, true).form))
            .toEqual(['Noto Sans', 'Noto Sans', 'Noto Sans', default_blurb])
        const plain = cover.default_cover_preset(blueprint)
        expect(fonts(cover.seed_cover_preset('photo', blueprint).form))
            .toEqual(['Raleway', 'Raleway', plain['author_font'], plain['blurb_font']])
    })

    // A picture story's icon and minimal styles show a bookmarked book whatever its first passage
    it('gives a picture story\'s icon styles their own icon', async () => {
        const cover = await load_cached()
        const blueprint = make_blueprint({content: [{type: 'passage', id: 'p1', book: 'gen',
            start_chapter: 1, start_verse: null, end_chapter: 1, end_verse: null} as never]})
        for (const kind of ['icon', 'minimal'] as const){
            expect(cover.seed_cover_preset(kind, blueprint, null, true).form['icon_id'])
                .toBe('game-icons:bookmarklet')
            expect(cover.seed_cover_preset(kind, blueprint).form['icon_id'])
                .not.toBe('game-icons:bookmarklet')
        }
    })

    // A wizard card renders the given design's front panel as SVG from bookcover's small copy
    it('renders a wizard card\'s front panel from the small copy of its photo', async () => {
        const cover = await load_cached()
        // The design as the wizard would create it with a style
        const designed = (kind:'photo'|'pattern') => {
            const blueprint = make_blueprint({content: []})
            return {...blueprint, cover: cover.seed_cover_preset(kind, blueprint)}
        }
        const svg = await cover.render_wizard_cover_preview(designed('photo'))
        expect(svg).toBe('front#1')
        expect(fetched).toEqual(['https://assets.test/backgrounds/previews_800/cross_sun.jpg'])
        expect(posted[1]).toMatchObject({format: 'svg',
            image: {key: 'override:builtin:cross_sun.jpg'}})

        // A pattern card has nothing to fetch
        fetched.length = 0
        await cover.render_wizard_cover_preview(designed('pattern'))
        expect(fetched).toEqual([])
    })

    // A design of several books gets the generic photo, pattern and icon rather than its first
    // book's; one book's passages keep that book's
    it('gives a design of several books the generic photo, pattern and icon', async () => {
        const cover = await load_cached()
        // A blueprint of whole-chapter passages from the given books
        const of_books = (...books:string[]) => make_blueprint({content: books.map((book, i) =>
            ({type: 'passage', id: `p${i}`, book, start_chapter: 1, start_verse: null,
                end_chapter: 1, end_verse: null}) as never)})
        const themes = (blueprint:Blueprint) => [
            cover.seed_cover_preset('photo', blueprint).bg_image,
            cover.seed_cover_preset('pattern', blueprint).form['bg_vector_id'],
            cover.seed_cover_preset('icon', blueprint).form['icon_id'],
            cover.seed_cover_preset('minimal', blueprint).form['icon_id'],
        ]
        expect(themes(of_books('gen', 'exo'))).toEqual([{kind: 'builtin', id: 'cross_sun.jpg'},
            'cross-v3', 'mdi:cross', 'mdi:cross'])
        expect(themes(of_books('gen', 'gen'))).toEqual([{kind: 'builtin', id: 'earth_whole.jpg'},
            'big-leaves', 'game-icons:world', 'game-icons:world'])
        // No passages at all keep the open book
        expect(themes(make_blueprint({content: []}))[2]).toBe('game-icons:open-book')

        // Exactly the books of a named part of the Bible get its own design and tint
        const gospels = of_books('jhn', 'mat', 'luk', 'mrk')
        expect(themes(gospels)).toEqual([{kind: 'builtin', id: 'cross_sun.jpg'},
            'bethlehem-star-v2', 'game-icons:dove', 'game-icons:dove'])
        expect(cover.seed_cover_preset('pattern', gospels).form['bg_color']).toBe('#bbdefb')
        // A part's tint is its first book's, but for the testaments' and whole Bible's own
        const tint = (blueprint:Blueprint) => cover.seed_cover_preset('icon', blueprint)
            .form['bg_color']
        expect(tint(of_books('deu', 'gen', 'lev', 'exo', 'num'))).toBe('#c8e6c9')
        expect(tint(of_books(...books_ordered.slice(0, 39)))).toBe('#ffecb3')
        // A picture story keeps its own icon whatever its books
        expect(cover.seed_cover_preset('icon', gospels, null, true).form['icon_id'])
            .toBe('game-icons:bookmarklet')
    })

    // The design's name flows to the cover's title until the user writes their own
    it('carries the design\'s name onto the cover until its title is set by hand', async () => {
        const cover = await load_cached()
        const blueprint = await design_with_cover({title_custom: false}, {name: '  New name '})
        cover.apply_name_to_cover(blueprint)
        expect(blueprint.cover!.form[COVER_TITLE_KEY]).toBe('New name')

        // A blank name would wipe the title, and a hand-set title is the user's
        blueprint.name = '  '
        cover.apply_name_to_cover(blueprint)
        expect(blueprint.cover!.form[COVER_TITLE_KEY]).toBe('New name')
        blueprint.name = 'Other'
        blueprint.cover!.title_custom = true
        cover.apply_name_to_cover(blueprint)
        expect(blueprint.cover!.form[COVER_TITLE_KEY]).toBe('New name')
    })

    // A picture story's title laid out in lines goes back to one line when it follows a rename,
    // as its breaks were made for the story's heading
    it('puts a laid-out title back on one line when it follows the name', async () => {
        const cover = await load_cached()
        const blueprint = await design_with_cover({title_custom: false}, {name: 'My stories'})
        cover.apply_title_lines(blueprint.cover!.form, [{text: 'The', small: true},
            {text: 'Greatest'}, {text: 'in the Kingdom', small: true}])
        cover.apply_name_to_cover(blueprint)
        const form = blueprint.cover!.form
        expect([form['title1'], form['title2'], form['title3'], form['title1_size']])
            .toEqual(['My stories', '', '', 1.4])
    })

    // A title the wizard put in capitals stays in capitals as it follows the name
    it('keeps a followed title in capitals', async () => {
        const cover = await load_cached()
        const blueprint = await design_with_cover({title_custom: false}, {name: 'Psalms'})
        blueprint.cover!.form[COVER_TITLE_KEY] = 'PROVERBS'
        cover.apply_name_to_cover(blueprint)
        expect(blueprint.cover!.form[COVER_TITLE_KEY]).toBe('PSALMS')
    })

})


describe('cover details', () => {

    // Only uploaded families need snapshotting; bookcover's own are bundled
    it('lists the uploaded font families a form uses', async () => {
        const cover = await load_cached()
        custom_fonts.push({family: 'Mine', style: 'serif', files: []} as CustomFont)
        const form = {...cover.default_cover_preset(make_blueprint()), title1_font: 'Mine',
            title2_font: 'Bevan'}
        expect(cover.cover_font_families(form)).toEqual(['Mine'])
    })

    // A remembered preview cover is only shown while it still matches the design's cover
    it('shows the last previewed cover only while it matches the design', async () => {
        const cover = await load_cached()
        const config = (await design_with_cover()).cover!
        cover.remember_previewed_cover('d1', cover.cover_json(config), '<svg/>')
        expect(cover.previewed_cover_svg('d1', config)).toBe('<svg/>')
        expect(cover.previewed_cover_svg('d2', config)).toBe(null)
        expect(cover.previewed_cover_svg('d1', null)).toBe(null)
        expect(cover.previewed_cover_svg('d1', {...config, title_custom: true})).toBe(null)
    })

    // A vector is drawn over the cover's colour, or bookcover's default tint
    it('colours a vector background from the cover, or bookcover\'s default', async () => {
        const cover = await load_cached()
        const config = (await design_with_cover()).cover!
        config.form['bg_color'] = '#336699'
        expect(cover.vector_bg_color(config)).toMatch(/^hsl/)
        config.form['bg_color'] = null
        expect(cover.vector_bg_color(config)).toBeTruthy()
        // No vector, or a background image over it, means no vector to draw
        expect(await cover.vector_bg_svg({...config, form: {}})).toBe(null)
        expect(await cover.vector_bg_svg({...config, form: {bg_vector_id: 'cross-v2'},
            bg_image: {kind: 'builtin', id: 'hills.jpg'}})).toBe(null)
    })

})


describe('plan_version_cover', () => {

    // Nothing to freeze without a cover
    it('freezes nothing for a design without a cover', async () => {
        const cover = await load_cached()
        expect(cover.plan_version_cover('d1', make_blueprint())).toEqual({frozen: null, copies: []})
    })

    // A builtin is already public and immutable, so it's kept as a reference
    it('keeps a builtin background as the reference it is', async () => {
        const cover = await load_cached()
        const blueprint = await design_with_cover({bg_image: {kind: 'builtin', id: 'hills.jpg'}})
        const {frozen, copies} = cover.plan_version_cover('d1', blueprint)
        expect(frozen!.bg_image).toEqual({kind: 'builtin', id: 'hills.jpg'})
        expect(copies).toEqual([])
        // A copy, so editing the design can't change the frozen config
        expect(frozen).not.toBe(blueprint.cover)
    })

    // An upload is snapshotted under the version prefix, so editing the design can't change it
    it('snapshots an uploaded background into version_assets/', async () => {
        const cover = await load_cached()
        const blueprint = await design_with_cover({bg_image: {kind: 'custom',
            path: 'design_assets/d1/abc.png', hash: 'abc'}})
        const {frozen, copies} = cover.plan_version_cover('d1', blueprint)
        expect(frozen!.bg_image).toEqual({kind: 'custom', path: 'version_assets/d1/abc.png',
            hash: 'abc'})
        expect(copies).toEqual([{from: 'design_assets/d1/abc.png',
            to: 'version_assets/d1/abc.png', content_type: 'image/png'}])
        // The design's own config still points at its live copy
        expect(blueprint.cover!.bg_image).toMatchObject({path: 'design_assets/d1/abc.png'})
    })

})
