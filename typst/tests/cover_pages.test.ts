import {describe, it, expect} from 'vitest'
import {PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, degrees} from 'pdf-lib'

import {bind_cover, bind_cover_pages, bind_cover_sheet} from '../src/cover_pages.js'
import {cover_bound_in, bound_cover_pages, cover_in_interior, version_cover_bound_in,
    version_bound_cover_pages} from '../src/index.js'
import {make_blueprint} from './fixtures.js'

import type {PDFPage} from 'pdf-lib'
import type {CoverConfig} from '../src/types.js'


// A page size with 10pt of bleed round a 100x200pt trim
const WIDTH = 120
const HEIGHT = 220
const BLEED = 10


// An interior of `count` bled pages, each a different height-preserving line width so pages can
// be told apart, every one marking its TrimBox like generate_pdf's
async function make_interior(count:number):Promise<Uint8Array> {
    const doc = await PDFDocument.create()
    for (let i = 0; i < count; i++) {
        const page = doc.addPage([WIDTH, HEIGHT])
        page.drawLine({start: {x: 0, y: 0}, end: {x: i + 1, y: 1}})
        page.setTrimBox(BLEED, BLEED, WIDTH - BLEED * 2, HEIGHT - BLEED * 2)
    }
    doc.setTitle('Interior title')
    return doc.save()
}


// A split cover as bookcover cuts it: two pages boxed out of one wider sheet, so the back's
// MediaBox starts away from the origin
async function make_cover(width = WIDTH, height = HEIGHT):Promise<Uint8Array> {
    const doc = await PDFDocument.create()
    for (const x of [width - BLEED * 2, 0]) {
        const page = doc.addPage([width * 2 - BLEED * 2, height])
        page.drawLine({start: {x: 0, y: 0}, end: {x: 1, y: 1}})
        page.setMediaBox(x, 0, width, height)
        page.setCropBox(x, 0, width, height)
    }
    return doc.save()
}


describe('bind_cover_pages', () => {

    it('orders front, blank, interior, blank, back', async () => {
        const bound = await PDFDocument.load(
            await bind_cover_pages(await make_interior(4), await make_cover()))
        expect(bound.getPageCount()).toBe(8)
        // The blanks have no content; every other page does
        const has_content = bound.getPages().map(page => page.node.Contents() !== undefined)
        expect(has_content).toEqual([true, false, true, true, true, true, false, true])
    })

    it('gives every page the interior\'s size and trim', async () => {
        const bound = await PDFDocument.load(
            await bind_cover_pages(await make_interior(4), await make_cover()))
        for (const page of bound.getPages()) {
            const media = page.getMediaBox()
            const trim = page.getTrimBox()
            expect([media.width, media.height]).toEqual([WIDTH, HEIGHT])
            expect([trim.x - media.x, trim.y - media.y, trim.width, trim.height])
                .toEqual([BLEED, BLEED, WIDTH - BLEED * 2, HEIGHT - BLEED * 2])
        }
    })

    it('keeps the interior\'s metadata', async () => {
        const bound = await PDFDocument.load(
            await bind_cover_pages(await make_interior(4), await make_cover()))
        expect(bound.getTitle()).toBe('Interior title')
    })

    it('refuses a cover that doesn\'t match the interior\'s size', async () => {
        await expect(bind_cover_pages(await make_interior(4), await make_cover(WIDTH + 10)))
            .rejects.toThrow(/Cover page/)
    })

    it('refuses a cover that isn\'t split into two pages', async () => {
        await expect(bind_cover_pages(await make_interior(4), await make_interior(1)))
            .rejects.toThrow(/1-page cover/)
    })
})


// An imposed booklet of `count` sheet sides, two reading pages wide, turned as the portrait
// workaround turns them (see apply_booklet) when `portrait`
async function make_booklet(count:number, portrait = false):Promise<Uint8Array> {
    const doc = await PDFDocument.create()
    for (let i = 0; i < count; i++) {
        const page = doc.addPage([WIDTH * 2, HEIGHT])
        page.drawLine({start: {x: 0, y: 0}, end: {x: i + 1, y: 1}})
        if (portrait) {
            page.setRotation(degrees(i % 2 === 0 ? 90 : 270))
        }
    }
    return doc.save()
}


// A wraparound cover as bookcover renders it unsplit: one page, back and front side by side
async function make_wraparound(width = WIDTH * 2):Promise<Uint8Array> {
    const doc = await PDFDocument.create()
    doc.addPage([width, HEIGHT]).drawLine({start: {x: 0, y: 0}, end: {x: 1, y: 1}})
    return doc.save()
}


describe('bind_cover_sheet', () => {

    it('adds the cover\'s outside and its blank inside as the first sheet', async () => {
        const bound = await PDFDocument.load(
            await bind_cover_sheet(await make_booklet(4), await make_wraparound()))
        expect(bound.getPageCount()).toBe(6)
        const has_content = bound.getPages().map(page => page.node.Contents() !== undefined)
        expect(has_content).toEqual([true, false, true, true, true, true])
        for (const page of bound.getPages()) {
            expect(page.getSize()).toEqual({width: WIDTH * 2, height: HEIGHT})
        }
    })

    it('turns the cover sheet as the portrait workaround turns every other sheet', async () => {
        const bound = await PDFDocument.load(
            await bind_cover_sheet(await make_booklet(2, true), await make_wraparound()))
        expect(bound.getPages().map(page => page.getRotation().angle)).toEqual([90, 270, 90, 270])
    })

    it('refuses a cover that isn\'t one sheet\'s size', async () => {
        await expect(bind_cover_sheet(await make_booklet(2), await make_wraparound(WIDTH)))
            .rejects.toThrow(/Cover page/)
        await expect(bind_cover_sheet(await make_booklet(2), await make_cover()))
            .rejects.toThrow(/2-page cover/)
    })

    it('is what bind_cover does for a booklet', async () => {
        const bound = await PDFDocument.load(
            await bind_cover(await make_booklet(2), await make_wraparound(), true))
        expect(bound.getPageCount()).toBe(4)
        const pages = await PDFDocument.load(
            await bind_cover(await make_interior(4), await make_cover(), false))
        expect(pages.getPageCount()).toBe(8)
    })
})


// Give every page of a cover a pattern, as a gradient or texture does
async function add_patterns(cover:Uint8Array):Promise<Uint8Array> {
    const doc = await PDFDocument.load(cover)
    for (const page of doc.getPages()) {
        page.node.normalizedEntries().Resources.set(PDFName.of('Pattern'),
            doc.context.obj({P0: {Type: 'Pattern', PatternType: 2}}))
    }
    return doc.save()
}


// Whether a page holds patterns itself, and the box of each form it draws that holds some
function find_patterns(page:PDFPage):{on_page:boolean, form_boxes:number[][]} {
    const resources = page.node.Resources() as PDFDict
    const forms = resources.lookupMaybe(PDFName.of('XObject'), PDFDict)
    const form_boxes = (forms?.keys() ?? [])
        .map(key => (forms as PDFDict).lookup(key, PDFStream).dict)
        .filter(form => form.lookup(PDFName.of('Resources'), PDFDict).has(PDFName.of('Pattern')))
        .map(form => form.lookup(PDFName.of('BBox'), PDFArray).asRectangle())
        .map(({x, y, width, height}) => [x, y, width, height])
    return {on_page: resources.has(PDFName.of('Pattern')), form_boxes}
}


// Print software that fits a page to the paper can leave the page's own patterns behind (see
// wrap_in_forms), so a home print's gradient or texture must sit in a form instead
describe('patterns in a home print\'s cover', () => {

    it('sit in a form boxed to each face of a plain book\'s', async () => {
        const interior = await PDFDocument.create()
        interior.addPage([WIDTH, HEIGHT])
        interior.addPage([WIDTH, HEIGHT])
        const bound = await PDFDocument.load(await bind_cover_pages(
            await interior.save(), await add_patterns(await make_cover())))
        expect(bound.getPageCount()).toBe(6)
        // The front is boxed out of the right of the wraparound, away from the origin
        expect(find_patterns(bound.getPage(0))).toEqual(
            {on_page: false, form_boxes: [[WIDTH - BLEED * 2, 0, WIDTH, HEIGHT]]})
        expect(find_patterns(bound.getPage(5))).toEqual(
            {on_page: false, form_boxes: [[0, 0, WIDTH, HEIGHT]]})
        for (const page of bound.getPages()) {
            expect(page.getMediaBox()).toEqual({x: 0, y: 0, width: WIDTH, height: HEIGHT})
        }
    })

    it('sit in a form on a booklet\'s', async () => {
        const bound = await PDFDocument.load(await bind_cover_sheet(
            await make_booklet(2), await add_patterns(await make_wraparound())))
        expect(find_patterns(bound.getPage(0))).toEqual(
            {on_page: false, form_boxes: [[0, 0, WIDTH * 2, HEIGHT]]})
    })

    it('are left as they are for a printing service', async () => {
        const bound = await PDFDocument.load(await bind_cover_pages(
            await make_interior(4), await add_patterns(await make_cover())))
        for (const index of [0, 7]) {
            expect(find_patterns(bound.getPage(index))).toEqual({on_page: true, form_boxes: []})
        }
    })
})


describe('bound covers', () => {

    const cover = {form: {}, bg_image: null, font_families: []} as unknown as CoverConfig
    // The fixture defaults to a fold-at-home booklet, which no service binds
    const service = (service_id:string, fields = {}) =>
        make_blueprint({service_id, booklet: false, ...fields})

    it('binds the cover in only for services that take it inside the interior', () => {
        expect(cover_in_interior(service('officeworks'))).toBe(true)
        expect(cover_in_interior(service('vistaprint_au'))).toBe(true)
        expect(cover_in_interior(service('lulu'))).toBe(false)
        expect(cover_in_interior(service('home'))).toBe(false)
        expect(cover_in_interior(service('custom'))).toBe(false)
    })

    it('binds a home print\'s cover in, as one extra sheet for a booklet', () => {
        expect(cover_bound_in(service('home', {cover}))).toBe(true)
        expect(bound_cover_pages(service('home', {cover}))).toBe(4)
        // A booklet's PDF pages are sheet sides
        expect(bound_cover_pages(service('home', {cover, booklet: true}))).toBe(2)
        expect(bound_cover_pages(service('home', {cover: null}))).toBe(0)
        expect(cover_bound_in(service('custom', {cover}))).toBe(false)
    })

    it('counts 4 cover pages only when there is a cover to bind', () => {
        expect(bound_cover_pages(service('officeworks', {cover}))).toBe(4)
        expect(cover_bound_in(service('officeworks', {cover}))).toBe(true)
        expect(bound_cover_pages(service('officeworks', {cover: null})))
            .toBe(0)
        expect(bound_cover_pages(service('lulu', {cover}))).toBe(0)
    })

    it('reads a version published with a cover file of its own as not bound in', () => {
        // Published before covers were bound in: it recorded its cover.pdf's outcome
        const blueprint = service('officeworks', {cover})
        for (const cover_status of ['available', 'pending', 'failed']){
            expect(version_cover_bound_in({blueprint, cover_status})).toBe(false)
            expect(version_bound_cover_pages({blueprint, cover_status})).toBe(0)
        }
        // Bound in, or not published yet (and so built under today's rule)
        expect(version_cover_bound_in({blueprint, cover_status: null})).toBe(true)
        expect(version_cover_bound_in({blueprint})).toBe(true)
        expect(version_bound_cover_pages({blueprint, cover_status: null})).toBe(4)
        expect(version_cover_bound_in({blueprint: service('lulu', {cover}), cover_status: null}))
            .toBe(false)
    })
})
