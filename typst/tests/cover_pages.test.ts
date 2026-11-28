import {describe, it, expect} from 'vitest'
import {PDFDocument} from 'pdf-lib'

import {bind_cover_pages} from '../src/cover_pages.js'
import {cover_bound_in, bound_cover_pages, cover_in_interior, version_cover_bound_in,
    version_bound_cover_pages} from '../src/index.js'
import {make_blueprint} from './fixtures.js'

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
