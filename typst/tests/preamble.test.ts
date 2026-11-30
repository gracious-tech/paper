
import {describe, it, expect} from 'vitest'

import {gen_preamble, chapter_label_expr} from '../src/preamble.js'
import {CHAPTER_HEADING_LEVEL} from '../src/helpers.js'
import {make_passage, make_request, TEST_PAGE, TEST_PAGE_BLEED, TEST_TYPOGRAPHY, TEST_FEATURES}
    from './fixtures.js'


describe('gen_preamble', () => {

    it('includes document title', () => {
        const result = gen_preamble(make_request({title: 'My Bible'}))
        expect(result).toContain('#set document(title: "My Bible")')
    })

    it('escapes quotes in title', () => {
        const result = gen_preamble(make_request({title: 'The "Good" Book'}))
        expect(result).toContain('title: "The \\"Good\\" Book"')
    })

    it('defines the psalm break as an empty line merging with paragraph spacing', () => {
        const result = gen_preamble(make_request())
        expect(result).toMatch(/#let ch_break\(\) = v\(2 \* [\d.]+pt, weak: true\)/)
    })

    it('sets list headers and footers as paragraphs of their own', () => {
        // Consecutive ones are separated by only a line break in fetch.bible's markup
        const result = gen_preamble(make_request())
        expect(result).toContain('#let lh(c, ..rest) = par(strong(c))')
        expect(result).toContain('#let lf(c, ..rest) = par(c)')
    })

    it('sets page dimensions', () => {
        const result = gen_preamble(make_request())
        expect(result).toContain('width: 148mm')
        expect(result).toContain('height: 210mm')
    })

    it('grows the page and its margins by the bleed, keeping the trim\'s layout', () => {
        const result = gen_preamble(make_request({page: TEST_PAGE_BLEED}))
        expect(result).toContain('width: (148mm + 3mm + 3mm)')
        expect(result).toContain('height: (210mm + 3mm + 3mm)')
        expect(result).toContain('margin: (top: (15mm + 3mm), bottom: (15mm + 3mm), '
            + 'inside: (15mm + 3mm), outside: (15mm + 3mm))')
        // The running head keeps its distance from the text, measured on the trim's margin
        expect(result).toContain('header-ascent: (15mm) * 40%')
    })

    it('leaves the inside edge unbled when only the outer edges bleed', () => {
        const result = gen_preamble(make_request({page: {...TEST_PAGE_BLEED,
            bleed_inside: false}}))
        expect(result).toContain('width: (148mm + 3mm)')
        expect(result).toContain('inside: 15mm, outside: (15mm + 3mm)')
    })

    it('finds the page\'s left edge by its parity and binding', () => {
        const page = {...TEST_PAGE, margin_left: '20mm', margin_right: '10mm'}
        expect(gen_preamble(make_request({page}))).toContain(
            '#let pb-edge-left() = if calc.odd(here().page()) == true {20mm} else {10mm}')
        expect(gen_preamble(make_request({page}), {binding: 'right'})).toContain(
            '#let pb-edge-left() = if calc.odd(here().page()) == false {20mm} else {10mm}')
        expect(gen_preamble(make_request({page}))).toContain(
            '#let pb-edge-right() = (20mm) + (10mm) - pb-edge-left()')
    })

    it('uses inside/outside margins for binding-aware layout', () => {
        const result = gen_preamble(make_request({page: TEST_PAGE}))
        expect(result).toContain('inside: 15mm')
        expect(result).toContain('outside: 15mm')
        expect(result).not.toContain('left: 15mm')
        expect(result).not.toContain('right: 15mm')
    })

    it('sets font family and fallbacks', () => {
        const result = gen_preamble(make_request())
        expect(result).toContain('"Crimson Pro"')
        expect(result).toContain('"Georgia"')
        expect(result).toContain('"serif"')
    })

    it('sets the heading font document-wide, regardless of chapter/heading settings', () => {
        const result = gen_preamble(make_request({
            features: {...TEST_FEATURES, show_chapters: false},
        }))
        expect(result).toContain('#show heading: set text(font: "Crimson Pro")')
    })

    it('sets font size', () => {
        const result = gen_preamble(make_request())
        expect(result).toContain('size: 10pt')
    })

    it('calculates leading from line_height', () => {
        // line_height 1.75 with 10pt font = 1.75 * 10 = 17.50pt (the whole line advance, since
        // top-edge/bottom-edge 0pt below zeroes out the font's own metric contribution)
        const result = gen_preamble(make_request())
        expect(result).toContain('leading: 17.50pt')
    })

    it('zeroes text top-edge/bottom-edge so leading is the whole line advance', () => {
        const result = gen_preamble(make_request())
        expect(result).toContain('top-edge: 0pt, bottom-edge: 0pt')
    })

    it('sets justify true when explicitly true', () => {
        const result = gen_preamble(make_request({
            typography: {...TEST_TYPOGRAPHY, justify: true},
        }))
        expect(result).toContain('justify: true')
    })

    it('sets justify false when explicitly false', () => {
        const result = gen_preamble(make_request({
            typography: {...TEST_TYPOGRAPHY, justify: false},
        }))
        expect(result).toContain('justify: false')
    })

    it('sets justify true when null (auto)', () => {
        const result = gen_preamble(make_request({
            typography: {...TEST_TYPOGRAPHY, justify: null},
        }))
        expect(result).toContain('justify: true')
    })

    it('sets the document language', () => {
        const result = gen_preamble(make_request({
            typography: {...TEST_TYPOGRAPHY, lang: 'vi'},
        }))
        expect(result).toContain('lang: "vi"')
    })

    it('sets the text direction explicitly rather than leaving Typst to infer it from lang', () => {
        // Typst only infers RTL for a few ISO 639-1 codes, so e.g. Ancient Hebrew (hbo) would
        // otherwise be laid out LTR with its verse numbers on the wrong side
        const rtl = gen_preamble(make_request({
            typography: {...TEST_TYPOGRAPHY, lang: 'hbo', dir: 'rtl'},
        }))
        expect(rtl).toContain('lang: "hbo", dir: rtl')
        expect(gen_preamble(make_request())).toContain('lang: "en", dir: ltr')
    })

    it('gives study notes their own locale only where it differs from the document', () => {
        expect(gen_preamble(make_request())).not.toContain('pb-studynote> {')
        const result = gen_preamble(make_request({
            typography: {...TEST_TYPOGRAPHY, lang: 'he', dir: 'rtl', notes_lang: 'en',
                notes_dir: 'ltr'},
        }))
        // Picked out by the label #studynote attaches, so translator footnotes are untouched
        expect(result).toContain('#let studynote(body) = [#footnote(numbering: n => [], body)'
            + '<pb-studynote>]')
        expect(result).toContain('== <pb-studynote> {\n    set text(lang: "en", dir: ltr)')
        // The rule above the notes starts from their side, not the document's
        expect(result).toContain('separator: align(left, line(')
    })

    it('indents poetry and lists from the start edge of the text', () => {
        // Fixed side when every translation shares one direction
        expect(gen_preamble(make_request()))
            .toContain('#let pad_start(amount, c) = pad(left: amount, c)')
        expect(gen_preamble(make_request({typography: {...TEST_TYPOGRAPHY, dir: 'rtl'}})))
            .toContain('#let pad_start(amount, c) = pad(right: amount, c)')

        // Read from context when a second translation runs the other way
        const mixed = gen_preamble(make_request({
            typography: {...TEST_TYPOGRAPHY, dir: 'rtl', dir2: 'ltr'},
        }))
        expect(mixed).toContain('context pad(..if text.dir == rtl')

        // ...and likewise when it's the primary translation that does
        const mixed_primary = gen_preamble(make_request({
            typography: {...TEST_TYPOGRAPHY, dir: 'ltr', dir1: 'rtl'},
        }))
        expect(mixed_primary).toContain('context pad(..if text.dir == rtl')

        // Every indenting binding goes through it, and right-aligned lines follow the end edge
        const result = gen_preamble(make_request())
        for (const binding of ['q_base', 'qm_base', 'li', 'lim']) {
            expect(result).toMatch(new RegExp(`#let ${binding}\\([^)]*\\) = pad_start\\(`))
        }
        expect(result).toContain('#let qr(c, ..rest) = align(end, c)')
    })

    it('runs translator footnotes in the primary translation\'s own direction', () => {
        const result = gen_preamble(make_request({
            typography: {...TEST_TYPOGRAPHY, dir: 'ltr', dir1: 'rtl'},
        }))
        expect(result).toMatch(/\} else \{\s+set text\(dir: rtl\)\s+it\s+\}/)
        expect(gen_preamble(make_request())).not.toContain('#show footnote.entry: it => if')
    })

    it('includes first-line-indent', () => {
        const result = gen_preamble(make_request())
        expect(result).toContain('first-line-indent')
    })

    it('includes footnote separator styling', () => {
        const result = gen_preamble(make_request())
        expect(result).toContain('#set footnote.entry(separator:')
    })

    // Must be emitted here rather than per-passage: a page resolves its footnote area against the
    // style chain in force before any content, so a footnote.entry rule that follows content on
    // the page is silently ignored (see the note beside this rule in preamble.ts)
    it('sizes footnote entries from typography.footnote_size', () => {
        const result = gen_preamble(make_request())
        expect(result).toContain('#show footnote.entry: set text(size: 8.5pt)')
    })

    it('includes page footer when running_pages is true', () => {
        const result = gen_preamble(make_request({running_pages: true}))
        expect(result).toContain('counter(page).display()')
    })

    it('keeps the page number on the outer edge in RTL text', () => {
        // Typst lays grid columns out in the text direction, so RTL text needs the cells
        // reversed for the outer cell to still land on the page's physical outer edge
        const cell_order = (dir:'ltr'|'rtl') => {
            const result = gen_preamble(make_request({running_pages: true,
                typography: {...TEST_TYPOGRAPHY, dir}}))
            return result.indexOf('if recto { none }') < result.indexOf('if recto { outer_cell }')
        }
        expect(cell_order('ltr')).toBe(true)
        expect(cell_order('rtl')).toBe(false)
    })

    it('sets footer to none when running_pages and running_headings are both false', () => {
        const result = gen_preamble(make_request({running_pages: false, running_headings: false}))
        expect(result).toContain('footer: none')
    })

    it('drops header furniture on a page carrying an inline passage title', () => {
        const result = gen_preamble(make_request({running_pages: true, running_position: 'header',
            content: [make_passage({passage_title: 'Genesis'})]}))
        expect(result).toContain('query(<pb-title>)')
    })

    it('keeps footer furniture on a page carrying an inline passage title', () => {
        const result = gen_preamble(make_request({running_pages: true, running_position: 'footer',
            content: [make_passage({passage_title: 'Genesis'})]}))
        expect(result).not.toContain('query(<pb-title>)')
    })

    it('skips the title-page query when no item has an inline title', () => {
        const result = gen_preamble(make_request({running_pages: true}))
        expect(result).not.toContain('query(<pb-title>)')
    })

    it('footer text has no font: override, so it inherits font_text + its fallbacks', () => {
        const result = gen_preamble(make_request({running_pages: true}))
        const footer_source = result.slice(
            result.indexOf('footer:'), result.indexOf('footer-descent'))
        expect(footer_source).not.toContain('font:')
    })

    // --- Chapter marker (#ch) ---

    describe('chapter marker', () => {

        it('generates divider chapter style', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'divider'},
            }))
            // Every chapter draws one, chapter 1 included
            expect(result).toContain('    ch_divider(n, opening: opening)\n')
            expect(result).not.toContain('if n > 1')
            // Plain rules in the text's colour either side of a bold number
            expect(result).toContain('line(length: 2.6em, stroke: 0.8pt + text.fill)')
            expect(result).toContain('[#rule#h(0.3em)#str(n)#h(0.3em)#rule]')
            expect(result).toContain('weight: "bold"')
            // The visual is factored out so the bilingual columns layout can draw it once at
            // full grid width (see gen_multi_bible_grids)
            expect(result).toContain('#let ch_divider(n, opening: false) =')
            // No font: override — inherits font_text + its fallbacks, same as regular body text
            const divider_source = result.slice(
                result.indexOf('#let ch_divider(n, opening: false)'), result.indexOf('#let vn(n, ..rest)'))
            expect(divider_source).not.toContain('font:')
        })

        it('generates pill chapter style as a divider with the number in a solid pill', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'pill'},
            }))
            // Laid out as a divider, #ch_tight included
            expect(result).toContain('#let ch_divider(n, opening: false) =')
            expect(result).toContain('    ch_divider(n, opening: opening)\n')
            expect(result).toContain('#let ch_tight(n, ..rest) = {')
            // A pill in the text's colour with the number knocked out of it, and the rules
            // running straight out of its sides
            expect(result).toContain('radius: h / 2, fill: text.fill')
            expect(result).toContain('fill: white')
            expect(result).toContain('line(length: 2.6em, stroke: 0.8pt + text.fill)')
            expect(result).toContain('[#rule#pill#rule]')
        })

        it('generates inline chapter style: #ch only tracks, #ch_inline draws', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'inline'},
            }))
            expect(result).toContain('#let ch(n, ..rest) = ch_update(n, ..rest)')
            expect(result).toContain('#let ch_inline(n, flush: false) =')
            // Cancels exactly the paragraph's first-line indent
            expect(result).toContain('h(-1.5em)')
            expect(result).toContain('first-line-indent: (amount: 1.5em')
            expect(result).toContain('#let ch_tight(n, ..rest) = ch(n, ..rest)')
        })

        it('generates inline box style: the inline layout, the number in a solid box', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true,
                    show_chapters_style: 'inline_box'},
            }))
            expect(result).toContain('#let ch(n, ..rest) = ch_update(n, ..rest)')
            expect(result).toContain('#let ch_inline(n, flush: false) =')
            expect(result).toContain('radius: 0.12em, fill: text.fill')
            expect(result).toContain('fill: white')
            expect(result).not.toContain('baseline: 0.16em')
        })

        it('draws nothing in the text under the titlepage style, its pages being its own', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'titlepage'},
            }))
            expect(result).toContain('#let ch(n, ..rest) = ch_update(n, ..rest)')
            expect(result).toContain('#let ch_tight(n, ..rest) = ch(n, ..rest)')
            expect(result).not.toContain('ch_divider')
        })

        it('scales the divider\'s margins with the spacing, in half leadings', () => {
            const margins = (spacing:number) => {
                const result = gen_preamble(make_request({
                    typography: {...TEST_TYPOGRAPHY, spacing}}))
                return /above: if opening \{ 0pt \} else \{ ([\d.]+) \* /.exec(result)?.[1]
            }
            // Equal margins of whole or half leadings keep the baseline grid
            expect([margins(0.75), margins(1), margins(1.35), margins(1.7)])
                .toEqual(['1', '1.5', '2', '2.5'])
        })

        it('always defines a state-only #ch_quiet for the bilingual columns layout', () => {
            for (const style of ['divider', 'float', 'heading'] as const) {
                const result = gen_preamble(make_request({
                    features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: style},
                }))
                expect(result).toContain('#let ch_quiet(n, ..rest) = ch_update(n, ..rest)')
            }
        })

        it('flags a following heading, under the divider and heading styles only', () => {
            // A chapter opening straight into a heading uses #ch_tight, which tells that heading
            // to sit one line slot below the divider rather than adding its own leading space
            // (see tighten_chapter_before_heading in content_passage.ts)
            const divider = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'divider'},
            }))
            expect(divider).toContain('#let ch_tight(n, ..rest) = {')
            expect(divider).toContain('state("heading-tight", false).update(true)')
            // A chapter heading tells the section heading under it to drop its leading space,
            // without flattening it the way the divider's flag does
            const heading = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'heading'},
            }))
            expect(heading).toContain('#let ch_tight(n, ..rest) = {\n    ch(n, ..rest)\n'
                + '    state("ch-heading-open", false).update(true)')
            expect(heading).not.toContain('#let ch_tight(n, ..rest) = ch(n, ..rest)')
            // The float style's numeral stays level with the heading's capitals, while its plain
            // marker rises to the text's (see the float style's own test)
            expect(gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'float'},
            }))).toContain('#let ch_tight(n, ..rest) = ch_float(n, ..rest)')
            expect(gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: false},
            }))).toContain('#let ch_tight(n, ..rest) = ch(n, ..rest)')
        })

        it('generates float chapter style', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'float'},
            }))
            expect(result).toContain('#let ch(n, ..rest) =')
            expect(result).toContain('place(')
            // The single-digit design size, kept whenever the margin can hold it (measure() is
            // still used, only to offset the numeral by its own width)
            expect(result).toContain('size: 2.2em')
            // Flags the chapter as just-opened so a following heading can rise level with it
            expect(result).toContain('state("ch-float-open", false).update(true)')
            // Opening straight into text, whose lines have no height above their baseline, the
            // numeral rises by the text's cap height to stand level with its capitals; before a
            // heading (#ch_tight) it doesn't, the heading keeping its capitals' height
            expect(result).toContain('#let ch(n, ..rest) = ch_float(n, into_text: true, ..rest)')
            expect(result).toContain('#let ch_tight(n, ..rest) = ch_float(n, ..rest)\n')
            expect(result).toContain('top-edge: "cap-height", bottom-edge: "baseline", "H"')
            expect(result).toContain('dy: -rise')
            // The zero-height block sticks to the text it opens, so a break right after it can't
            // strand the numeral at the foot of the previous page
            expect(result).toContain('block(width: 100%, below: 0pt, height: 0pt, sticky: true,')
            // Hangs in whichever margin the line starts from, unless a side is pinned (see
            // gen_multi_bible_grids)
            expect(result).toContain('#let ch_float(n, side: auto, into_text: false, ..rest) = {')
            expect(result).toContain('if side == auto { text.dir == rtl } else { side == right }')
            expect(result).toContain('place(top + left, dx: -offset, dy: -rise, num)')
            expect(result).toContain('place(top + right, dx: offset, dy: -rise, num)')
        })

        it('steps the float numeral down as the chapter number gets longer', () => {
            // The design ladder, applied whether or not the margin is under pressure — sized once
            // for the whole document, so every chapter number matches rather than stepping down at
            // 10 and again at 100. Wide margins, so nothing here is capped by the fit
            const float_preamble = (max_chapter:number, margin = '30mm') => gen_preamble(
                make_request({
                    max_chapter,
                    page: {...TEST_PAGE, margin_left: margin, margin_right: margin},
                    features: {...TEST_FEATURES, show_chapters: true,
                        show_chapters_style: 'float'},
                }))
            expect(float_preamble(9)).toContain('size: 2.2em')
            expect(float_preamble(50)).toContain('size: 1.8em')
            expect(float_preamble(150)).toContain('size: 1.5em')
            // A very narrow margin still caps it below the ladder
            expect(float_preamble(150, '10mm')).toContain('size: 1.2em')
            // Narrower margins shrink it further, but never below the floor where it would stop
            // reading as a chapter opener
            const tight = gen_preamble(make_request({
                max_chapter: 150,
                page: {...TEST_PAGE, margin_left: '6mm', margin_right: '6mm'},
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'float'},
            }))
            expect(tight).toContain('size: 1.2em')
        })

        it('gives the float style a divider fallback for two-column passages', () => {
            // A page column has no margin to hang the numeral in, so two-column passages re-bind
            // #ch to this pair (see gen_passage_inner in content_passage.ts)
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'float'},
            }))
            expect(result).toContain('#let ch_divider(n, opening: false) =')
            expect(result).toContain('#let ch_columns(n, opening: false, ..rest) = {')
            expect(result).toContain('#let ch_columns_tight(n, ..rest) = {')
            // Defined before use — Typst closures capture the scope they're created in
            expect(result.indexOf('#let ch_divider(n, opening: false)'))
                .toBeLessThan(result.indexOf('#let ch_columns(n, opening: false, ..rest)'))
            // No other style needs it
            for (const style of ['divider', 'heading'] as const) {
                expect(gen_preamble(make_request({
                    features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: style},
                }))).not.toContain('#let ch_columns(n, opening: false, ..rest)')
            }
        })

        it('generates heading chapter style at its own heading level', () => {
            // Its own level is what keeps it visible when section headings are switched off
            // (see gen_heading_rules in content_passage.ts)
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'heading'},
            }))
            expect(result).toContain(
                `heading(level: ${CHAPTER_HEADING_LEVEL}, "Chapter " + str(n))`)
            expect(CHAPTER_HEADING_LEVEL).not.toBe(1)
        })

        it('takes the heading text from the translated label', () => {
            const result = gen_preamble(make_request({features: {...TEST_FEATURES,
                show_chapters: true, show_chapters_style: 'heading', chapter_label: 'Chương {n}'}}))
            expect(result).toContain(`heading(level: ${CHAPTER_HEADING_LEVEL}, "Chương " + str(n))`)
        })

        it('hides chapters when show_chapters is false', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: false},
            }))
            expect(result).toContain('#let ch(n, ..rest) = ch_update(n, ..rest)')
        })
    })

    // --- Verse marker (#vn) ---

    describe('verse marker', () => {

        it('generates visible verse markers', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_verses: true},
            }))
            expect(result).toContain('#let vn(n, ..rest) =')
            expect(result).toContain('super(str(n))')
            // A narrow no-break space keeps the number glued to the following word
            expect(result).toContain('sym.space.nobreak.narrow')
        })

        it('hides verses when show_verses is false', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_verses: false},
            }))
            expect(result).toContain('#let vn(n, ..rest) = []')
        })

        it('clears the float chapter-open flag under the float style', () => {
            // Under 'float' the first verse of a chapter clears the just-opened flag so a later
            // mid-chapter heading keeps its normal leading (see the #ch note in preamble.ts)
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'float',
                    show_verses: true},
            }))
            const vn_source = result.slice(
                result.indexOf('#let vn(n, ..rest)'), result.indexOf('#let wj('))
            expect(vn_source).toContain('state("ch-float-open", false).update(false)')
        })

        it('leaves the verse marker flag-free under non-float styles', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: 'divider',
                    show_verses: true},
            }))
            expect(result).toContain(
                '#let vn(n, ..rest) = [#text(weight: "bold", super(str(n)))#sym.space.nobreak.narrow]')
        })
    })

    // --- Words of Jesus (#wj) ---

    describe('words of jesus', () => {

        it('defines wj with the chosen color when show_wj is true', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_wj: true, show_wj_color: '#cc0000'},
            }))
            expect(result).toContain('#let wj(body, ..rest) = text(fill: rgb("#cc0000"), body)')
        })

        it('applies bold and italic styling when enabled', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_wj: true, show_wj_color: null,
                    show_wj_bold: true, show_wj_italic: true},
            }))
            expect(result).toContain('#let wj(body, ..rest) = text(weight: "bold", style: "italic", body)')
        })

        it('leaves wj as a pass-through when show_wj is on but no styling is chosen', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_wj: true, show_wj_color: null,
                    show_wj_bold: false, show_wj_italic: false},
            }))
            expect(result).toContain('#let wj(body, ..rest) = body')
        })

        it('defines a plain wj pass-through when show_wj is false', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_wj: false},
            }))
            expect(result).toContain('#let wj(body, ..rest) = body')
        })
    })

    describe('translator markings', () => {

        it('italicises added words when markings are shown', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_markings: true},
            }))
            expect(result).toContain('#let add(c, ..rest) = emph(c)')
        })

        it('leaves added words plain when markings are off', () => {
            const result = gen_preamble(make_request({
                features: {...TEST_FEATURES, show_markings: false},
            }))
            expect(result).toContain('#let add(c, ..rest) = c')
            expect(result).not.toContain('#let add(c, ..rest) = emph(c)')
        })
    })

    it('enlarges picture stories\' emphasized sentences, except in the grid', () => {
        expect(gen_preamble(make_request({story_layout: 'single'})))
            .toContain('#let pb-emphasis-size = 1.4em')
        expect(gen_preamble(make_request({story_layout: 'grid'})))
            .toContain('#let pb-emphasis-size = 1em')
    })

    describe('image helpers', () => {

        it('crops an image alone to its space when the design crops images', () => {
            const preamble = gen_preamble(make_request({image_crop: true}))
            expect(preamble).toContain('#let pb-image(path, width, height, rounded)')
            expect(preamble).toContain('fit: "cover"')
            expect(preamble).not.toContain('measure(image(path))')
        })

        it('rounds a padded image\'s corners like the cover\'s feature picture', () => {
            const preamble = gen_preamble(make_request())
            expect(preamble).toContain('radius: calc.min(size.width, size.height) * 0.04')
        })

        it('shows an image alone whole, centred in its space, when the design doesn\'t crop', () => {
            const preamble = gen_preamble(make_request({image_crop: false}))
            expect(preamble).toContain('#let pb-image(path, width, height, rounded)')
            expect(preamble).toContain('measure(image(path))')
            expect(preamble).toContain('block(width: size.width, height: size.height,')
            expect(preamble).toContain('align(center + horizon,')
            // A rounded image has its own corners rounded, wherever it ends up
            expect(preamble).toContain(
                'if rounded { box(width: w, height: h, pb-rounded(img)) } else { img }')
            expect(preamble).not.toContain('fit: "cover"')
        })
    })
})


describe('running heading chapter', () => {

    // A page's header is laid out before its body, and a state update inside a grid row spanning
    // pages counts from the row's start, so the chapter is read off marks by the page they're on
    it('reads the chapter off the pages\' chapter marks, defined ahead of the page setup', () => {
        const result = gen_preamble(make_request({running_headings: true}))
        const defined = result.indexOf('#let pb-running-chapter(recto, seed, second: false) = {')
        expect(defined).toBeGreaterThan(-1)
        expect(defined).toBeLessThan(result.indexOf('#set page('))
        expect(result).toContain('query(<pb-chapter>).rev()')
        expect(result).toContain('str(pb-running-chapter(recto, 0))')
    })

    it('leaves the reader out of a document without a running heading', () => {
        const result = gen_preamble(make_request({running_headings: false}))
        expect(result).not.toContain('pb-running-chapter')
    })

    it('marks chapter starts, the second translation\'s as its own, and chapter ends', () => {
        const result = gen_preamble(make_request({running_headings: true}))
        expect(result).toContain('#let ch_update(n, secondary: false, ..rest) = if secondary '
            + '[#metadata((chapter: n, kind: "second"))<pb-chapter>] '
            + 'else [#metadata((chapter: n, kind: "start"))<pb-chapter>]')
        // A bare mark: a box would count as a character in line breaking and move text
        expect(result).toContain('#let ch_early(n) = [#metadata((chapter: n, kind: "ahead"))<pb-chapter>]')
    })

    it('passes every chapter style\'s extra arguments on to the mark', () => {
        for (const style of ['divider', 'pill', 'inline', 'inline_box', 'float', 'heading',
                'titlepage'] as const) {
            const result = gen_preamble(make_request({running_headings: true,
                features: {...TEST_FEATURES, show_chapters: true, show_chapters_style: style}}))
            expect(result, style).not.toMatch(/ch_update\(n\)/)
            expect(result, style).toContain('ch_update(n, ..rest)')
        }
    })
})


describe('chapter_label_expr', () => {

    it('puts the number wherever the label does', () => {
        expect(chapter_label_expr('Chapter {n}')).toBe('"Chapter " + str(n)')
        expect(chapter_label_expr('第{n}章')).toBe('"第" + str(n) + "章"')
        expect(chapter_label_expr('{n}. fejezet')).toBe('str(n) + ". fejezet"')
    })

    it('escapes the label for a Typst string', () => {
        expect(chapter_label_expr('"Ch" {n}')).toBe('"\\"Ch\\" " + str(n)')
    })

    it('copes with a label that has no number', () => {
        expect(chapter_label_expr('Chapter')).toBe('"Chapter"')
    })
})
