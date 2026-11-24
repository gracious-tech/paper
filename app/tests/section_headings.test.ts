// fetch.bible's shared section headings (section_headings.ts): which language's file a book gets,
// looking a passage's section up by verse, and falling back to none when the data is missing,
// malformed or offline. fetch.bible is a stand-in here, serving the files each test gives it

import {describe, it, expect, afterEach, vi} from 'vitest'

import {reset_content, set_translations} from './stubs/content'


// Malformed data is reported, which the tests only need to see asked for
vi.mock('@/services/errors', () => ({report_error: vi.fn()}))


import {SectionHeadings, fetch_bible_section_headings, fetch_section_headings,
    reset_section_headings, section_headings_id} from '@/services/section_headings'
import {report_error} from '@/services/errors'


import type {SectionHeading} from '@/services/section_headings'


// A section from "c:v" to "c:v"
function section(start:string, end:string, heading:string):SectionHeading {
    const [start_chapter, start_verse] = start.split(':').map(Number) as [number, number]
    const [end_chapter, end_verse] = end.split(':').map(Number) as [number, number]
    return {start_chapter, start_verse, end_chapter, end_verse, heading}
}


// Mark's opening sections in Vietnamese, chapter 1 broken where the BSB breaks it, plus Matthew 17
// around the verse many translations omit (17:21)
const VIE_SECTIONS = {
    mrk: [section('1:1', '1:8', 'Sứ Mạng của Giăng'), section('1:9', '1:11', 'Chúa Giê-xu Chịu Báp-têm'),
        section('1:12', '1:13', 'Chúa Giê-xu Chịu Cám Dỗ')],
    mat: [section('17:14', '17:21', 'Chữa Lành Cậu Bé'), section('17:22', '17:23', 'Báo Trước')],
}


// What fetch.bible publishes: Vietnamese, English, and Chinese in two scripts
const INDEX = {eng: {language: 'eng'}, vie: {language: 'vie'},
    cmn_hans: {language: 'cmn', script: 'Hans'}, cmn_hant: {language: 'cmn', script: 'Hant'}}


// Serve fetch.bible's headings: the index and the given files by name (anything else a 404),
// returning the stand-in to count calls on
function serve(files:Record<string, unknown>):ReturnType<typeof vi.fn> {
    const fetch = vi.fn(async (url:string) => {
        const name = url.split('/sections/headings/')[1] ?? ''
        const body = name === 'index.json' ? INDEX : files[name]
        return body === undefined ? new Response('', {status: 404})
            : new Response(JSON.stringify(body))
    })
    vi.stubGlobal('fetch', fetch)
    return fetch
}


afterEach(() => {
    reset_content()
    reset_section_headings()
    vi.unstubAllGlobals()
    vi.mocked(report_error).mockClear()
})


describe('section_headings_id', () => {

    it('picks the file for a language, and none for a language without one', () => {
        expect(section_headings_id(INDEX, 'vie')).toBe('vie')
        expect(section_headings_id(INDEX, 'spa')).toBe(null)
    })

    it('picks a language\'s file by script where it has several', () => {
        expect(section_headings_id(INDEX, 'cmn-Hant')).toBe('cmn_hant')
        expect(section_headings_id(INDEX, 'cmn-Hans')).toBe('cmn_hans')
        // Neither when the translation doesn't say which
        expect(section_headings_id(INDEX, 'cmn')).toBe(null)
    })

    it('takes a language\'s only file whatever script a translation names', () => {
        expect(section_headings_id(INDEX, 'vie-Latn')).toBe('vie')
        // but never another script's
        expect(section_headings_id({cmn_hans: INDEX.cmn_hans}, 'cmn-Hant')).toBe(null)
    })
})


describe('SectionHeadings', () => {

    const headings = new SectionHeadings(VIE_SECTIONS)

    it('lists a book\'s sections in order, and none for a book it lacks', () => {
        expect(headings.get_sections('mrk').map(item => item.heading))
            .toEqual(['Sứ Mạng của Giăng', 'Chúa Giê-xu Chịu Báp-têm', 'Chúa Giê-xu Chịu Cám Dỗ'])
        expect(headings.get_sections('gen')).toEqual([])
    })

    it('finds the section a verse falls in, its first and last verses included', () => {
        expect(headings.get_for_verse('mrk', 1, 9)?.heading).toBe('Chúa Giê-xu Chịu Báp-têm')
        expect(headings.get_for_verse('mrk', 1, 11)?.heading).toBe('Chúa Giê-xu Chịu Báp-têm')
        expect(headings.get_for_verse('mrk', 1, 20)).toBe(null)
        expect(headings.get_for_verse('gen', 1, 1)).toBe(null)
    })

    // Ranges are in standard versification, so a translation that omits Matthew 17:21 still
    // finds its section by the number, and the section still starts where the BSB's does
    it('finds the section of a verse a translation omits', () => {
        expect(headings.get_for_verse('mat', 17, 21)?.heading).toBe('Chữa Lành Cậu Bé')
        expect(headings.heading_for('mat', section('17:14', '17:21', ''))).toBe('Chữa Lành Cậu Bé')
    })

    it('heads a passage by its own section, else the section it starts in', () => {
        expect(headings.heading_for('mrk', section('1:9', '1:11', ''))).toBe('Chúa Giê-xu Chịu Báp-têm')
        // A story narrowed from its section, starting partway in
        expect(headings.heading_for('mrk', section('1:4', '1:8', ''))).toBe('Sứ Mạng của Giăng')
        expect(headings.heading_for('gen', section('1:1', '1:5', ''))).toBe(null)
    })
})


describe('fetch_section_headings', () => {

    it('fetches a language\'s headings once', async () => {
        const fetch = serve({'vie.json': {language: 'vie', sections: VIE_SECTIONS}})
        const first = await fetch_section_headings('vie')
        expect(first?.get_for_verse('mrk', 1, 12)?.heading).toBe('Chúa Giê-xu Chịu Cám Dỗ')
        expect(await fetch_section_headings('vie')).toBe(first)
        expect(fetch.mock.calls.map(([url]) => url)).toEqual([
            'http://localhost:8430/sections/headings/index.json',
            'http://localhost:8430/sections/headings/vie.json'])
    })

    it('has none for a language fetch.bible hasn\'t headed, nor for no language', async () => {
        const fetch = serve({})
        expect(await fetch_section_headings('spa')).toBe(null)
        expect(await fetch_section_headings(undefined)).toBe(null)
        expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('has none when offline, and tries again next time', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
        expect(await fetch_section_headings('vie')).toBe(null)
        serve({'vie.json': {language: 'vie', sections: VIE_SECTIONS}})
        expect(await fetch_section_headings('vie')).not.toBe(null)
        await vi.dynamicImportSettled()  // the report's module loads on demand
        expect(report_error).not.toHaveBeenCalled()
    })

    it('reports a malformed file and has none', async () => {
        serve({'vie.json': {language: 'vie', sections: {mrk: [{...VIE_SECTIONS.mrk[0], heading: ' '}]}}})
        expect(await fetch_section_headings('vie')).toBe(null)
        await vi.dynamicImportSettled()  // the report's module loads on demand
        expect(report_error).toHaveBeenCalledOnce()
    })

    it('reads a translation\'s language', async () => {
        set_translations(['vie_bib', 'spa_rvr'])
        serve({'vie.json': {language: 'vie', sections: VIE_SECTIONS}})
        expect((await fetch_bible_section_headings('vie_bib'))?.get_sections('mrk')).toHaveLength(3)
        expect(await fetch_bible_section_headings('spa_rvr')).toBe(null)
        expect(await fetch_bible_section_headings('unknown')).toBe(null)
    })
})
