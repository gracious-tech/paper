// The contents page's markup (content_toc.ts)

import {describe, it, expect} from 'vitest'

import {gen_toc} from '../src/content_toc.js'
import {make_toc} from './fixtures.js'


describe('gen_toc', () => {

    // `count` plain entries
    const entries = (count:number) => Array.from({length: count},
        (_, i) => ({text: `Book ${i}`, group: false, target: `p${i}`}))

    it('spaces a short list at least 1.5 lines, a long one at the document\'s', () => {
        const pitch = '#set par(leading: 1.5 * 10pt, spacing: 1.5 * 10pt)'
        expect(gen_toc(make_toc({entries: entries(15)}), 'serif', '10pt', 1.2)).toContain(pitch)
        expect(gen_toc(make_toc({entries: entries(16)}), 'serif', '10pt', 1.2))
            .not.toContain('leading:')
        // Already looser than that
        expect(gen_toc(make_toc({entries: entries(3)}), 'serif', '10pt', 1.8))
            .not.toContain('leading:')
    })

    it('prints each known page number, and "?" for one it doesn\'t know', () => {
        const markup = gen_toc(make_toc({entries: entries(2), numbers: {p0: 7}}), 'serif',
            '10pt', 1.5)
        expect(markup).toContain('align(end)[7]')
        expect(markup).toContain('align(end)[?]')
    })

    it('sets a group heading as a bold subheading, with no page number', () => {
        const markup = gen_toc(make_toc({entries: [{text: 'Law', group: true, target: 't1'}],
            numbers: {t1: 3}}), 'serif', '10pt', 1.5)
        expect(markup).toContain('#text(weight: 700)[Law]')
        expect(markup).not.toContain('align(end)[3]')
        expect(markup).not.toContain('repeat(')
    })

    it('leaves the heading off when it has none, and escapes markup in lines', () => {
        const markup = gen_toc(make_toc({title: '', entries: [
            {text: 'Notes #1 [draft]', group: false, target: 'n1'}]}), 'serif', '10pt', 1.5)
        expect(markup).not.toContain('weight: 700, size')
        expect(markup).toContain('Notes \\#1 \\[draft\\]')
    })
})
