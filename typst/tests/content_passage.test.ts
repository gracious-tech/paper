
import {describe, it, expect} from 'vitest'

import {gen_passage, inline_chapter_numbers, mark_chapter_ends, passage_columns,
    max_chapter_in_content} from '../src/content_passage.js'
import {CHAPTER_HEADING_LEVEL, SECTION_HEADING_LEVELS} from '../src/helpers.js'
import {gen_locale_args} from '../src/lang.js'
import {make_passage, make_title, TEST_PAGE, TEST_PAGE_BLEED} from './fixtures.js'

import type {ChapterStyle} from '../src/content_passage.js'
import type {PageConfig, TypstPassage} from '../src/types.js'


// Default font args for tests that don't care about them (most — only the
// multi-bible grid tests below actually exercise the second-cell font override)
const FONT_SIZE = '10pt'
const FONT_TEXT2 = 'Crimson Pro'
const FONT_HEADINGS2 = 'Crimson Pro'
const FONT_SIZE2 = '10pt'
const FONT_FALLBACKS:string[] = []
const LINE_HEIGHT = 1.75
const LINE_HEIGHT2 = 1

function call(
    passage:TypstPassage, font_text2 = FONT_TEXT2, font_headings2 = FONT_HEADINGS2,
    font_fallbacks = FONT_FALLBACKS, font_size2 = FONT_SIZE2, line_height = LINE_HEIGHT,
    chapter_style:ChapterStyle = 'none', poetry_outdent = true, locale2 = '',
    line_height2 = LINE_HEIGHT2, chapter_first = false, chapter_ends = false,
):string {
    return gen_passage(passage, TEST_PAGE, 'padded', FONT_SIZE, font_text2, font_headings2,
        font_size2, font_fallbacks, locale2, line_height, line_height2, chapter_style,
        chapter_first, poetry_outdent, chapter_ends)
}


describe('gen_passage', () => {

    // Note: chapter (#ch), verse (#vn) and words-of-Jesus (#wj) markers are now defined
    // document-wide in the preamble \u2014 see preamble.test.ts for their coverage.

    // --- Heading rules ---

    describe('heading rules', () => {

        it('generates heading show rules when show_headings is true', () => {
            const result = call(make_passage({show_headings: true}))
            expect(result).toContain('#show heading.where(level: 1)')
            expect(result).toContain('#show heading.where(level: 2)')
            expect(result).toContain('#show heading.where(level: 3)')
        })

        it('hides only the content\'s own heading levels when show_headings is false', () => {
            const result = call(make_passage({show_headings: false}))
            // Each still ends its paragraph, as fetch.bible's markup often has nothing else there
            for (const level of SECTION_HEADING_LEVELS) {
                expect(result).toContain(`#show heading.where(level: ${level}): it => parbreak()`)
            }
            // The 'heading' chapter style has its own level and keeps rendering — it's governed
            // by the chapter settings, not this one
            expect(result).not.toContain(
                `#show heading.where(level: ${CHAPTER_HEADING_LEVEL}): it => parbreak()`)
            expect(result).toContain(`#show heading.where(level: ${CHAPTER_HEADING_LEVEL}):`)
        })

        it('hides a hidden major heading\'s range with it, renamed to #mr', () => {
            const content = '#ch(1)\n= BOOK I\n#d[Psalms 1–41]\n== Two Paths\n#d[#vn(1)Of David.]'
            const hidden = call(make_passage({show_headings: false, bibles: [{content}]}))
            expect(hidden).toContain('= BOOK I\n#mr[Psalms 1–41]\n')
            // A psalm's own title isn't a major heading's range, and stays
            expect(hidden).toContain('#d[#vn(1)Of David.]')
            expect(call(make_passage({show_headings: true, bibles: [{content}]})))
                .toContain('= BOOK I\n#d[Psalms 1–41]\n')
            // Both translations of the side-by-side layout
            const grid = call(make_passage({show_headings: false, multi_layout: 'columns',
                bibles: [{content}, {content}]}))
            expect(grid.match(/#mr\[Psalms 1–41\]/g)).toHaveLength(2)
        })

        // Every heading level, the chapter heading's included, while unset adds no fill so
        // they keep the text's colour
        it('colours every heading level when a heading colour is set', () => {
            const result = call(make_passage({headings_color: '#336699'}))
            for (const level of [1, 2, 3, CHAPTER_HEADING_LEVEL]) {
                const start = result.indexOf(`#show heading.where(level: ${level}):`)
                const rule = result.slice(start, result.indexOf('it.body)', start))
                expect(rule).toContain('fill: rgb("#336699")')
            }
            expect(call(make_passage({headings_color: null}))).not.toContain('fill:')
        })

        it('styles the chapter heading level whether or not headings are shown', () => {
            for (const show_headings of [true, false]) {
                const result = call(make_passage({show_headings}))
                expect(result).toContain(`#show heading.where(level: ${CHAPTER_HEADING_LEVEL}):`)
            }
        })

        // The chapter heading's rule, up to the next heading rule
        const chapter_rule = (overrides:Partial<TypstPassage>) => {
            const result = call(make_passage(overrides))
            const start = result.indexOf(`#show heading.where(level: ${CHAPTER_HEADING_LEVEL}):`)
            return result.slice(start, result.indexOf('#show heading.where', start + 1))
        }

        it('aligns the chapter heading like the section headings', () => {
            expect(chapter_rule({headings_align: 'center'})).toContain('set align(center)')
            expect(chapter_rule({headings_align: 'start'})).not.toContain('set align(center)')
        })

        it('never italicises the chapter heading, as it can the section headings', () => {
            expect(chapter_rule({headings_italic: true})).toContain('style: "normal"')
            expect(call(make_passage({headings_italic: true}))).toContain('style: "italic"')
        })

        it('level 2 headings are italic', () => {
            const result = call(make_passage({show_headings: true}))
            // Level 2 rule should contain italic
            const level2_match = result.match(
                /#show heading\.where\(level: 2\)[\s\S]*?style: "italic"/,
            )
            expect(level2_match).not.toBeNull()
        })

        it('centres major headings only', () => {
            const result = call(make_passage({show_headings: true}))
            const level1 = result.match(/#show heading\.where\(level: 1\)[\s\S]*?\n}/)?.[0]
            const level2 = result.match(/#show heading\.where\(level: 2\)[\s\S]*?\n}/)?.[0]
            expect(level1).toContain('set align(center)')
            expect(level2).not.toContain('align')
        })

        it('defines the reference ranges under headings, aligned like their heading', () => {
            // fetch.bible emits #mr/#sr on the line after a heading; leaving either undefined
            // fails the whole compile
            const result = call(make_passage({show_headings: true}))
            const mr = result.match(/#let mr\(c, \.\.rest\) = \{[\s\S]*?\n}/)?.[0]
            const sr = result.match(/#let sr\(c, \.\.rest\) = \{[\s\S]*?\n}/)?.[0]
            expect(mr).toContain('emph(c)')
            expect(mr).toContain('set align(center)')
            expect(sr).toContain('emph(c)')
            expect(sr).not.toContain('align')
        })

        it('hides the reference ranges along with the headings', () => {
            const result = call(make_passage({show_headings: false}))
            expect(result).toContain('#let mr(..rest) = none')
            expect(result).toContain('#let sr(..rest) = none')
        })

        it('adds a heading\'s flattened cap height back to its leading space', () => {
            // The top-edge is flattened so a heading at a page/column top sits on the text's
            // baseline grid; mid-text the cap height goes into the v() instead
            const result = call(make_passage({show_headings: true}))
            expect(result).toContain(
                'let cap = measure(text(top-edge: "cap-height", bottom-edge: "baseline", body))')
        })

        it('drops heading leading space at a chapter, cell top, or tight flag', () => {
            // A heading immediately after a 'float' #ch or a chapter heading, first in a
            // side-by-side grid cell, or flagged as tight (opening the passage / following a
            // chapter divider) reads the shared flag(s) and skips its leading v() (see
            // gen_heading_rules)
            const result = call(make_passage({show_headings: true}))
            expect(result).toContain('if not open and not cell_top and not tight {')
            // Only the chapter-open cases keep the heading's natural top-edge
            expect(result).toContain('set text(top-edge: 0pt) if not open')
            expect(result).toContain('let open = state("ch-float-open", false).get()'
                + ' or state("ch-heading-open", false).get()')
            expect(result).toContain('state("ch-heading-open", false).update(false)')
            expect(result).toContain('state("bilingual-cell-top", false).get()')
            expect(result).toContain('state("heading-tight", false).get()')
        })

        it('flags a passage that opens with a heading, and clears the flag otherwise', () => {
            // The flag is what the heading rule above reads (see gen_passage_inner)
            const heading_first = call(make_passage({
                show_headings: true,
                bibles: [{content: '== Section\n\n#vn(1)Text'}],
            }))
            expect(heading_first).toContain('#state("heading-tight", false).update(true)')
            const text_first = call(make_passage({show_headings: true}))
            expect(text_first).toContain('#state("heading-tight", false).update(false)')
            // A hidden heading draws nothing, so it must not raise the flag either — a chapter
            // heading further down the passage would otherwise consume it
            const hidden = call(make_passage({
                show_headings: false,
                bibles: [{content: '== Section\n\n#vn(1)Text'}],
            }))
            expect(hidden).toContain('#state("heading-tight", false).update(false)')
        })

        it('tightens a chapter marker that is followed by a heading', () => {
            // The marker raises the same flag, so the heading sits one line slot below the
            // divider instead of stacking its own leading space on the divider's (see
            // tighten_chapter_before_heading)
            const result = call(make_passage({
                show_headings: true,
                bibles: [{content: '#vn(1)Text\n#ch(2)\n== Section\n\n#vn(1)More'}],
            }))
            expect(result).toContain('#ch_tight(2)\n== Section')
            // A marker opening straight into text, and one in a passage with headings hidden,
            // are both left alone
            expect(call(make_passage({
                show_headings: true,
                bibles: [{content: '#vn(1)Text\n#ch(2)\n#vn(1)More'}],
            }))).toContain('#ch(2)')
            expect(call(make_passage({
                show_headings: false,
                bibles: [{content: '#vn(1)Text\n#ch(2)\n== Section\n\n#vn(1)More'}],
            }))).toContain('#ch(2)')
        })
    })

    // --- Footnote rules ---

    describe('footnote rules', () => {

        it('shows footnotes with visible alphabetic call markers', () => {
            const result = call(make_passage({
                show_footnotes: true,
            }))
            // Alphabetic enumeration and a visible in-text mark (no empty-numbering override)
            expect(result).toContain('#set footnote(numbering: "a")')
            expect(result).not.toContain('numbering: it => []')
        })

        // Entry styling belongs to the preamble — a footnote.entry rule emitted from a passage's
        // scoped block is silently ignored by Typst (see gen_preamble's footnote area note)
        it('never styles footnote entries from the passage block', () => {
            for (const show_footnotes of [true, false]) {
                expect(call(make_passage({show_footnotes}))).not.toContain('footnote.entry')
            }
        })

        it('hides footnotes entirely when show_footnotes is false', () => {
            const result = call(make_passage({show_footnotes: false}))
            // Shadow the footnote function so notes (call, entry, and separator) never render
            expect(result).toContain('#let footnote(..args) = none')
        })
    })

    // --- Column layout ---

    describe('columns', () => {

        // Columns are set at page level by generate_typst (see gen_page_columns there) —
        // gen_passage itself must never emit a #columns block (a book-length block region
        // made footnote layout explode in memory)

        it('never emits a #columns block', () => {
            const result = call(make_passage({columns: 2}))
            expect(result).not.toContain('#columns(')
        })

        it('passage_columns honors a forced column count', () => {
            expect(passage_columns(make_passage({columns: 2, book: 'gen'}))).toBe(2)
            expect(passage_columns(make_passage({columns: 1, book: 'psa'}))).toBe(1)
        })

        it('passage_columns auto-detects by book', () => {
            expect(passage_columns(make_passage({columns: 'auto', book: 'psa'}))).toBe(2)
            expect(passage_columns(make_passage({columns: 'auto', book: 'gen'}))).toBe(1)
        })

        it('passage_columns never combines with a multi-translation layout', () => {
            for (const multi_layout of ['columns', 'alternate'] as const) {
                expect(passage_columns(make_passage({
                    columns: 2,
                    bibles: [{content: 'a'}, {content: 'b'}],
                    multi_layout,
                }))).toBe(1)
            }
        })

        // These only vary the column count and chapter style, so every font arg is a default
        const columned_chapters = (columns:1|2, chapter_style:ChapterStyle) =>
            call(make_passage({columns}), FONT_TEXT2, FONT_HEADINGS2, FONT_FALLBACKS, FONT_SIZE2,
                LINE_HEIGHT, chapter_style)

        it('swaps the float chapter numeral for a divider in two columns', () => {
            // A page column has no margin to hang the numeral in — it would land in the
            // inter-column gutter and overprint the neighbouring column
            const result = columned_chapters(2, 'float')
            expect(result).toContain('#let ch = ch_columns')
            expect(result).toContain('#let ch_tight = ch_columns_tight')
        })

        it('keeps the float chapter numeral in a single column', () => {
            expect(columned_chapters(1, 'float')).not.toContain('#let ch = ch_columns')
        })

        it('leaves the other chapter styles alone in two columns', () => {
            // Only the float style needs horizontal room of its own
            for (const style of ['divider', 'heading', 'none'] as const) {
                expect(columned_chapters(2, style)).not.toContain('#let ch = ch_columns')
            }
        })
    })

    // --- Poetry indent ---

    describe('poetry indent', () => {

        it('keeps the prose first-line indent for poetry books', () => {
            const result = call(make_passage({book: 'psa'}))
            expect(result).not.toContain('first-line-indent: 0em')
        })

        it('keeps default indent for non-poetry books', () => {
            const result = call(make_passage({book: 'gen'}))
            expect(result).not.toContain('first-line-indent: 0em')
        })

        it('outdents poetry levels for poetry books', () => {
            const result = call(make_passage({book: 'psa'}))
            expect(result).toContain('#let q(n, c, ..rest) = q_base(n, c, base: 1)')
            expect(result).toContain('#let qm(n, c, ..rest) = qm_base(n, c, base: 1)')
        })

        it('leaves poetry levels alone for non-poetry books', () => {
            const result = call(make_passage({book: 'gen'}))
            expect(result).not.toContain('q_base(n, c, base: 1)')
        })

        it('respects poetry_outdent = false even for poetry books', () => {
            const result = call(make_passage({book: 'psa'}), undefined, undefined, undefined,
                undefined, undefined, 'none', false)
            expect(result).not.toContain('q_base(n, c, base: 1)')
        })
    })

    // --- Multi-bible aligned grids ---

    describe('multi-bible aligned grids', () => {

        it('renders a grid for 2 bibles with columns layout', () => {
            const result = call(make_passage({
                bibles: [
                    {content: '#vn(1)Bible 1 content'},
                    {content: '#vn(1)Bible 2 content'},
                ],
                multi_layout: 'columns',
            }))
            expect(result).toContain('#grid(')
            expect(result).toContain('columns: (1fr, 1fr)')
            expect(result).toContain('Bible 1 content')
            expect(result).toContain('Bible 2 content')
        })

        it('emits one separate grid per alignment row, never one passage-length grid', () => {
            // Two chapters of two paragraphs each — paragraph alignment must yield 4 grids
            // (a single many-row grid is one layout container and reintroduces the footnote
            // memory blowup)
            const content = (name:string) => `#ch(1)\n\n#vn(1)${name} one one.\n\n`
                + `#vn(2)${name} one two.\n\n#ch(2)\n\n#vn(1)${name} two one.\n\n`
                + `#vn(2)${name} two two.`
            const result = call(make_passage({
                bibles: [{content: content('A')}, {content: content('B')}],
                multi_layout: 'columns',
                multi_align: 'paragraph',
            }))
            expect((result.match(/#grid\(/g) ?? []).length).toBe(4)
        })

        it('adds a top margin before a heading-initial row, but not the first row', () => {
            // Primary opens straight into a verse; a later paragraph starts with a section
            // heading. The heading's own leading v() is suppressed at a cell top, so the row
            // gets a weak spacer instead — and the opening row never does.
            const a = '#ch(1)\n\n#vn(1)Alpha one.\n\n== A Section\n#vn(2)Alpha two.'
            const b = '#ch(1)\n\n#vn(1)Beta one.\n\n#vn(2)Beta two.'
            const result = call(make_passage({
                bibles: [{content: a}, {content: b}],
                multi_layout: 'columns',
                multi_align: 'paragraph',
            }))
            // Exactly one row-level spacer, and it sits before the second grid (not the first)
            const spacers = result.match(/#v\([\d.]+em, weak: true\)/g) ?? []
            expect(spacers.length).toBe(1)
            const first_grid = result.indexOf('#grid(')
            expect(result.indexOf(spacers[0]!)).toBeGreaterThan(first_grid)
        })

        it('flags the cell top only for a cell that opens with a heading', () => {
            // Flagging a cell whose heading isn't at its top would flatten that heading against
            // the text above it (the flag suppresses the heading's leading space and top-edge)
            const a = '#ch(1)\n\n== A Section\n#vn(1)Alpha one.\n\n== Another\n#vn(2)Alpha two.'
            const b = '#ch(1)\n\n#vn(1)Beta one.\n\n#vn(2)Beta two.'
            const result = call(make_passage({
                bibles: [{content: a}, {content: b}],
                multi_layout: 'columns',
                multi_align: 'verse',
            }))
            // Both of the primary's cells open with a heading, neither of the second's do
            const flags = [...result.matchAll(
                /height: 0pt\)\n#state\("bilingual-cell-top", false\)\.update\((\w+)\)/g)]
                .map(match => match[1])
            expect(flags).toEqual(['true', 'false', 'true', 'false'])
        })

        it('scales heading margins with line_height', () => {
            const tight = call(make_passage({show_headings: true}), FONT_TEXT2, FONT_HEADINGS2,
                FONT_FALLBACKS, FONT_SIZE2, 1.5)
            const loose = call(make_passage({show_headings: true}), FONT_TEXT2, FONT_HEADINGS2,
                FONT_FALLBACKS, FONT_SIZE2, 3.0)
            // Level-2 leading gap: 1.09 lines × line_height
            expect(tight).toContain(`v(${(1.09 * 1.5).toFixed(3)}em + cap)`)
            expect(loose).toContain(`v(${(1.09 * 3.0).toFixed(3)}em + cap)`)
        })

        it('scales heading margins with the document\'s spacing', () => {
            const spacious = call(make_passage({show_headings: true, spacing: 1.5}),
                FONT_TEXT2, FONT_HEADINGS2, FONT_FALLBACKS, FONT_SIZE2, 2)
            // Level-2 gaps: lines × line_height × spacing
            expect(spacious).toContain(`v(${(1.09 * 2 * 1.5).toFixed(3)}em + cap)`)
            expect(spacious).toContain(`v(${(1 * 2 * 1.5).toFixed(3)}em)`)
        })

        it('puts a section heading exactly one body line above its text by default', () => {
            const out = call(make_passage({show_headings: true}), FONT_TEXT2, FONT_HEADINGS2,
                FONT_FALLBACKS, FONT_SIZE2, 1.5)
            // Typst's own gap below is zeroed, so the trailing v() is the whole baseline distance
            expect(out).toContain('#show heading: set block(below: 0pt)')
            const level2 = out.slice(out.indexOf('heading.where(level: 2)'))
            expect(level2.slice(0, level2.indexOf('\n}'))).toContain('v(1.500em)')
        })

        it('centres section headings and their reference ranges when the design asks', () => {
            const level2 = (out:string) => out.slice(out.indexOf('heading.where(level: 2)'),
                out.indexOf('heading.where(level: 3)'))
            const sr = (out:string) => out.slice(out.indexOf('#let sr('))
            const start = call(make_passage({show_headings: true}))
            const centre = call(make_passage({show_headings: true, headings_align: 'center'}))
            expect(level2(start)).not.toContain('set align(center)')
            expect(level2(centre)).toContain('width: 100%')
            expect(level2(centre)).toContain('set align(center)')
            expect(sr(start)).not.toContain('set align(center)')
            expect(sr(centre)).toContain('set align(center)')
        })

        it('chapter alignment yields one grid per chapter', () => {
            const content = (name:string) => `#ch(1)\n\n#vn(1)${name} one one.\n\n`
                + `#vn(2)${name} one two.\n\n#ch(2)\n\n#vn(1)${name} two one.`
            const result = call(make_passage({
                bibles: [{content: content('A')}, {content: content('B')}],
                multi_layout: 'columns',
                multi_align: 'chapter',
            }))
            expect((result.match(/#grid\(/g) ?? []).length).toBe(2)
        })

        // --- Bilingual chapter markers ---
        // The chapter marker sits in both translations' markup, so left alone it draws twice.

        const bilingual_chapters = (chapter_style:ChapterStyle, chapter_first = false) => {
            const content = (name:string) =>
                `#ch(1)\n\n#vn(1)${name} one.\n\n#ch(2)\n\n#vn(1)${name} two.`
            return call(make_passage({
                bibles: [{content: content('A')}, {content: content('B')}],
                multi_layout: 'columns',
                multi_align: 'chapter',
            }), FONT_TEXT2, FONT_HEADINGS2, FONT_FALLBACKS, FONT_SIZE2, LINE_HEIGHT, chapter_style,
                true, '', LINE_HEIGHT2, chapter_first)
        }

        it('pill style: one full-width divider per chapter, like the divider style', () => {
            const result = bilingual_chapters('pill')
            expect((result.match(/#ch_divider\(/g) ?? []).length).toBe(1)
            expect(result).toContain('#ch_divider(2)')
            expect(result).not.toMatch(/#ch\(\d+\)/)
        })

        it('divider style: one full-width divider per chapter, no in-cell markers', () => {
            const result = bilingual_chapters('divider')
            // A single divider drawn at grid width for chapter 2 (the opening chapter's is quieted)
            expect((result.match(/#ch_divider\(/g) ?? []).length).toBe(1)
            expect(result).toContain('#ch_divider(2)')
            expect(result).not.toContain('#ch_divider(1)')
            // Both translations fall back to the state-only marker
            expect(result).not.toMatch(/#ch\(\d+\)/)
            expect(result).toContain('#ch_quiet(1)')
            expect(result).toContain('#ch_quiet(2)')
        })

        it('drop-cap (float) style: quiets the opening chapter and the second translation', () => {
            const result = bilingual_chapters('float')
            // The passage's opening chapter (1) is quieted on both sides — the reference already
            // announces it (see quiet_leading_chapter_marker). Later chapters keep the primary's
            // margin numeral and quiet the second so it doesn't repeat into the column gutter
            expect(result).not.toContain('#ch(1)')
            expect(result).toContain('#ch_quiet(1)')
            expect(result).toContain('#ch(2)')
            expect(result).toContain('#ch_quiet(2, secondary: true)')
            expect(result.indexOf('#ch(2)'))
                .toBeLessThan(result.indexOf('#ch_quiet(2, secondary: true)'))
            expect(result).not.toContain('#ch_divider(')
        })

        it('heading style: quiets only the passage\'s opening chapter marker', () => {
            const result = bilingual_chapters('heading')
            // Opening chapter (1) quieted on both sides; every later chapter marker is left as-is
            expect(result).not.toContain('#ch(1)')
            expect(result).toContain('#ch_quiet(1)')
            expect(result).toContain('#ch(2)')
            expect(result).not.toContain('#ch_quiet(2)')
            expect(result).not.toContain('#ch_divider(')
        })

        it('marks the opening chapter like any other with chapter_first', () => {
            const divider = bilingual_chapters('divider', true)
            expect(divider).toContain('#ch_divider(1, opening: true)')
            expect(divider).toContain('#ch_divider(2)')
            expect(divider).not.toMatch(/#ch\(\d+\)/)
            // Float keeps the primary's numeral and quiets the second's, chapter 1 included
            const float = bilingual_chapters('float', true)
            expect(float).toContain('#ch(1, opening: true)')
            expect(float.indexOf('#ch(1, opening: true)'))
                .toBeLessThan(float.indexOf('#ch_quiet(1, secondary: true)'))
            const heading = bilingual_chapters('heading', true)
            expect(heading).not.toContain('#ch_quiet(')
        })

        it('scopes the second cell to font_text2/font_headings2, leaving the first untouched', () => {
            const result = gen_passage(make_passage({
                bibles: [
                    {content: '#vn(1)Bible 1 content'},
                    {content: '#vn(1)Bible 2 content'},
                ],
                multi_layout: 'columns',
            }), TEST_PAGE, 'padded', FONT_SIZE, 'Second Font', 'Second Heading Font', FONT_SIZE2,
                ['Fallback Font'], '', LINE_HEIGHT, 'none')

            // First cell carries no font override — the override sits ahead of the second only
            const second_cell_start = result.indexOf('#set text(font: ("Second Font"')
            expect(second_cell_start).toBeGreaterThan(-1)
            expect(result.slice(0, second_cell_start)).toContain('Bible 1 content')
            const second_cell = result.slice(second_cell_start)
            expect(second_cell)
                .toContain(`#set text(font: ("Second Font", "Fallback Font"), size: ${FONT_SIZE2})`)
            expect(second_cell).toContain('#show heading: set text(font: "Second Heading Font")')
            expect(second_cell).toContain('Bible 2 content')
        })

        it('gives the second cell its own language and direction, only when they differ', () => {
            const passage = make_passage({
                bibles: [{content: '#vn(1)Bible 1 content'}, {content: '#vn(1)Bible 2 content'}],
                multi_layout: 'columns',
            })

            // The document language covers both translations unless the second has its own
            const same = call(passage)
            expect(same).not.toContain('lang:')

            const differs = call(passage, FONT_TEXT2, FONT_HEADINGS2, FONT_FALLBACKS, FONT_SIZE2,
                LINE_HEIGHT, 'none', true, gen_locale_args('he', 'rtl'))
            const cells = differs.split(`size: ${FONT_SIZE2}, lang: "he", dir: rtl`)
            expect(cells).toHaveLength(2)
            // Only the second translation's own scope carries it
            expect(cells[0]).toContain('Bible 1 content')
            expect(cells[1]).toContain('Bible 2 content')
        })

        it('gives the primary cell its own direction when the document runs the other way', () => {
            // A Hebrew + English book is LTR, so Hebrew stays in the left column and only its
            // own cell reads right to left
            const result = call(make_passage({
                bibles: [
                    {content: '#vn(1)Bible 1 content', dir: 'rtl'},
                    {content: '#vn(1)Bible 2 content'},
                ],
                multi_layout: 'columns',
            }))
            const rule = '#set text(dir: rtl)'
            expect(result).toContain(rule)
            expect(result.indexOf(rule)).toBeLessThan(result.indexOf('Bible 1 content'))
            expect(result.indexOf(rule)).toBeLessThan(result.indexOf('#let footnote(..args)'))
            // Nothing is set when the primary shares the document's direction
            const plain = call(make_passage({
                bibles: [{content: '#vn(1)Bible 1 content'}, {content: '#vn(1)Bible 2 content'}],
                multi_layout: 'columns',
            }))
            expect(plain).not.toContain('dir:')
        })

        it('keeps the primary cell\'s margin numeral off the column gutter', () => {
            // An RTL cell's lines start at the gutter, so its numeral is pinned to the left
            const passage = make_passage({
                bibles: [
                    {content: '#vn(1)Bible 1 content', dir: 'rtl'},
                    {content: '#vn(1)Bible 2 content'},
                ],
                multi_layout: 'columns',
            })
            const result = call(passage, undefined, undefined, undefined, undefined, undefined,
                'float')
            const binding = '#let ch(n, ..rest) = ch_float(n, side: left, into_text: true, ..rest)'
            expect(result).toContain(binding)
            expect(result).toContain('#let ch_tight(n, ..rest) = ch_float(n, side: left, ..rest)')
            expect(result.indexOf(binding)).toBeLessThan(result.indexOf('Bible 1 content'))
            // Only for that style: other chapter styles keep their own #ch
            expect(call(passage)).not.toContain('ch_float')
        })

        it('scopes a lone translation to its own direction when the other lacks the book', () => {
            // A Hebrew + English book whose English lacks this book: no grid, but the Hebrew
            // still reads right to left in the LTR document
            const result = call(make_passage({
                bibles: [{content: '#vn(1)Bible 1 content', dir: 'rtl'}],
                multi_layout: 'columns',
            }))
            const rule = '#set text(dir: rtl)'
            expect(result).toContain(rule)
            expect(result.indexOf(rule)).toBeLessThan(result.indexOf('Bible 1 content'))
            expect(call(make_passage())).not.toContain('dir:')
        })

        it('suppresses footnotes in the second translation only', () => {
            const result = call(make_passage({
                bibles: [
                    {content: '#vn(1)Bible 1 content'},
                    {content: '#vn(1)Bible 2 content'},
                ],
                multi_layout: 'columns',
                show_footnotes: true,
            }))
            // The primary still shows notes (alphabetic numbering set), while the second cell
            // shadows #footnote so its notes never register
            expect(result).toContain('#set footnote(numbering: "a")')
            const shadow = result.indexOf('#let footnote(..args) = none')
            expect(shadow).toBeGreaterThan(-1)
            expect(result.slice(shadow)).toContain('Bible 2 content')
            expect(result.slice(shadow)).not.toContain('Bible 1 content')
        })

        it('does not use grid for single bible', () => {
            const result = call(make_passage({
                bibles: [{content: 'Solo bible'}],
            }))
            expect(result).not.toContain('#grid(')
        })
    })

    // --- Passage title ---

    describe('passage title', () => {

        it('renders passage title when provided', () => {
            const result = call(make_passage({
                passage_title: 'Genesis 1:1-31',
            }))
            expect(result).toContain('Genesis 1:1-31')
            expect(result).toContain('weight: "bold"')
        })

        it('omits passage title when null', () => {
            const result = call(make_passage({passage_title: null}))
            expect(result).not.toContain('align(center, text(weight: "bold"')
        })

        it('renders subtitle beneath title, smaller and clear of it', () => {
            const result = call(make_passage({
                passage_title: 'Genesis 1:1-31',
                passage_subtitle: 'The Creation',
            }))
            expect(result).toContain('Genesis 1:1-31')
            expect(result).toContain('The Creation')
            // An explicit gap (line boxes have no height of their own) and a subordinate size
            expect(result).toContain('v(3em)')
            expect(result).toContain('size: 1.2em, dir: ltr, [The Creation]')
            expect(result.indexOf('Genesis 1:1-31')).toBeLessThan(result.indexOf('The Creation'))
        })

        // Not being a paragraph, the title escapes the preamble's flattening, so without its own
        // the leading would be added on top of each wrapped line's height
        it('flattens its lines so a wrapped title advances by the leading alone', () => {
            const result = call(make_passage({passage_title: 'Genesis 1:1-31'}))
            expect(result).toContain('set text(hyphenate: false, top-edge: 0pt, bottom-edge: 0pt)')
            // with the first line's cap height put back above it
            expect(result).toContain(
                'v(measure(text(top-edge: "cap-height", bottom-edge: "baseline", line)).height)')
        })

        it('takes the headings\' font, weight and size, but not italic or alignment', () => {
            const title = (overrides:Partial<TypstPassage>) => call(make_passage({
                passage_title: 'Genesis', headings_italic: true, headings_align: 'start',
                ...overrides}))
            const result = title({headings_size: 0.9})
            expect(result).toContain('set text(font: "Heading Font", hyphenate: false,')
            // Twice the headings' size, so 1.8x the body text at their default
            expect(result).toContain('text(weight: "bold", size: 1.80em, dir: ltr, [Genesis])')
            expect(result).toContain('align(center, line)')
            expect(result).not.toContain('style: "italic", size: 1.80em')
            expect(title({headings_bold: false, headings_size: 1.2}))
                .toContain('text(weight: "regular", size: 2.40em, dir: ltr, [Genesis])')
        })

        // The title only: the subtitle stays in the text's colour
        it('takes the headings\' colour', () => {
            const result = call(make_passage({passage_title: 'Genesis',
                passage_subtitle: 'The Creation', headings_color: '#336699'}))
            expect(result).toContain(
                'text(weight: "bold", size: 1.80em, fill: rgb("#336699"), dir: ltr, [Genesis])')
            expect(result).toContain('size: 1.2em, dir: ltr, [The Creation]')
        })

        it('marks the title page so the running header/footer leaves it off', () => {
            expect(call(make_passage({passage_title: 'Genesis 1:1-31'})))
                .toContain('#metadata(none)<pb-title>')
            expect(call(make_passage({passage_title: null})))
                .not.toContain('<pb-title>')
        })

        // Square, at the smaller of 40% of the width and 30% of the height (148mm: 59.2mm)
        it('embeds the title icon beneath it, sized to the page', () => {
            const icon = '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>'
            const result = call(make_passage({passage_title: 'Genesis 1', passage_icon: icon}))
            expect(result).toContain('align(center, image.decode(bytes("<svg viewBox=\\"0 0 1 1\\">')
            expect(result).toContain(', width: 59.20mm))')
            expect(result.indexOf('Genesis 1')).toBeLessThan(result.indexOf('image.decode('))
        })

        it('omits the subtitle line when passage_subtitle is null', () => {
            const result = call(make_passage({
                passage_title: 'Genesis 1:1-31',
                passage_subtitle: null,
            }))
            expect(result).not.toContain('v(3em)')
        })
    })

    // --- Passage image ---

    describe('passage image', () => {

        const image = {filename: 'passage_img_test.jpg', bytes: new Uint8Array([1, 2, 3]),
            shape: 1.5}

        it('omits image markup when null', () => {
            const result = call(make_passage({image: null}))
            expect(result).not.toContain('passage_img_test.jpg')
        })

        it('renders the image before any title/content, full width in its shape', () => {
            const result = call(make_passage({image, passage_title: 'Genesis 1:1-31'}))
            // Up to 60% of the content area's height, and centred when that makes it narrower
            expect(result).toContain('let img_h = calc.min(size.width / 1.5, 306.14pt)')
            expect(result).toContain('align(center, box(width: img_h * 1.5, height: img_h, clip: true,')
            expect(result).toContain('fit: "cover"')
            expect(result.indexOf('passage_img_test.jpg'))
                .toBeLessThan(result.indexOf('Genesis 1:1-31'))
        })

        // A passage rendered with borderless images on the given page
        const borderless = (passage:TypstPassage, page:PageConfig) => gen_passage(passage, page,
            'borderless', FONT_SIZE, FONT_TEXT2, FONT_HEADINGS2, FONT_SIZE2, FONT_FALLBACKS, '',
            LINE_HEIGHT, LINE_HEIGHT2, 'none', false, true)

        it('stays in normal flow (no #place) in padded mode, respecting margins', () => {
            const result = gen_passage(make_passage({image}), TEST_PAGE, 'padded',
                FONT_SIZE, FONT_TEXT2, FONT_HEADINGS2, FONT_SIZE2, FONT_FALLBACKS)
            expect(result).not.toContain('place(top + left')
            // In a block adding no spacing below, so the gap after it is exactly image_below's
            expect(result).toContain('#block(below: 0pt, layout(size => {')
        })

        it('leaves two body lines beneath an in-flow image, before what follows it', () => {
            const result = call(make_passage({image, passage_title: 'Genesis 1:1-31'}))
            // Two line advances of 1.75, as below a borderless image
            const gap = result.indexOf('\n#v(3.5em)')
            expect(gap).toBeGreaterThan(result.indexOf('passage_img_test.jpg'))
            expect(gap).toBeLessThan(result.indexOf('Genesis 1:1-31'))
            // and the passage title's own gap, both following the document's spacing
            expect(result).toContain('below: 2.8em')
            const spacious = call(make_passage({image, passage_title: 'Genesis', spacing: 1.5}))
            expect(spacious).toContain('\n#v(5.25em)')
            expect(spacious).toContain('below: 4.2em')
        })

        it('bleeds past the page margins in borderless mode', () => {
            const result = borderless(make_passage({image}), TEST_PAGE)
            expect(result).toContain('place(top + left, dx: -pb-edge-left(), dy: -15mm')
            // 3:2 of the 148mm trim
            expect(result).toContain('let img_h = 279.69pt\n')
            expect(result).toContain('width: 148mm, height: img_h, fit: "cover"')
        })

        it('leaves two body lines below a borderless image, not the top margin', () => {
            // Two line advances of 1.75, scaled by the document's spacing
            expect(borderless(make_passage({image}), TEST_PAGE))
                .toContain('v(img_h - 15mm + 3.5em)')
            expect(borderless(make_passage({image, spacing: 1.5}), TEST_PAGE))
                .toContain('v(img_h - 15mm + 5.25em)')
        })

        it('reaches into the bleed when the page has one', () => {
            const result = borderless(make_passage({image}), TEST_PAGE_BLEED)
            // The bleed adds to the image but is taken back off the spacer, so text starts where
            // it would unbled
            expect(result).toContain('let img_h = (279.69pt + 3mm)\n')
            expect(result).toContain('dy: -(15mm + 3mm)')
            expect(result).toContain('v(img_h - (15mm + 3mm) + 3.5em)')
        })
    })

    // --- Opening chapter marker ---

    describe('opening chapter marker', () => {

        it('quiets a passage\'s own opening #ch marker (single translation)', () => {
            // "1 Cor 6" opens straight on a chapter boundary — its leading #ch(6) would draw
            // the chapter number the passage reference already announces
            const result = call(make_passage({
                bibles: [{content: '#ch(6)\n\n#vn(1)Verse one.\n\n#ch(7)\n\n#vn(1)Verse one.'}],
            }))
            expect(result).toContain('#ch_quiet(6)')
            expect(result).not.toContain('#ch(6)')
            // A later chapter within the same passage still renders normally
            expect(result).toContain('#ch(7)')
        })

        it('keeps a passage\'s own opening #ch marker with chapter_first', () => {
            const result = call(make_passage({
                bibles: [{content: '#ch(1)\n== Section\n#vn(1)Verse one.\n\n#ch(2)\n#vn(1)Two.'}],
                show_headings: true,
            }), FONT_TEXT2, FONT_HEADINGS2, FONT_FALLBACKS, FONT_SIZE2, LINE_HEIGHT, 'divider',
                true, '', LINE_HEIGHT2, true)
            expect(result).not.toContain('#ch_quiet(')
            // Drawn, so it tightens the heading after it like any other chapter's marker
            // Flagged as the opening one, so a divider keeps no space above it; later ones aren't
            expect(result).toContain('#ch_tight(1, opening: true)\n== Section')
            expect(result).toContain('#ch(2)\n')
        })

        it('leaves content untouched when the passage starts mid-chapter', () => {
            const result = call(make_passage({
                bibles: [{content: '#vn(12)Verse twelve.\n\n#vn(13)Verse thirteen.'}],
            }))
            expect(result).not.toContain('#ch_quiet(')
        })
    })

    // --- Scoped block ---

    describe('scoped block', () => {

        it('wraps output in a scoped #[...] block', () => {
            const result = call(make_passage())
            expect(result).toContain('#[')
            expect(result.trimEnd().endsWith(']')).toBe(true)
        })
    })
})


describe('max_chapter_in_content', () => {

    it('reads the highest chapter off the passage markup', () => {
        expect(max_chapter_in_content([
            make_passage({bibles: [{content: '#ch(1)a #ch(2)b'}]}),
            make_passage({bibles: [{content: '#ch(148)a #ch(150)b #ch(149)c'}]}),
        ])).toBe(150)
    })

    it('falls back to the opening chapter when the markup has no marker', () => {
        // A passage starting mid-chapter carries no #ch() marker of its own
        expect(max_chapter_in_content([
            make_passage({start_chapter: 22, bibles: [{content: '#vn(12)Verse twelve.'}]}),
        ])).toBe(22)
    })

    it('ignores non-passage content and empty documents', () => {
        expect(max_chapter_in_content([make_title()])).toBe(1)
        expect(max_chapter_in_content([])).toBe(1)
    })

    it('covers every translation of a bilingual passage', () => {
        expect(max_chapter_in_content([make_passage({
            bibles: [{content: '#ch(3)a'}, {content: '#ch(4)b'}],
        })])).toBe(4)
    })
})


describe('psalm breaks', () => {

    // Psalms 2-3 as fetch.bible gives them, chapter 3 opening on a heading
    const content = '#q(1)[#vn(12)Blessed are all.]\n#ch(3)\n== Deliver Me\n#q(1)[#vn(1)O LORD.]'
    const psalms = (overrides:Partial<TypstPassage> = {}) =>
        make_passage({book: 'psa', bibles: [{content}], ...overrides})

    it('sets each psalm a line apart that no shown heading already sets apart', () => {
        expect(call(psalms({show_headings: false}))).toContain('#ch_break()\n#ch(3)')
        expect(call(psalms({show_headings: true}))).not.toContain('#ch_break()')
        // Inline styles too, whose marker then only tracks the chapter
        expect(call(psalms({show_headings: false}), undefined, undefined, undefined, undefined,
            undefined, 'inline')).toContain('#ch_break()\n#ch_quiet(3)')
        // A psalm with no heading of its own
        expect(call(psalms({bibles: [{content: content.replace('== Deliver Me\n', '')}]})))
            .toContain('#ch_break()\n#ch(3)')
    })

    it('leaves other books, styles with space of their own, and the passage\'s start alone', () => {
        expect(call(psalms({show_headings: false, book: 'gen'}))).not.toContain('#ch_break()')
        for (const style of ['divider', 'heading'] as const) {
            expect(call(psalms({show_headings: false}), undefined, undefined, undefined,
                undefined, undefined, style)).not.toContain('#ch_break()')
        }
        // Drawn as a divider in two columns
        expect(call(psalms({show_headings: false, columns: 2}), undefined, undefined, undefined,
            undefined, undefined, 'float')).not.toContain('#ch_break()')
        expect(call(psalms({show_headings: false, bibles: [{content: '#ch(3)\n#vn(1)O LORD.'}]}),
            undefined, undefined, undefined, undefined, undefined, 'none', true, '', 1, true))
            .not.toContain('#ch_break()')
    })

    it('breaks both translations of a side-by-side row, or the whole row it opens', () => {
        const grid = call(psalms({show_headings: false, multi_layout: 'columns',
            bibles: [{content}, {content}]}))
        expect(grid.match(/#ch_break\(\)\n#ch\(3[,)]/g)).toHaveLength(2)
        // Two whole chapters, so the second opens a row of its own
        const two = '#ch(2)\n#q(1)[#vn(1)Why?]\n#ch(3)\n#q(1)[#vn(1)O LORD.]'
        const rows = call(psalms({show_headings: false, multi_layout: 'columns', multi_align:
            'chapter', bibles: [{content: two}, {content: two}]}))
        expect(rows).toMatch(/#ch_break\(\)\n#grid\(/)
    })
})


describe('inline_chapter_numbers', () => {

    it('moves the number onto verse 1, flush when it opens a paragraph after prose', () => {
        expect(inline_chapter_numbers('#vn(9)End.\n\n#ch(2)\n\n#vn(1)Start.'))
            .toBe('#vn(9)End.\n\n#ch_quiet(2)\n\n#ch_inline(2, flush: true)Start.')
        // The blank line may fall before the marker rather than after it
        expect(inline_chapter_numbers('End.\n\n#ch(2)#vn(1)Start.'))
            .toBe('End.\n\n#ch_quiet(2)#ch_inline(2, flush: true)Start.')
    })

    it('goes below headings, unindented, as at the top of a passage', () => {
        expect(inline_chapter_numbers('End.\n\n#ch(2)\n\n== Title\n\n#vn(1)Start.'))
            .toBe('End.\n\n#ch_quiet(2)\n\n== Title\n\n#ch_inline(2)Start.')
        expect(inline_chapter_numbers('#ch(1)\n\n#vn(1)Start.'))
            .toBe('#ch_quiet(1)\n\n#ch_inline(1)Start.')
    })

    it('is not flushed inside poetry, after a block, or mid-paragraph', () => {
        expect(inline_chapter_numbers('End.\n\n#ch(2)\n\n#q(1)[#vn(1)Line]'))
            .toBe('End.\n\n#ch_quiet(2)\n\n#q(1)[#ch_inline(2)Line]')
        expect(inline_chapter_numbers('#q(1)[#vn(9)Line]\n\n#ch(2)\n\n#vn(1)Start.'))
            .toBe('#q(1)[#vn(9)Line]\n\n#ch_quiet(2)\n\n#ch_inline(2)Start.')
        expect(inline_chapter_numbers('End. #ch(2)#vn(1)Start.'))
            .toBe('End. #ch_quiet(2)#ch_inline(2)Start.')
    })

    it('is flush below a hidden heading, which leaves a paragraph break', () => {
        // The BSB's Revelation 2:29-3:1, where only the heading ends chapter 2's last paragraph
        const markup = '#lf[#vn(29)churches.]\n#ch(3)\n== Sardis\n#sr[(Ref)]\n#vn(1)To the angel'
        expect(inline_chapter_numbers(markup, true)).toBe(
            '#lf[#vn(29)churches.]\n#ch_quiet(3)\n== Sardis\n#sr[(Ref)]\n#ch_inline(3, flush: true)To the angel')
        expect(inline_chapter_numbers(markup)).toContain('#ch_inline(3)To')
        // Still not mid-paragraph or inside poetry
        expect(inline_chapter_numbers('End.\n#ch(2)\n== T\n#q(1)[#vn(1)Line]', true))
            .toContain('#q(1)[#ch_inline(2)Line]')
    })

    it('is flush when its verse opens a list footer, a paragraph of its own', () => {
        expect(inline_chapter_numbers('#lf[End.]\n#ch(2)\n#lf[#vn(1)Start.]'))
            .toBe('#lf[End.]\n#ch_quiet(2)\n#lf[#ch_inline(2, flush: true)Start.]')
        // Under a shown heading it isn't indented, so nothing is cancelled
        expect(inline_chapter_numbers('#lf[End.]\n#ch(2)\n== T\n#lf[#vn(1)Start.]'))
            .toContain('#lf[#ch_inline(2)Start.]')
        expect(inline_chapter_numbers('#lf[End.]\n#ch(2)\n== T\n#lf[#vn(1)Start.]', true))
            .toContain('#lf[#ch_inline(2, flush: true)Start.]')
    })

    it('goes on a psalm\'s own title, verse 1 keeping its number', () => {
        // The WEB's Psalm 3, whose title has no verse of its own
        expect(inline_chapter_numbers('#q(1)[#vn(12)him.]\n#ch(3)\n#d[A Psalm by David.]\n'
            + '#q(1)[#vn(1)Yahweh!]')).toBe('#q(1)[#vn(12)him.]\n#ch_quiet(3)\n'
            + '#d[#ch_inline(3);A Psalm by David.]\n#q(1)[#vn(1)Yahweh!]')
        // A title verse 1 opens (the BSB's) takes the verse's place as before
        expect(inline_chapter_numbers('#q(1)[#vn(12)Him.]\n#ch(3)\n#d[#vn(1)A Psalm of David.]'))
            .toBe('#q(1)[#vn(12)Him.]\n#ch_quiet(3)\n#d[#ch_inline(3)A Psalm of David.]')
        // A major heading's range isn't a title
        expect(inline_chapter_numbers('#ch(1)\n= BOOK I\n#d[Psalms 1–41]\n#q(1)[#vn(1)Blessed]'))
            .toBe('#ch_quiet(1)\n= BOOK I\n#d[Psalms 1–41]\n#q(1)[#ch_inline(1)Blessed]')
    })

    it('ends its call before a psalm\'s title, which may open on a bracket', () => {
        // The Vietnamese KTHĐ's Psalm 23, whose bracket Typst would read as arguments
        expect(inline_chapter_numbers('#ch(23)\n== T\n#d[(Thơ của Đa\\-vít)]\n#q(1)[#vn(1)Chúa]'))
            .toContain('#d[#ch_inline(23);(Thơ của Đa\\-vít)]')
    })

    it('is flush on a title after prose, but not after poetry or across a psalm break', () => {
        expect(inline_chapter_numbers('End.\n#ch(3)\n#d[A Psalm.]\n#vn(1)Start.'))
            .toContain('#d[#ch_inline(3, flush: true);A Psalm.]')
        expect(inline_chapter_numbers('#q(1)[#vn(9)Line]\n#ch_break()\n#ch(3)\n#d[A Psalm.]\n'
            + '#q(1)[#vn(1)Start]')).toContain('#d[#ch_inline(3);A Psalm.]')
        expect(inline_chapter_numbers('End.\n\n#ch_break()\n#ch(3)\n#vn(1)Start.'))
            .toContain('#ch_inline(3, flush: true)Start.')
    })

    it('keeps the number of a later opening verse, and leaves quieted markers alone', () => {
        expect(inline_chapter_numbers('#ch(2)#vn(3)Start.')).toBe('#ch_quiet(2)#ch_inline(2)#vn(3)Start.')
        expect(inline_chapter_numbers('#ch_quiet(1)#vn(1)Start. #vn(2)More.'))
            .toBe('#ch_quiet(1)#vn(1)Start. #vn(2)More.')
    })
})


describe('mark_chapter_ends', () => {

    // One chunk of markup, marked
    const mark = (markup:string) => mark_chapter_ends([markup])[0]

    it('marks the start of each chapter\'s last verse, not the book\'s opening', () => {
        expect(mark('#ch(1)\n#vn(1)One. #vn(2)Two.\n\n#ch(2)\n#vn(1)Three.'))
            .toBe('#ch(1)\n#vn(1)One. #ch_early(2)#vn(2)Two.\n\n#ch(2)\n#vn(1)Three.')
    })

    // Right before the verse number, inside whatever paragraph or line holds it, as that's a
    // boundary the text already has
    it('stays inside the line of poetry or paragraph the verse opens', () => {
        expect(mark('#q(1)[#vn(5)Praise,]\n#q(2)[O Lord.]\n#ch(2)\n#q(1)[#vn(1)Why?]'))
            .toBe('#q(1)[#ch_early(2)#vn(5)Praise,]\n#q(2)[O Lord.]\n#ch(2)\n#q(1)[#vn(1)Why?]')
        expect(mark('#lf[#vn(29)He who has an ear.]\n#ch(3)\n#vn(1)To Sardis.'))
            .toBe('#lf[#ch_early(3)#vn(29)He who has an ear.]\n#ch(3)\n#vn(1)To Sardis.')
    })

    it('passes over verse markers in notes', () => {
        expect(mark('#vn(9)Text.#footnote[See #vn(3) there]\n\n#ch(2)\n#vn(1)On.'))
            .toBe('#ch_early(2)#vn(9)Text.#footnote[See #vn(3) there]\n\n#ch(2)\n#vn(1)On.')
        expect(mark('#vn(9)A.#studynote[\\[#vn(3)\\]]\n\n#ch(2)\n#vn(1)On.'))
            .toBe('#ch_early(2)#vn(9)A.#studynote[\\[#vn(3)\\]]\n\n#ch(2)\n#vn(1)On.')
    })

    it('leaves a chapter without a verse marker of its own unmarked', () => {
        expect(mark('#ch(1)\n= Title\n#ch(2)\n#vn(1)On.')).toBe('#ch(1)\n= Title\n#ch(2)\n#vn(1)On.')
        expect(mark('No verse.\n\n#ch(2)\n#vn(1)On.')).toBe('No verse.\n\n#ch(2)\n#vn(1)On.')
    })

    // A bilingual layout's rows: the verse can be a row before its chapter's end
    it('marks a verse in an earlier chunk than the chapter it ends', () => {
        expect(mark_chapter_ends(['#vn(1)A. #vn(2)B.', '\n\n#ch(2)\n#vn(1)C.']))
            .toEqual(['#vn(1)A. #ch_early(2)#vn(2)B.', '\n\n#ch(2)\n#vn(1)C.'])
    })

    it('marks every chapter end in a passage for a running heading, and only then', () => {
        const passage = make_passage({bibles: [{content: '#ch(1)\n#vn(1)One.\n\n#ch(2)\n#vn(1)Two.'}]})
        const marked = call(passage, undefined, undefined, undefined, undefined, undefined,
            'divider', true, '', LINE_HEIGHT2, true, true)
        expect(marked).toContain('#ch_early(2)#vn(1)One.')
        // The rewrites after it still find their chapter markers
        expect(marked).toContain('#ch(1, opening: true)')
        expect(call(passage, undefined, undefined, undefined, undefined, undefined, 'divider',
            true, '', LINE_HEIGHT2, true, false)).not.toContain('#ch_early')
        // Left in place of verse 1's number by the inline styles, all the same
        const inline = call(passage, undefined, undefined, undefined, undefined, undefined,
            'inline', true, '', LINE_HEIGHT2, true, true)
        expect(inline).toContain('#ch_early(2)#ch_inline(1)One.')
    })

    // The rows follow the primary translation's verses, so only its chapters mark the heading's
    it('marks the primary translation of a side-by-side row only, the other as secondary', () => {
        const content = (name:string) => `#ch(1)\n\n#vn(1)${name} one.\n\n#ch(2)\n\n#vn(1)${name} two.`
        const result = call(make_passage({
            bibles: [{content: content('A')}, {content: content('B')}],
            multi_layout: 'columns', multi_align: 'verse',
        }), undefined, undefined, undefined, undefined, undefined, 'heading', true, '',
            LINE_HEIGHT2, false, true)
        expect(result).toContain('#ch_early(2)#vn(1)A one.')
        expect(result).not.toContain('#ch_early(2)#vn(1)B one.')
        expect(result).toContain('#ch(2)\n')
        expect(result).toContain('#ch(2, secondary: true)')
        expect(result).toContain('#ch_quiet(1, secondary: true)')
    })
})
