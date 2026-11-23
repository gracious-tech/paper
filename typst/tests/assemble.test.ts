
// The printed page sequence (assemble.ts), over a fake backend whose "documents" only record what
// was compiled, so the order of pages — and which physical side each was laid out for — can be
// read back without compiling any Typst. The PDF and SVG suites cover what the backends make of it

import {describe, it, expect} from 'vitest'

import {assemble_pages, assemble_reading_preview, trim_trailing_blanks, assets_for}
    from '../src/assemble.js'
import {make_request, make_passage, make_title, make_custom, make_toc, make_story, make_slide,
    TEST_TITLEPAGE} from './fixtures.js'

import type {Assembly, PageBackend} from '../src/assemble.js'


// A compiled document: what it is, how many pages it came to, and its source
interface FakeDoc {
    label:string
    pages:number
    source:string
}


// A backend labelling each source by its kind ('passage', 'title', 'custom', 'toc', 'lines' or a
// bare 'blank') and the side it was laid out for: `alt-<binding>` for margins that alternate by
// position, `fixed-<side>` for a page pinned to one side (see margin_overrides in generate.ts).
// Passages compile to `passage_pages` pages, contents pages to `toc_pages`, everything else to
// one. `compiled` lists every compile, in order
function fake_backend(passage_pages = 2, toc_pages = 1)
        :PageBackend<FakeDoc> & {compiled:FakeDoc[]} {
    const compiled:FakeDoc[] = []
    return {
        compiled,
        async compile(source:string){
            const kind = source.includes('In the beginning') ? 'passage'
                : source.includes('Contents') ? 'toc'
                : source.includes('Holy Bible') ? 'title'
                : source.includes('Copyright 2024') ? 'custom'
                // A blank is nothing but its #set page rule; a lines page adds its grid
                : source.indexOf('#', 1) === -1 ? 'blank' : 'lines'
            const binding = /binding: (left|right)/.exec(source)?.[1]
            const fixed = /, left: /.test(source)
            const pages = kind === 'passage' ? passage_pages : kind === 'toc' ? toc_pages : 1
            const doc = {label: `${kind} ${fixed ? 'fixed' : 'alt'}-${binding}`, pages, source}
            compiled.push(doc)
            return doc
        },
        page_count: doc => doc.pages,
        async split_halves(doc){
            return {label: `${doc.label} halves`, pages: doc.pages * 2, source: doc.source}
        },
    }
}


// The assembled sequence as labels, with the page index for multi-page documents
function read_pages(assembly:Assembly<FakeDoc>):string[] {
    return assembly.pages.map(({doc, index}) => doc.pages > 1 ? `${doc.label} #${index}` : doc.label)
}


describe('assemble_pages half-blank passages', () => {

    it('faces each page with a blank on the far side, content on the left', async () => {
        // half_blank 'right' = the blank half of each spread is the right page
        const backend = fake_backend()
        const request = make_request({arrangement: 'book',
            content: [make_passage({half_blank: 'right'})]})
        const assembly = await assemble_pages(request, backend)
        // A recto blank first, so each content page lands on a verso facing its notes page
        expect(read_pages(assembly)).toEqual([
            'blank alt-left',
            'passage fixed-left #0', 'blank fixed-right',
            'passage fixed-left #1', 'blank fixed-right',
        ])
        // The facing blank is compiled once and reused for every spread
        expect(backend.compiled.filter(doc => doc.label === 'blank fixed-right')).toHaveLength(1)
        expect(assembly.pages[2]!.doc).toBe(assembly.pages[4]!.doc)
    })

    it('puts the blank first when content goes on the right', async () => {
        const request = make_request({arrangement: 'book',
            content: [make_passage({half_blank: 'left'})]})
        expect(read_pages(await assemble_pages(request, fake_backend()))).toEqual([
            'blank alt-left',
            'blank fixed-left', 'passage fixed-right #0',
            'blank fixed-left', 'passage fixed-right #1',
        ])
    })

    it('needs no leading blank when the passage already starts on a verso', async () => {
        const request = make_request({arrangement: 'book',
            content: [make_title(), make_passage({half_blank: 'right'})]})
        expect(read_pages(await assemble_pages(request, fake_backend()))).toEqual([
            'title alt-left',
            'passage fixed-left #0', 'blank fixed-right',
            'passage fixed-left #1', 'blank fixed-right',
        ])
    })

    it('faces with ruled lines when asked, even where blanks are left out', async () => {
        // A normal (non-book) document has no padding blanks, but lines are content
        const request = make_request({arrangement: 'normal',
            content: [make_passage({half_blank: 'right', lines: 'wide'})]})
        const assembly = await assemble_pages(request, fake_backend())
        expect(read_pages(assembly)).toEqual([
            'passage fixed-left #0', 'lines fixed-right',
            'passage fixed-left #1', 'lines fixed-right',
        ])
        expect(assembly.blank_flags).toEqual([false, false, false, false])
    })

    it('leaves a normal document\'s blank half out altogether', async () => {
        const request = make_request({arrangement: 'normal',
            content: [make_passage({half_blank: 'right'})]})
        expect(read_pages(await assemble_pages(request, fake_backend())))
            .toEqual(['passage fixed-left #0', 'passage fixed-left #1'])
    })
})


describe('assemble_pages contents page', () => {

    // The page number a compiled document's counter starts at (1 when it sets none)
    const start_number = (doc:FakeDoc) =>
        Number(/#counter\(page\)\.update\((\d+)\)/.exec(doc.source)?.[1] ?? 1)

    it('counts its pages like any other, with no padding after it in a book', async () => {
        const request = make_request({arrangement: 'book',
            content: [make_title(), make_toc(), make_passage({toc_id: 'p1'})]})
        const assembly = await assemble_pages(request, fake_backend())
        expect(read_pages(assembly)).toEqual([
            'title alt-left', 'toc alt-right', 'passage alt-left #0', 'passage alt-left #1',
        ])
        // The passage is page 3, its position, and listed as such
        expect(start_number(assembly.pages[2]!.doc)).toBe(3)
        expect(assembly.pages[1]!.doc.source).toContain('align(end)[3]')
    })

    it('lets a left-hand title page follow straight on, with no blanks', async () => {
        // A picture story's title page faces its first picture, so it always starts on the left
        const request = make_request({arrangement: 'book',
            titlepage: {...TEST_TITLEPAGE, always: 'left'},
            content: [make_toc(), make_title(), make_passage()]})
        const assembly = await assemble_pages(request, fake_backend())
        expect(read_pages(assembly)).toEqual([
            'toc alt-left', 'title alt-right', 'passage alt-left #0', 'passage alt-left #1',
        ])
        expect(assembly.blank_flags).not.toContain(true)
    })

    it('lays itself out first without numbers, then again with them', async () => {
        const backend = fake_backend()
        const request = make_request({arrangement: 'book',
            content: [make_toc(), make_passage({toc_id: 'p1'})]})
        await assemble_pages(request, backend)
        const tocs = backend.compiled.filter(doc => doc.label.startsWith('toc'))
        expect(tocs).toHaveLength(2)
        expect(tocs[0]!.source).toContain('align(end)[?]')
        expect(tocs[1]!.source).toContain('align(end)[2]')
    })

    it('numbers what comes before it too, when it sits at the end', async () => {
        const request = make_request({arrangement: 'book',
            content: [make_passage({toc_id: 'p1'}), make_toc()]})
        const assembly = await assemble_pages(request, fake_backend())
        expect(read_pages(assembly).at(-1)).toBe('toc alt-left')
        expect(assembly.pages.at(-1)!.doc.source).toContain('align(end)[1]')
    })

    it('numbers a normal document by position too', async () => {
        const request = make_request({arrangement: 'normal',
            content: [make_toc(), make_passage({toc_id: 'p1'})]})
        const assembly = await assemble_pages(request, fake_backend())
        expect(read_pages(assembly)).toEqual(
            ['toc alt-left', 'passage alt-right #0', 'passage alt-right #1'])
        expect(start_number(assembly.pages[1]!.doc)).toBe(2)
    })

    it('fills as many pages as it needs, and only the first one counts', async () => {
        const request = make_request({arrangement: 'book', content: [
            make_toc(), make_toc(), make_passage({toc_id: 'p1'}), make_passage()]})
        const assembly = await assemble_pages(request, fake_backend(2, 2))
        expect(read_pages(assembly).slice(0, 3))
            .toEqual(['toc alt-left #0', 'toc alt-left #1', 'passage alt-left #0'])
        expect(start_number(assembly.pages[4]!.doc)).toBe(5)
    })

    it('numbers a pinned last page it lists, placed after everything else', async () => {
        const request = make_request({arrangement: 'booklet', last_item_at_end: true,
            content: [make_toc({entries: [{text: 'Notes', group: false, target: 'c1'}]}),
                make_passage(), make_custom({toc_id: 'c1'})]})
        const {assembly} = await assemble_reading_preview(request, fake_backend())
        // Contents, the passage's 2 pages, then the pinned page last: page 4, ending the sheet
        expect(assembly.pages).toHaveLength(4)
        expect(read_pages(assembly).at(-1)).toBe('custom alt-right')
        expect(assembly.pages[0]!.doc.source).toContain('align(end)[4]')
    })

    it('points an entry at the first page that isn\'t padding', async () => {
        // A facing passage starts on a verso, so after two contents pages a blank comes first
        const request = make_request({arrangement: 'book', content: [make_toc(),
            make_passage({toc_id: 'p1', multi_layout: 'alternate',
                bibles: [{content: 'In the beginning'}, {content: 'Au commencement'}]})]})
        const assembly = await assemble_pages(request, fake_backend(2, 2))
        expect(assembly.blank_flags.slice(0, 4)).toEqual([false, false, true, false])
        expect(assembly.pages[0]!.doc.source).toContain('align(end)[4]')
    })
})


describe('assets per compile', () => {

    const image = (filename:string) => ({filename, bytes: new Uint8Array([1])})
    const shared = {'frames.typ': new Uint8Array([2])}
    const request = make_request({
        content: [
            make_passage({image: image('a.jpg')}),
            make_story({slides: [make_slide({image: image('b.jpg')}),
                make_slide({image: image('c.jpg')})]}),
            make_passage({image: image('d.jpg')}),
        ],
        assets: {...shared, 'a.jpg': new Uint8Array([1]), 'b.jpg': new Uint8Array([1]),
            'c.jpg': new Uint8Array([1]), 'd.jpg': new Uint8Array([1])},
    })

    it('gives the given items their own images and every shared asset, nothing else', () => {
        expect(Object.keys(assets_for(request, [request.content[1]!])).sort())
            .toEqual(['b.jpg', 'c.jpg', 'frames.typ'])
        expect(Object.keys(assets_for(request, []))).toEqual(['frames.typ'])
    })

    it('hands each compile only what it shows', async () => {
        const seen:string[][] = []
        const backend:PageBackend<number> = {
            async compile(_source, assets){
                seen.push(Object.keys(assets ?? {}).sort())
                return 1
            },
            page_count: () => 1,
            split_halves: async doc => doc,
        }
        await assemble_pages(request, backend)
        // Both blank variants first, then each item in order
        expect(seen).toEqual([['frames.typ'], ['frames.typ'], ['a.jpg', 'frames.typ'],
            ['b.jpg', 'c.jpg', 'frames.typ'], ['d.jpg', 'frames.typ']])
    })
})


describe('trim_trailing_blanks', () => {

    // An assembly of the given pages, true marking a padding blank
    const make_assembly = (flags:boolean[]):Assembly<FakeDoc> => {
        const blank = {label: 'blank', pages: 1, source: ''}
        const content = {label: 'content', pages: 1, source: ''}
        return {
            pages: flags.map(is_blank => ({doc: is_blank ? blank : content, index: 0})),
            blank: {left: blank, right: blank},
            blank_flags: [...flags],
            toc: null,
        }
    }

    it('drops only the run of blanks at the very end', () => {
        const assembly = make_assembly([false, true, false, true, true])
        trim_trailing_blanks(assembly)
        expect(assembly.blank_flags).toEqual([false, true, false])
        expect(assembly.pages).toHaveLength(3)
    })

    it('never empties a document entirely', () => {
        const assembly = make_assembly([true, true])
        trim_trailing_blanks(assembly)
        expect(assembly.pages).toHaveLength(1)
    })
})


describe('assemble_reading_preview', () => {

    it('ends a booklet on its pinned last page, padded to the printed sheet', async () => {
        // A booklet reads as a book, but prints on 4-page sheets, so the text page lands on 4
        const request = make_request({arrangement: 'booklet', last_item_at_end: true,
            content: [make_title(), make_custom()]})
        const {assembly, reading_request} = await assemble_reading_preview(request, fake_backend())
        expect(reading_request.arrangement).toBe('book')
        expect(read_pages(assembly))
            .toEqual(['title alt-left', 'blank alt-right', 'blank alt-left', 'custom alt-right'])
    })

    it('trims a clipped window\'s trailing blanks rather than inventing an ending', async () => {
        // A recto title with a blank back would otherwise end on that blank
        const request = make_request({arrangement: 'book', preview_clipped: true,
            titlepage: {...TEST_TITLEPAGE, blank_back: true}, content: [make_title()]})
        const {assembly} = await assemble_reading_preview(request, fake_backend())
        expect(read_pages(assembly)).toEqual(['title alt-left'])
    })
})
