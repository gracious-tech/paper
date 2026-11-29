// fetch.bible's shared section headings (section_headings.ts): a passage headed by them in place
// of its translation's own, and fetching them once with a fallback to none

import {describe, it, expect, afterEach, vi} from 'vitest'
import {PassageReference} from '@gracious.tech/fetch-client'

import {SectionHeadingsSource, passage_with_section_headings, without_own_headings}
    from '../src/section_headings.js'

import type {BibleBookTypst} from '@gracious.tech/fetch-client'
import type {SectionHeading} from '../src/section_headings.js'


// A section from "c:v" to "c:v"
function section(start:string, end:string, heading:string):SectionHeading {
    const [start_chapter, start_verse] = start.split(':').map(Number) as [number, number]
    const [end_chapter, end_verse] = end.split(':').map(Number) as [number, number]
    return {start_chapter, start_verse, end_chapter, end_verse, heading}
}


// Mark 1-2 broken as the BSB breaks it (2:1 a new section, and so a new chapter's)
const SECTIONS = [section('1:1', '1:11', 'The Mission'), section('1:12', '1:15', 'The Temptation'),
    section('1:16', '2:12', 'Disciples & [Healing]'), section('2:13', '2:17', 'Levi')]


// A book whose every passage is one line naming its range, carrying the translation's own
// headings where a translation would (a chapter opens on its marker, then any heading), and the
// ranges asked for, so a test can see where it was cut
function book(own:Record<string, string> = {}):BibleBookTypst & {asked:string[]} {
    const asked:string[] = []
    return {
        asked,
        get_passage: (sc:number, sv:number, ec:number, ev:number) => {
            asked.push(`${sc}:${sv}-${ec}:${ev}`)
            const chapter = sv === 1 ? `#ch(${sc})\n` : ''
            return `${chapter}${own[`${sc}:${sv}`] ?? ''}#vn(${sv})${sc}:${sv}-${ec}:${ev} text`
        },
    } as unknown as BibleBookTypst & {asked:string[]}
}


// A passage's reference
function ref(start_chapter:number|null, start_verse:number|null, end_chapter:number|null,
        end_verse:number|null):PassageReference {
    return new PassageReference({book: 'mrk', start_chapter, start_verse, end_chapter, end_verse})
}


describe('passage_with_section_headings', () => {

    it('cuts a passage at each section in it, heading every part', () => {
        const instance = book()
        expect(passage_with_section_headings(instance, ref(1, 12, 2, 14), SECTIONS)).toBe([
            '== The Temptation\n#vn(12)1:12-1:15 text',
            // Escaped, so its characters print as they are
            '== Disciples & \\[Healing\\]\n#vn(16)1:16-2:12 text',
            '== Levi\n#vn(13)2:13-2:14 text',
        ].join('\n'))
        // Each part ends on the verse before the next starts
        expect(instance.asked).toEqual(['1:12-1:15', '1:16-2:12', '2:13-2:14'])
    })

    it('heads a chapter\'s opening section after its marker', () => {
        const parts = passage_with_section_headings(book(), ref(1, 1, 1, 11), SECTIONS)
        expect(parts).toBe('#ch(1)\n== The Mission\n#vn(1)1:1-1:11 text')
    })

    it('ends a part on the chapter before\'s last verse when the next opens a chapter', () => {
        const sections = [section('1:1', '1:45', 'One'), section('2:1', '2:12', 'Two')]
        const instance = book()
        passage_with_section_headings(instance, ref(1, 1, 2, 12), sections)
        // Verse 0 of chapter 2, which fetch-client reads as the end of chapter 1
        expect(instance.asked).toEqual(['1:1-2:0', '2:1-2:12'])
    })

    it('leaves a passage starting partway into a section unheaded until the next', () => {
        const parts = passage_with_section_headings(book(), ref(1, 9, 1, 13), SECTIONS)
        expect(parts).toBe('#vn(9)1:9-1:11 text\n== The Temptation\n#vn(12)1:12-1:13 text')
    })

    it('takes a whole book to its last section\'s end', () => {
        const instance = book()
        passage_with_section_headings(instance, ref(null, null, null, null), SECTIONS)
        expect(instance.asked.at(-1)).toBe('2:13-2:17')
    })

    it('drops the translation\'s own headings, major ones and reference ranges included', () => {
        const instance = book({
            '1:1': '= BOOK I\n#d[Mark 1–2]\n== Own heading\n#sr[(Matthew 3:1–12)]\n',
            '1:12': '=== Minor\n',
        })
        expect(passage_with_section_headings(instance, ref(1, 1, 1, 15), SECTIONS)).toBe(
            '#ch(1)\n== The Mission\n#vn(1)1:1-1:11 text\n== The Temptation\n#vn(12)1:12-1:15 text')
    })

    it('keeps a descriptive title that isn\'t a major heading\'s range', () => {
        const instance = book({'1:1': '#d[#vn(1)A psalm of David.]\n'})
        expect(passage_with_section_headings(instance, ref(1, 1, 1, 11), SECTIONS))
            .toContain('== The Mission\n#d[#vn(1)A psalm of David.]')
    })

    it('skips a part the translation has no verses of, heading and all', () => {
        const instance = {get_passage: (sc:number, sv:number) => sv === 12 ? '' : `#vn(${sv})x`}
        expect(passage_with_section_headings(instance as unknown as BibleBookTypst,
            ref(1, 1, 1, 20), SECTIONS)).toBe('== The Mission\n#vn(1)x\n== Disciples & \\[Healing\\]\n#vn(16)x')
    })
})


describe('without_own_headings', () => {

    it('leaves a paragraph break where a chapter\'s opening heading was', () => {
        // The BSB's Revelation 2:29-3:1, where only the heading ended chapter 2's last paragraph
        expect(without_own_headings(
            '#lf[#vn(29)churches.]\n#ch(3)\n== To the Church in Sardis\n#vn(1)To the angel'))
            .toBe('#lf[#vn(29)churches.]\n#ch(3)\n\n#vn(1)To the angel')
    })

    it('leaves a paragraph break where a mid-chapter heading was', () => {
        expect(without_own_headings('#lf[evening.]\n== The Second Day\n#lf[#vn(6)And God'))
            .toBe('#lf[evening.]\n\n#lf[#vn(6)And God')
    })

    it('drops major headings and reference ranges, keeping a psalm\'s own title', () => {
        expect(without_own_headings(
            '#ch(1)\n= BOOK I\n#d[Psalms 1–41]\n== Own\n#sr[(Mark 1)]\n#d[#vn(1)Of David.]\n'))
            .toBe('#ch(1)\n\n\n\n#d[#vn(1)Of David.]\n')
    })
})


describe('SectionHeadingsSource', () => {

    const ENDPOINT = 'https://fetch.example/'
    const INDEX = {eng: {language: 'eng'}}
    const ENG = {language: 'eng', sections: {mrk: SECTIONS}}

    // Serve the index and English, anything else a 404
    function serve(files:Record<string, unknown>):ReturnType<typeof vi.fn> {
        const fetch = vi.fn(async (url:string) => {
            const body = files[url.replace(`${ENDPOINT}sections/headings/`, '')]
            return body === undefined ? new Response('', {status: 404})
                : new Response(JSON.stringify(body))
        })
        vi.stubGlobal('fetch', fetch)
        return fetch
    }

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('fetches a language\'s headings once', async () => {
        const fetch = serve({'index.json': INDEX, 'eng.json': ENG})
        const source = new SectionHeadingsSource(ENDPOINT)
        const first = await source.fetch('eng')
        expect(first?.get_sections('mrk')).toHaveLength(4)
        expect(await source.fetch('eng')).toBe(first)
        expect(fetch).toHaveBeenCalledTimes(2)
    })

    it('fetches again once stale', async () => {
        const fetch = serve({'index.json': INDEX, 'eng.json': ENG})
        vi.useFakeTimers()
        try {
            const source = new SectionHeadingsSource(ENDPOINT, 1000)
            await source.fetch('eng')
            vi.advanceTimersByTime(1001)
            await source.fetch('eng')
            expect(fetch).toHaveBeenCalledTimes(4)
        } finally {
            vi.useRealTimers()
        }
    })

    it('reports a malformed file and has none', async () => {
        serve({'index.json': INDEX, 'eng.json': {language: 'eng', sections: {mrk: [{}]}}})
        const on_malformed = vi.fn()
        expect(await new SectionHeadingsSource(ENDPOINT, null, on_malformed).fetch('eng'))
            .toBe(null)
        expect(on_malformed).toHaveBeenCalledTimes(1)
    })
})
