
import {execFile} from 'node:child_process'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'

import {describe, it, expect} from 'vitest'

import {generate_typst} from '../src/index.js'
// The facing layout's generator isn't exported, and only a real compile shows what its pages read
import {generate_typst_facing} from '../../typst/src/generate.js'
import {make_passage, make_request, TEST_FEATURES} from '../../typst/tests/fixtures.js'

import type {TypstPassage, TypstRequest} from 'paper-bible-typst'


const run = promisify(execFile)

// What each page's running heading reads, whichever side it's on: the chapter of the first verse
// starting on it (a verso's) and the last chapter starting on it (a recto's, and the second
// translation's in a facing layout), as the header and footer call it
interface PageChapters {
    page:number
    first:number
    last:number
    last2:number
}

// A page foreground reporting each page's chapters, set ahead of the document's own page setup
const REPORT = `#set page(foreground: context [#metadata((page: here().page(),
    first: pb-running-chapter(false, 1), last: pb-running-chapter(true, 1),
    last2: pb-running-chapter(true, 1, second: true)))<report>])
`

// Compile generated source and read back every page's chapters, plus the page of each `<probe>`
// placed in the content
async function read_pages(source:string):Promise<{pages:PageChapters[], probes:number[]}> {
    const dir = await mkdtemp(join(tmpdir(), 'running-heads-'))
    try {
        const file = join(dir, 'input.typ')
        const probes = '\n#context [#metadata(query(<probe>).map(m => m.location().page()))<probes>]'
        await writeFile(file, source.replace('\n#set page(\n', `\n${REPORT}#set page(\n`) + probes)
        const query = async (label:string) => JSON.parse((await run('typst',
            ['query', file, label, '--field', 'value'], {maxBuffer: 1e8})).stdout) as unknown[]
        return {pages: await query('<report>') as PageChapters[],
            probes: (await query('<probes>'))[0] as number[]}
    } finally {
        await rm(dir, {recursive: true, force: true})
    }
}

// A request for one passage with a running heading, in the given chapter style (null hiding
// chapter numbers)
function heading_request(passage:Partial<TypstPassage>,
        style:TypstRequest['features']['show_chapters_style']|null = 'divider'):TypstRequest {
    return make_request({
        running_headings: true, running_pages: true, running_position: 'header',
        features: {...TEST_FEATURES, show_chapters: style !== null,
            show_chapters_style: style ?? 'divider'},
        content: [make_passage({show_headings: false, show_footnotes: false, ...passage})],
    })
}


describe('running heading chapters', () => {

    // A page's header is laid out before its body, so a chapter opening a page used to head it
    // with the chapter before, and a recto showed the chapter it opened in rather than its last
    it('heads a verso with its first verse\'s chapter and a recto with its last chapter', async () => {
        for (const style of ['divider', 'inline', 'heading', 'float', null] as const) {
            const {pages} = await read_pages(generate_typst(heading_request({bibles: [{content:
                '#ch(1)\n#vn(1)One. #vn(2)Two.\n\n#pagebreak()\n'
                + '#ch(2)\n#vn(1)Three.\n\n#pagebreak()\n'
                + '#vn(2)Four.\n\n#ch(3)\n#vn(1)Five.'}]}, style)))
            expect(pages.map(p => [p.page, p.first, p.last]), String(style)).toEqual([
                [1, 1, 1],
                // Chapter 2 opens the page: its first verse is chapter 2's
                [2, 2, 2],
                // Chapter 3 starts partway down: the page opens in 2 and ends in 3
                [3, 2, 3],
            ])
        }
    }, 60000)

    // The verse a page opens partway through doesn't count: the first verse starting on it does
    it('heads a page with the chapter after a verse spilling onto it', async () => {
        const {pages, probes} = await read_pages(generate_typst(heading_request({bibles: [{content:
            `#ch(1)\n#vn(1)#lorem(40)\n\n#vn(2)#lorem(500)#metadata(none)<probe>\n\n`
            + '#ch(2)\n#vn(1)Two.'}]})))
        const spill = probes[0]!
        expect(spill).toBeGreaterThan(1)
        for (const page of pages.filter(p => p.page > 1 && p.page <= spill)) {
            expect(page.first, `page ${page.page}`).toBe(2)
        }
        expect(pages.find(p => p.page === spill)!.last).toBe(2)
        expect(pages.find(p => p.page === spill - 1)!.last).toBe(1)
    }, 60000)

    // A state update in a grid row spanning pages counts from the row's start, so a chapter's
    // whole row read as the next chapter once its last verse was marked; marks by page don't
    it('keeps a long side-by-side row\'s pages in its own chapter', async () => {
        const content = (name:string) => `#ch(1)\n#vn(1)${name} #lorem(700)\n\n`
            + `#vn(2)Last of one.#metadata(none)<probe>\n\n#ch(2)\n#vn(1)${name} two.`
        const {pages, probes} = await read_pages(generate_typst(heading_request({
            bibles: [{content: content('A')}, {content: content('B')}],
            multi_layout: 'columns', multi_align: 'chapter'})))
        const last_verse = probes[0]!
        expect(last_verse).toBeGreaterThan(2)
        for (const page of pages.filter(p => p.page <= last_verse)) {
            expect(page.first, `page ${page.page}`).toBe(1)
            expect(page.last, `page ${page.page}`).toBe(page.page < pages.length ? 1 : 2)
        }
    }, 60000)

    // The second translation's chapter can open a row before the primary's; the spread's left
    // half follows the primary, and the right half the second, as that's what it shows
    it('reads each facing half\'s chapters from the translation set there', async () => {
        const one = '#ch(1)\n#vn(1)One.\n\n#ch(2)\n#vn(1)Two.'
        const request = heading_request({}, 'divider')
        const passage = make_passage({show_headings: false, show_footnotes: false,
            multi_layout: 'alternate', multi_align: 'verse',
            bibles: [{content: one}, {content: one}]})
        const source = generate_typst_facing(request, passage)
        expect(source).toContain('pb-running-chapter(true, 1, second: true)')
        const {pages} = await read_pages(source)
        expect(pages.map(p => [p.first, p.last, p.last2])).toEqual([[1, 2, 2]])
    }, 60000)
})
