
import {escape_typst_str} from 'typst-utils'

import {CHAPTER_HEADING_LEVEL, TITLE_ON_PAGE, is_divider_style, is_inline_style, parse_unit,
    story_emphasis_size, to_pt} from './helpers.js'
import {gen_locale_args} from './lang.js'
import {alternating_margin_dict, bled_height, bled_margins, bled_width, edge_left_expr,
    inside_left_expr}
    from './page_bleed.js'

import type {TextDir, TypstRequest, TypographyConfig} from './types.js'


// Size of the running page number / heading, relative to the body text. An em (not a fixed
// point size) so the furniture tracks the user's font_size. Books set their folio and running
// head near the body size — a step down keeps them out of the way of the text without
// shrinking them to a detail the eye has to hunt for
const RUNNING_FURNITURE_SIZE = '0.9em'


// What the running furniture shows before any of the compile's own content has updated the
// state it reads. A page's header/footer is laid out before that page's body, so state updates
// emitted at the top of the body aren't visible to it — and since every content item compiles
// as its own document (see compile_item in pdf_postprocess.ts), that is every item's opening
// page. So the values the item's own state reset would set are also handed to the states as
// their *initial* values, which is exactly "what the state reads as until an update precedes
// the reader" (see gen_running_states / running_seed in generate.ts)
export interface RunningSeed {
    // Whether the compile opens on content with a running heading at all (i.e. a passage)
    active:boolean
    // Whether the compile opens on content whose pages are numbered (passages and picture
    // stories, unlike title/custom/lines pages)
    numbered:boolean
    // Book name and chapter the compile opens on
    book:string
    chapter:number
    // Fixed physical side of a half-blank passage, or null to fall back to live page parity
    side:'left'|'right'|null
}


// Seed for a compile opening on content that has no running heading of its own — the states'
// plain inert defaults
export const INERT_RUNNING_SEED:RunningSeed =
    {active: false, numbered: false, book: '', chapter: 0, side: null}


// The running-head states, each with the compile's seed as its initial value. Every read and
// write of these keys is built from here, so a key can never end up with two different initial
// values in one document. The chapter isn't one of them, as it's read off the pages' chapter
// marks instead (see CHAPTER_MARKS)
export function gen_running_states(seed:RunningSeed)
        :{active:string, numbered:string, book:string, side:string} {
    return {
        active: `state("running-active", ${seed.active})`,
        numbered: `state("running-numbered", ${seed.numbered})`,
        book: `state("running-book", "${escape_typst_str(seed.book)}")`,
        side: `state("running-side", ${seed.side ? `"${seed.side}"` : 'none'})`,
    }
}


// A chapter mark (see CHAPTER_MARKS) as markup: where chapter `chapter` starts ('start', or
// 'second' in a bilingual layout's second translation), where the last verse before it starts
// ('ahead', see mark_chapter_ends in content_passage.ts), or where a content item opens on it
// ('item')
export function gen_chapter_mark(chapter:string, kind:'start'|'second'|'ahead'|'item'):string {
    return `[#metadata((chapter: ${chapter}, kind: "${kind}"))<pb-chapter>]`
}


// The running heading's text: the book, and the chapter of the first verse starting on the page
// on a verso or the last chapter starting on it on a recto (see CHAPTER_MARKS). `recto` is a
// Typst boolean expression. A fixed `book` name replaces the book state, for the facing layout's
// second-translation pages (one passage, so one book throughout), and `second` says such a
// recto's chapters are the second translation's
export function gen_furniture_heading(seed:RunningSeed, recto:string, book?:string, second = false)
        :string {
    const states = gen_running_states(seed)
    const name = book === undefined ? `${states.book}.at(here())` : `"${escape_typst_str(book)}"`
    const args = `${recto}, ${seed.chapter}${second ? ', second: true' : ''}`
    return `${name} + " " + str(pb-running-chapter(${args}))`
}


// The running heading's chapter, as printed Bibles have it: on a verso the chapter of the first
// verse starting on the page, on a recto the last chapter starting on it, so an open spread shows
// its range like a dictionary's guide words, and either says the same in the header as in the
// footer. Read off the chapter marks (gen_chapter_mark) by the page they're on, the last that
// counts winning: on a verso every mark on a page before (a chapter's start, or the start of the
// verse before it, which makes the next verse the next chapter's) and an item opening on this
// one, and on a recto the starts on it and before; `seed`, the compile's opening chapter, until
// there's one. A bilingual layout's rows follow the primary translation's verses, so its marks
// are the ones that count, but for a facing layout's recto that is the second's (`second`), as
// that's the translation set there. By page rather than by state, as a page's header is laid out before its body, and
// a state update in a grid row spanning pages counts from the row's start (a bilingual layout's
// rows), where the page a mark is on is always its own. The marks come in the order they're
// written, which is the order they're set in, so the search runs back from the last. Defined
// ahead of the page setup, as the header and footer close over it there
const CHAPTER_MARKS = `#let pb-running-chapter(recto, seed, second: false) = {
    let page = here().page()
    let start = if second { "second" } else { "start" }
    for mark in query(<pb-chapter>).rev() {
        let at = mark.location().page()
        let kind = mark.value.kind
        if (if recto { (kind == start or kind == "item") and at <= page }
                else { kind != "second" and at < page or kind == "item" and at == page }) {
            return mark.value.chapter
        }
    }
    seed
}`


// Rules a furniture row sets for itself, whatever the document-wide settings say: each cell is
// only a third of the text width (a third of a half page in the facing layout), so a long
// localised book name plus chapter number can wrap inside one and must not be stretched or
// hyphenated. Interpolated at one indent level inside the row's own block
export const FURNITURE_RULES = `set par(justify: false)
        set text(hyphenate: false)`


// One cell of a running-furniture row, at the shared size — 'none' when that piece of furniture
// is switched off. No font: override, so it inherits the document-wide #set text(font: (...))
// like any other text. `gate` is a state accessor (see gen_running_states) wrapping the cell in
// a check, so pages without that piece of furniture carry none of it (the page counter still
// advances, so later pages keep the right numbers); the
// facing layout passes null — such a compile is a single passage end to end, so every one of
// its pages is a passage page
export function gen_furniture_cell(enabled:boolean, expr:string, gate:string|null):string {
    if (!enabled) {
        return 'none'
    }
    const cell = `text(size: ${RUNNING_FURNITURE_SIZE}, ${expr})`
    return gate ? `if ${gate}.at(here()) { ${cell} } else { none }` : cell
}


// Wrap a built furniture row so a page carrying an inline passage title prints none of it when
// it's in the header, where it would crowd the title opening the page. Furniture in the footer
// stays, since it's clear of the title and keeps the page numbered (an illustrated Bible titles
// most of its pages this way). `has_title` says whether the document being generated has such a
// title anywhere, so documents without one never pay for the per-page query (see TITLE_MARKER /
// TITLE_ON_PAGE in helpers.ts)
export function gen_title_page_gate(has_title:boolean, position:'header'|'footer', row:string)
        :string {
    return has_title && position === 'header'
        ? `if ${TITLE_ON_PAGE} { none } else { ${row} }` : row
}


// Assign the two furniture cells to their slots: the page number takes the blueprint's chosen
// alignment and the running heading takes whichever slot is left over
export function gen_furniture_slots(request:TypstRequest, number:string, heading:string)
        :{outer:string, center:string} {
    return request.running_align === 'outer'
        ? {outer: number, center: heading}
        : {outer: heading, center: number}
}


// The preamble's image helpers, following the design's choice of images' shape
// (Blueprint.image_crop). An image beside text is sized by its generator, from the shape it's
// laid out at (see image_layout.ts); these are for the images that fill a space of their own.
// pb-image(path, width, height, rounded): an image filling a fixed box of that size (an image-only
// slide, a grid row, see gen_box_image in helpers.ts): cropped to the box when the design crops
// images, or shown whole, as large as fits and centred in the box, when it doesn't. An image's
// natural size gives only its shape, so whatever resolution it declares doesn't matter. Rounded (a
// padded image) clips the image's own corners, wherever it ends up (see pb-rounded).
// pb-rounded(body): body filling the space it's given, clipped with subtly rounded corners — 4% of
// the shorter side, as the cover's feature picture has
function gen_image_fill(crop:boolean):string {
    const rounded = `#let pb-rounded(body) = layout(size => box(width: size.width, height: size.height,
    radius: calc.min(size.width, size.height) * 0.04, clip: true, body))`
    if (crop) {
        return `${rounded}
#let pb-image(path, width, height, rounded) = block(width: width, height: height, {
    let img = image(path, width: 100%, height: 100%, fit: "cover")
    if rounded { pb-rounded(img) } else { img }
})`
    }
    return `${rounded}
#let pb-image(path, width, height, rounded) = block(width: width, height: height,
    layout(size => {
        let natural = measure(image(path))
        let scale = calc.min(size.width / natural.width, size.height / natural.height)
        let (w, h) = (natural.width * scale, natural.height * scale)
        let img = image(path, width: w)
        // A block filling the space, since layout's own content is only as tall as the image
        block(width: size.width, height: size.height, align(center + horizon,
            if rounded { box(width: w, height: h, pb-rounded(img)) } else { img }))
    }))`
}


// Optional page-geometry overrides for special documents — facing-pages compiles double the
// width with fixed margins and a per-half header/footer row (see generate_typst_facing)
export interface PreambleOverrides {
    width?:string
    margin?:string
    header?:string
    footer?:string
    binding?:'left'|'right'
    // Where the page's physical left edge lies from its content area, as a Typst expression
    // that may need context (see edge_left_expr in page_bleed.ts); defaults to alternating with
    // the binding. Borderless images read it through pb-edge-left()
    edge_left?:string
    // Whether the page's inside (binding) edge is on its left, as a Typst expression that may need
    // context (see inside_left_expr); defaults to alternating with the binding. Title page frames
    // read it through pb-inside-left()
    inside_left?:string
    // What the running-head states read as before this compile's content updates them — see
    // RunningSeed. Callers that render their own content list pass the seed of the item the
    // compile opens on; anything else gets the inert defaults
    seed?:RunningSeed
    // Facing-pages documents only (see generate_typst_facing): the text width of one half of
    // the double-width page. Footnote entries are capped to it so a note can't run across the
    // centre cut that split_facing later slices the page along
    footnote_entry_width?:string
}


// A grid row whose cells sit left to right on the page whatever the text direction. Typst lays
// grid columns out in the text direction, which would mirror page furniture whose sides are
// physical (a recto's number on the right edge, a facing document's verso half on the left), so
// RTL text gets the cells pre-reversed. The page slots always carry the document's own direction
export function gen_physical_row(
    dir:TextDir, columns:string[], cells:string[], options:string,
):string {
    const order = (list:string[]) => dir === 'rtl' ? [...list].reverse() : list
    return `grid(columns: (${order(columns).join(', ')}), ${options},
            ${order(cells).join(',\n            ')},
        )`
}


// Build the combined page-number + running-heading row (a 3-cell left/center/right grid, the
// standard running-head layout) shown in whichever page slot (header/footer) the blueprint
// chose. Returns 'none' when neither feature is on. The returned expression must be evaluated
// inside a #context block by the caller — it reads state set up in generate.ts's per-item loop
// (running-active/running-book/running-side) via state(...).at(here()), and the chapter marks
// (see CHAPTER_MARKS)
function gen_page_furniture_row(request:TypstRequest, seed:RunningSeed):string {
    if (!request.running_pages && !request.running_headings) {
        return 'none'
    }

    const states = gen_running_states(seed)

    // The heading only shows while a passage is the active content item, since title/custom/
    // lines/picture-story pages have no book/chapter to show; the number also shows on picture
    // stories' pages (see running_seed in generate.ts)
    const number = gen_furniture_cell(request.running_pages, 'counter(page).display()',
        states.numbered)
    const heading = gen_furniture_cell(request.running_headings,
        gen_furniture_heading(seed, 'recto'), states.active)
    const {outer, center} = gen_furniture_slots(request, number, heading)

    // Whether any item in this document opens with an inline title, which suppresses header
    // furniture on the page it lands on — see gen_title_page_gate
    const has_title = request.content.some(
        item => item.type === 'passage' && item.passage_title)

    return `{
        ${FURNITURE_RULES}
        // Odd = recto/right by convention, matching the parity pdf_postprocess.ts already
        // encodes for blank-page insertion. running-side overrides this for half_blank
        // passages, whose physical side is fixed regardless of the Typst-internal page
        // counter (see process_faced in pdf_postprocess.ts)
        let side = ${states.side}.at(here())
        let recto = if side != none { side == "right" }
            else { calc.odd(counter(page).at(here()).first()) }
        let outer_cell = align(if recto { right } else { left }, ${outer})
        let center_cell = align(center, ${center})
        let row = ${gen_physical_row(request.typography.dir, ['1fr', '1fr', '1fr'], [
            'if recto { none } else { outer_cell }',
            'center_cell',
            'if recto { outer_cell } else { none }',
        ], 'align: horizon')}
        ${gen_title_page_gate(has_title, request.running_position, 'row')}
    }`
}


// The 'float' chapter numeral's design size by digit count, as a multiple of the body text. A
// longer number is a visually heavier block at the same type size, so each extra digit steps the
// size down — "150" then reads as the same weight of chapter opener as "5" rather than as three
// times the object. Indexed by digits; numbers past the last entry keep its size
const FLOAT_CHAPTER_SIZES = [2.2, 1.8, 1.5]
// The smallest it may shrink to when the margin can't hold the design size (see
// float_chapter_size) — much below this it stops reading as a chapter opener at all
const FLOAT_CHAPTER_MIN_SIZE = 1.2
// Approximate advance of one bold digit, as a fraction of its own font size. Deliberately a
// little generous — measured across bundled faces, bold figures run 0.51em (Libertinus Serif) to
// 0.70em (DejaVu Sans), with text serifs near 0.55em — so a fitted size errs towards fitting
const FLOAT_CHAPTER_DIGIT = 0.6
// Gap between the numeral and the text block, in body em — the same value #ch's own dx offsets by
const FLOAT_CHAPTER_GAP = 0.3
// Clearance kept between the numeral's outer edge and the trim, as a fraction of the margin.
// Proportional rather than a fixed em so the numeral reads as sitting *in* the margin at any page
// size, instead of grazing the page edge on the small trims where the margin is tightest
const FLOAT_CHAPTER_CLEARANCE = 0.15


// Size (in body em) of the 'float' style's margin numeral, from the document's longest chapter
// number (Psalm 150 is three digits; most books only reach two). Two rules, both taking the
// smaller answer: the design ladder above steps the size down per digit unconditionally, and the
// margin then caps it wherever even that wouldn't fit. The numeral hangs in whichever margin is on
// the left of the text block — the inside margin on a recto, the outside on a verso — so the fit
// is against the narrower of the two.
//
// Resolved once for the whole document rather than per marker: stepping the size at chapter 10 and
// again at 100 would put two sizes on the same spread and read as a rendering fault, not a design.
function float_chapter_size(request:TypstRequest):number {
    const pt = (value:string) => {
        const {num, unit} = parse_unit(value)
        return to_pt(num, unit)
    }
    const margin = Math.min(pt(request.page.margin_left), pt(request.page.margin_right))
    const available = margin * (1 - FLOAT_CHAPTER_CLEARANCE) / pt(request.typography.font_size)
        - FLOAT_CHAPTER_GAP
    const digits = String(Math.max(request.max_chapter, 1)).length
    const design = FLOAT_CHAPTER_SIZES[Math.min(digits, FLOAT_CHAPTER_SIZES.length) - 1]!
    const fitted = available / (digits * FLOAT_CHAPTER_DIGIT)
    return Math.max(FLOAT_CHAPTER_MIN_SIZE, Math.min(design, fitted))
}


// How a chapter divider draws its number between its two rules: 'rules' sets it bold with a gap
// either side; 'pill' knocks it out of a solid pill, white on the text colour (pages are always
// white), with the rules running straight out of the pill's sides
export type DividerLook = 'rules'|'pill'


// The chapter divider visual (#ch_divider), centred on its own line between chapters, for the
// 'divider' and 'pill' styles (see is_divider_style). Drawn rather than typeset (dashes, ornament
// glyphs) so it looks the same in every font and script, with no gaps or missing glyphs. Three
// paths draw it — the divider styles themselves, the bilingual columns layout (one divider across
// both translations at full grid width rather than one inside each cell, see
// gen_multi_bible_grids) and the 'float' style's two-column fallback, which always uses the
// rules (see gen_ch_divider_binding). The rules and the pill are moved up so they sit centred on
// the number's lining figures rather than at the text baseline. No font: override, so it inherits
// the document-wide font like any other text. Laid out LTR in every document, so the number and
// its rules never get reordered around each other by RTL text.
//
// A single full-width block: width: 100% gives align(center) the text column to centre against,
// and sticky: true keeps the divider with the chapter's text so it can never be stranded at the
// foot of a page. Explicit v() around it gets trimmed — #ch(n) sits at a paragraph edge in the
// fetched markup — so the block's own margins are the spacing.
//
// The block itself has to be zero height, as a body line is. Inline content directly in a block
// isn't a paragraph, so gen_preamble's `show par` rule zeroing line heights never reaches it: the
// number's own edges are zeroed here instead, and each rule (or the pill) is a zero-height box
// with its drawing moved up out of it (move() draws elsewhere without changing the box's size),
// since a raised box would give the line its own ascent. Without both, the number's cap height
// and the rules pushed every line after a divider a few points off the baseline grid.
//
// above + below are 1.5 leadings each, so the divider takes two line slots out of the baseline
// grid and the rhythm is unchanged. The document's spacing scales that, rounded to half leadings
// so the two margins still add up to whole line slots. Equal margins balance by eye: every body line is a
// zero-height box on its baseline (see gen_preamble's leading calc), so the line *following* the
// divider hangs its capitals up into the gap beneath it, while the divider's own figures
// (~0.65 x 1.1em) rise the same distance into the gap above it.
//
// A passage's opening divider (`opening: true`, see mark_opening_chapter_marker in
// content_passage.ts) keeps no space above itself, so it sits where the passage's first line
// would have, the same distance below the passage title as the first heading or line of text.
function gen_ch_divider(leading:string, spacing:number, look:DividerLook):string {
    const margin = Math.round(1.5 * spacing * 2) / 2
    const mark = look === 'rules' ? `
        [#rule#h(0.3em)#str(n)#h(0.3em)#rule]` : `
        // The number is set a little smaller than the rules' and trimmed to its ink, so the pill
        // keeps one height and only widens for longer numbers, never narrower than a circle
        let num = text(size: 0.9em, fill: white, top-edge: "bounds", bottom-edge: "bounds",
            str(n))
        let size = measure(num)
        // Absolute, since calc.max can't compare lengths mixing em and pt
        let h = (size.height + 0.4em).to-absolute()
        let w = calc.max((size.width + 0.9em).to-absolute(), h)
        let pill = box(width: w, height: 0pt, move(dy: -0.32em - h / 2,
            box(width: w, height: h, radius: h / 2, fill: text.fill,
                align(center + horizon, num))))
        [#rule#pill#rule]`
    return `#let ch_divider(n, opening: false) = block(width: 100%, sticky: true,
    above: if opening { 0pt } else { ${margin} * ${leading} }, below: ${margin} * ${leading},
    align(center, text(size: 1.1em, weight: "bold", dir: ltr, top-edge: 0pt, bottom-edge: 0pt,
            context {
        // A rule either side, nearly a three-em dash of the body text (2.6em of the number's
        // 1.1em), drawn in the text's own colour so it follows the text colour option. Placed
        // from the box's top left: left to the block's alignment, it would centre
        let rule = box(width: 2.6em, height: 0pt, place(top + left, dy: -0.32em,
            line(length: 2.6em, stroke: 0.8pt + text.fill)))${mark}
    })))`
}


// A #ch / #ch_tight pair (named `name` and `name`_tight) that draws the divider visual.
//
// The _tight variant is what the generator swaps in wherever a chapter opens straight into a
// section heading (see tighten_chapter_before_heading in content_passage.ts). The divider already
// leaves a full line's gap below itself and the heading's own leading space would stack on top of
// that, leaving the divider hugging the previous chapter's last line and adrift from the chapter
// it opens. Raising the "heading-tight" flag makes the heading drop that space and sit one line
// slot below the divider — exactly where the chapter's first line of text would have sat if there
// were no heading (see gen_heading_rules)
function gen_ch_divider_binding(name:string):string {
    return `#let ${name}(n, opening: false, ..rest) = {
    ch_update(n, ..rest)
    ch_divider(n, opening: opening)
}
#let ${name}_tight(n, ..rest) = {
    ${name}(n, ..rest)
    state("heading-tight", false).update(true)
}`
}


// How much of the notes' own measure the rule above the footnote area spans
const FOOTNOTE_SEPARATOR_SHARE = '30%'


// The rule drawn above the footnote area. A bare percentage resolves against the whole footnote
// area, which on a facing document is the full double-width page — so the rule would come out
// twice as long as intended, running most of the way to the centre cut. Resolve it against one
// half's measure there instead, so it reads the same on the finished page as anywhere else.
// The rule starts from the document's side unless study notes run the other way — they replace
// translator footnotes whenever they're on, so then every entry under the rule is one of theirs
function gen_footnote_separator(width:string|undefined, notes_dir:TextDir|null):string {
    const length = width === undefined
        ? FOOTNOTE_SEPARATOR_SHARE
        : `${FOOTNOTE_SEPARATOR_SHARE} * (${width})`
    const rule = `line(length: ${length}, stroke: 0.2mm + rgb("#000"))`
    const separator = notes_dir ? `align(${notes_dir === 'rtl' ? 'right' : 'left'}, ${rule})` : rule
    return `#set footnote.entry(separator: ${separator})`
}


// Label #studynote attaches to its footnote, so the footnote area can tell study notes apart
const STUDYNOTE_LABEL = 'pb-studynote'


// Give study notes their own language and direction where they differ from the document's (see
// TypographyConfig.notes_lang). It has to be a footnote.entry rule in the preamble: an entry is
// laid out with the page's styles, so a set rule where the note is called, or inside its body,
// would leave the entry's paragraph running the document's way. Translator footnotes are in the
// translation's own language, so only their direction is set
function gen_notes_locale(typography:TypographyConfig):string {
    const args = gen_locale_args(typography.notes_lang, typography.notes_dir)
    // Translator footnotes run the primary translation's own way, which is only not the
    // document's when a bilingual book's other translation sets the document's direction
    const footnote_dir = typography.dir1 ? `set text(dir: ${typography.dir1})\n    ` : ''
    if (!args && !footnote_dir) {
        return ''
    }
    const is_studynote = `it.note.at("label", default: none) == <${STUDYNOTE_LABEL}>`
    return `#show footnote.entry: it => if ${is_studynote} {
    ${args ? `set text(${args.slice(2)})\n    ` : ''}it
} else {
    ${footnote_dir}it
}`
}


// Cap footnote entries to one half of a facing document's double-width page, so a note long
// enough to wrap can't cross the centre cut and end up sliced between the two pages that
// split_facing makes of it (see PreambleOverrides.footnote_entry_width). Ordinary documents
// pass nothing and get the full-measure default
function gen_footnote_entry_width(width:string|undefined):string {
    if (width === undefined) {
        return ''
    }
    return `#show footnote.entry: it => box(width: ${width}, it)`
}


// Indent from the start edge of the text: the left in LTR text, the right in RTL. pad() only
// takes physical sides, so the side is fixed here when every translation shares one direction,
// and read from context only when a translation's differs from the document's (its text scopes
// set their own dir, so the same poetry/list binding has to serve both)
function gen_pad_start(typography:TypographyConfig):string {
    if (typography.dir1 === null && typography.dir2 === null) {
        const side = typography.dir === 'rtl' ? 'right' : 'left'
        return `#let pad_start(amount, c) = pad(${side}: amount, c)`
    }
    return '#let pad_start(amount, c) = context pad('
        + '..if text.dir == rtl { (right: amount) } else { (left: amount) }, c)'
}


// A Typst string expression for a translated label with an {n} placeholder, evaluated where
// `n` is in scope — e.g. "Chapter {n}" -> "Chapter " + str(n), or "第{n}章" -> "第" + str(n) +
// "章" — so each language puts the number where its grammar does
export function chapter_label_expr(label:string):string {
    const parts = label.split('{n}')
    const pieces:string[] = []
    parts.forEach((part, i) => {
        if (part) {
            pieces.push(`"${escape_typst_str(part)}"`)
        }
        if (i < parts.length - 1) {
            pieces.push('str(n)')
        }
    })
    return pieces.join(' + ') || '""'
}


// Generate the document preamble: page setup, fonts, paragraph settings, footer, and the
// consumer-function definitions emitted by the USX→Typst converter
export function gen_preamble(request:TypstRequest, overrides:PreambleOverrides = {}):string {
    const {page, typography, features} = request

    // Calculate leading from line_height. Typst's "leading" is only the *added* gap between
    // lines — the rest of a line's advance normally comes from each line's own content: the
    // font's ascent/descent metrics, and crucially the tallest run on the line. Paired with the
    // top-edge/bottom-edge: 0 show rules below, that content contribution is collapsed to zero,
    // so leading alone is the entire baseline-to-baseline advance. Two reasons this matters:
    //
    //   1. Uniform grid regardless of inline content. A verse number, a raised footnote marker
    //      (#super), a superscript, an inline drop of a taller fallback font — with metric-based
    //      spacing any of these makes its line taller than its neighbours, so paragraph lines
    //      visibly breathe unevenly wherever a verse or note falls. Zeroing the edges means
    //      nothing on the line can push it open: every line sits on the same rhythm. Typst has
    //      no baseline-grid feature, so a constant line-box height is the only way to get this.
    //   2. line_height behaves as a literal multiplier. font-metric ascent/descent is usually
    //      well under 1em, so `(line_height - 1) * font_size` (the naive formula) undershoots
    //      badly; here line_height * font_size *is* the whole line height, matching the UI.
    //
    // Tradeoff: the tallest-run contribution is what would otherwise give stacked-mark scripts
    // (Thai, Khmer, Devanagari, Vietnamese diacritics, ...) extra headroom automatically. With
    // it gone, that headroom has to come from a large enough line_height instead — a single
    // global value, so the grid stays uniform (see the line_height floor / default).
    const font = parse_unit(typography.font_size)
    const leading = `${(typography.line_height * font.num).toFixed(2)}${font.unit}`

    // Build font list
    const fonts = [typography.font_text, ...typography.font_fallbacks]
        .map(f => `"${f}"`)
        .join(', ')

    // Determine justification. The blueprint's setting is NOT the final word — it is resolved
    // per content item (see item_justifies in generate.ts, which owns the decision): only
    // passages and custom pages can ever be justified, and 'auto' (null) additionally opts out
    // of any measure too narrow to justify well. This rule is the justified-at-full-measure
    // answer, which is what every item wanting justification needs, so items only override it
    // where they turn justification back off. Also what the paths rendering no item list of
    // their own — facing-page passages, standalone blank/lines pages — end up using.
    const justify = typography.justify === false ? 'false' : 'true'

    // Build margin specification (inside/outside so Typst swaps on alternating pages).
    // Typst's inside/outside swap follows the *physical* first page of this compile (always
    // "odd"), not the counter(page) value set below — so when a content item's true position
    // in the assembled book is even, the caller passes binding: 'right' to mirror it and keep
    // "inside" on the correct physical side (see generate_typst's start_page parity)
    const margin = overrides.margin ?? alternating_margin_dict(page)
    const binding = overrides.binding ?? 'left'
    const edge_left = overrides.edge_left ?? edge_left_expr(page, binding)
    const inside_left = overrides.inside_left ?? inside_left_expr(binding)
    // The rest of the page's width outside the content area lies past its right edge
    const margins = bled_margins(page)
    const edge_right = `(${margins.inside}) + (${margins.outside}) - pb-edge-left()`

    // Page number + running heading, combined into whichever slot (header/footer) the
    // blueprint chose — see gen_page_furniture_row
    const seed = overrides.seed ?? INERT_RUNNING_SEED
    const furniture_row = gen_page_furniture_row(request, seed)

    const header = overrides.header
        ?? (request.running_position === 'header' && furniture_row !== 'none'
            ? `context {
    counter(footnote).update(0)
    ${furniture_row}
}`
            : 'context counter(footnote).update(0)')

    const footer = overrides.footer
        ?? (request.running_position === 'footer' && furniture_row !== 'none'
            ? `context ${furniture_row}`
            : 'none')

    // Chapter marker (#ch) — style depends on the chosen option. Every branch marks the chapter
    // (ch_update) unconditionally, regardless of whether the style visually shows anything, so
    // the running heading keeps tracking chapters even when chapter numbers are hidden entirely.
    // The 'titlepage' style draws nothing in the text either, as each chapter opens on a title
    // page of its own (see chapter_parts.ts). #ch_early marks where the previous chapter's last
    // verse starts, after which the next verse to start is the next chapter's (see
    // mark_chapter_ends in content_passage.ts). Each is a bare mark (see CHAPTER_MARKS): a box,
    // which would hold it anywhere on its line, is a character to the line breaker and moves
    // text. Every marker passes its extra arguments on to ch_update, so a bilingual layout's
    // second translation can mark its chapters as its own (`secondary`, see
    // secondary_chapter_markers in content_passage.ts)
    let chapter = `#let ch_update(n, secondary: false, ..rest) = if secondary ${
        gen_chapter_mark('n', 'second')} else ${gen_chapter_mark('n', 'start')}
#let ch_early(n) = ${gen_chapter_mark('n', 'ahead')}
`
    if (!features.show_chapters || features.show_chapters_style === 'titlepage') {
        chapter += '#let ch(n, ..rest) = ch_update(n, ..rest)'
    } else if (is_divider_style(features.show_chapters_style)) {
        const look = features.show_chapters_style === 'pill' ? 'pill' : 'rules'
        chapter += `${gen_ch_divider(leading, typography.spacing, look)}`
            + `\n${gen_ch_divider_binding('ch')}`
    } else if (is_inline_style(features.show_chapters_style)) {
        // The number opens the chapter's first verse, after any headings, in place of verse 1's
        // own number. #ch only marks the chapter: the generator moves the drawing
        // onto that verse as #ch_inline (see inline_chapter_numbers in content_passage.ts), so
        // no verse has to check at compile time whether a chapter just opened.
        //
        // Larger than the text but adding no height, centred on the line's capitals (figures
        // are about 0.7em tall, so their middle is 0.35em above the baseline) so it overhangs
        // them equally above and below; much more and it would start to meet the neighbouring
        // lines. 'inline' sets the number itself: `show par` zeroes every glyph's edges in a
        // paragraph, so it overhangs its line without opening it, and its baseline drops by half
        // its extra height — half of the extra 0.8em is ~0.28em of the text, or 0.16em of the
        // number's own size (a positive baseline moves text down). 'inline_box' knocks it out
        // of a solid box with barely rounded corners, in the text colour (pages are always
        // white): a zero-height box with the drawing placed up out of it, as it isn't text. One
        // digit makes it square, and longer numbers widen it, keeping their room at the ends.
        //
        // A fixed gap rather than a space keeps justification from stretching it. `flush` cancels
        // the paragraph's first-line indent (the 1.5em set below) where a chapter opens a
        // paragraph that follows another, so the number starts at the margin as under a heading
        const mark = features.show_chapters_style === 'inline'
            ? `#text(size: 1.8em, weight: "bold", baseline: 0.16em, str(n))#h(0.3em)`
            : `#context {
    let num = text(size: 1.05em, weight: "bold", fill: white, top-edge: "bounds",
        bottom-edge: "bounds", str(n))
    let s = 1.3em.to-absolute()
    let w = calc.max(s, (measure(num).width + 0.75em).to-absolute())
    box(width: w, height: 0pt, place(top + left, dy: -0.35em - s / 2, box(width: w, height: s,
        radius: 0.12em, fill: text.fill, align(center + horizon, num))))
}#h(0.35em)`
        chapter += `#let ch(n, ..rest) = ch_update(n, ..rest)
#let ch_inline(n, flush: false) = [#if flush { h(-1.5em) }${mark}]`
    } else if (features.show_chapters_style === 'float') {
        // Large numeral placed in the margin at the start of the line (the left margin, or the
        // right in RTL text), its inner edge aligned to the text (not wrapped by it — Typst has
        // no CSS-style float/text-wrap-around-a-shape, so reserving exact line-space beside the
        // numeral would need measuring the paragraph itself, which #ch(n) doesn't have access
        // to; it's just a marker inline in already-fetched markup).
        // The size is one value for the whole document, fitted to the margin and the longest
        // chapter number the document reaches (see float_chapter_size).
        //
        // A zero-height block (rather than a bare place()) roots the numeral at #ch(n)'s own
        // position in the flow — non-floating place() anchors to its enclosing container's
        // origin, so repeated calls would otherwise all stack at the container's top edge. It
        // spans the full measure so its left and right are the text's own edges: holding nothing
        // but placed content it would otherwise shrink to nothing at the start edge, where
        // place(left) and place(right) meet and only the offset's sign tells them apart.
        // `below: 0pt` means the marker adds no space beneath itself, so the block that follows
        // sits at the numeral's top edge; the block's default `above` spacing is kept so a new
        // chapter is still separated from the previous one. top-edge/bottom-edge "bounds"
        // tightens the frame to the digit's own glyph bounds, so place(top + ...) puts the top of
        // the numeral level with the top of what follows: a section heading's capitals (#ch_tight,
        // which the generator puts before a heading; see tighten_chapter_before_heading in
        // content_passage.ts), or with `into_text` the first line of text, whose lines have no
        // height above their baseline (see the show par rule below), so the numeral is raised by
        // the text's cap height to stand level with its capitals. `sticky: true` keeps it with what
        // it opens — the block has no height of its own, so a page/column break falling right
        // after it would otherwise fit it at the foot of the page and start the chapter's text
        // overleaf, leaving a bare numeral under the previous chapter's last line.
        //
        // The one thing that would still push the following content below the numeral is a
        // section heading's own leading space. So #ch flags the chapter as just-opened; a heading
        // that immediately follows reads the flag and drops its leading space to rise level with
        // the numeral (see gen_heading_rules in content_passage.ts). The flag is cleared by that
        // heading, or by the first verse marker (#vn) when a chapter opens straight into text, so
        // later mid-chapter headings keep their normal spacing.
        //
        // The numeral hangs off the start of the lines by default, read from context so a
        // translation scoped to its own direction gets it on its own start side; #ch_float's
        // `side` pins it to a physical side instead, for a bilingual column whose start side is
        // the column gutter (see gen_multi_bible_grids in content_passage.ts)
        const num_size = parseFloat(float_chapter_size(request).toFixed(2))
        chapter += `#let ch_float(n, side: auto, into_text: false, ..rest) = {
    ch_update(n, ..rest)
    context {
        let num = text(size: ${num_size}em, weight: "bold",
            top-edge: "bounds", bottom-edge: "bounds", str(n))
        let offset = measure(num).width + ${FLOAT_CHAPTER_GAP}em
        let rise = if into_text {
            measure(text(top-edge: "cap-height", bottom-edge: "baseline", "H")).height
        } else { 0pt }
        let on_right = if side == auto { text.dir == rtl } else { side == right }
        block(width: 100%, below: 0pt, height: 0pt, sticky: true, if on_right {
            place(top + right, dx: offset, dy: -rise, num)
        } else {
            place(top + left, dx: -offset, dy: -rise, num)
        })
    }
    state("ch-float-open", false).update(true)
}
#let ch(n, ..rest) = ch_float(n, into_text: true, ..rest)
#let ch_tight(n, ..rest) = ch_float(n, ..rest)`
        // A two-column passage has no margin on the left of its text to hang a numeral in — only
        // the inter-column gutter, a few mm against a numeral several times wider, so the second
        // column's numeral would overprint the first column's text. Such passages re-bind #ch to
        // this divider pair instead, which needs no horizontal room of its own (see
        // gen_passage_inner in content_passage.ts)
        chapter += `\n${gen_ch_divider(leading, typography.spacing, 'rules')}`
            + `\n${gen_ch_divider_binding('ch_columns')}`
    } else {
        // 'heading' — Chapter N as a heading (font comes from the document-wide heading
        // show rule below, same as any other heading). It gets its own heading level so that
        // turning section headings off doesn't take chapter headings with it — the passage's
        // rules style this level and hide only the content's own levels (see gen_heading_rules)
        chapter += `#let ch(n, ..rest) = {
    ch_update(n, ..rest)
    heading(level: ${CHAPTER_HEADING_LEVEL}, ${chapter_label_expr(request.features.chapter_label)})
}`
        // A chapter heading leaves its own gap below, so a section heading straight after it
        // would stack its leading space on top and float far from the chapter it opens. #ch_tight
        // (see below) flags that section heading to drop its leading space, so the pair reads as
        // one break. Its natural top-edge is kept: it sits under another heading, not where a
        // line of text would, so it isn't flattened like the divider style's (see
        // gen_heading_rules in content_passage.ts)
        chapter += `\n#let ch_tight(n, ..rest) = {
    ch(n, ..rest)
    state("ch-heading-open", false).update(true)
}`
    }

    // Quiet chapter marker — marks the chapter without drawing anything. The
    // bilingual columns layout swaps the in-cell #ch for this so the marker isn't drawn once per
    // translation: the divider style draws a single divider at full grid width and the margin
    // number style keeps only the primary translation's numeral (see gen_multi_bible_grids in
    // content_passage.ts)
    chapter += `\n#let ch_quiet(n, ..rest) = ch_update(n, ..rest)`

    // Chapter marker for a chapter that opens straight into a section heading — the generator
    // swaps #ch for it wherever the markup has one directly followed by a heading (see
    // tighten_chapter_before_heading in content_passage.ts). Only the divider, heading and float
    // styles have anything different to do there, and they define their own alongside #ch (see
    // gen_ch_divider_binding and the styles above), so every other style just aliases #ch_tight
    // to #ch
    const own_tight = features.show_chapters
        && (is_divider_style(features.show_chapters_style)
            || features.show_chapters_style === 'heading' || features.show_chapters_style === 'float')
    if (!own_tight) {
        chapter += '\n#let ch_tight(n, ..rest) = ch(n, ..rest)'
    }

    // Verse marker (#vn) — superscript bold number glued to the next word with a narrow
    // no-break space (U+202F) so it can't be stranded at a line end when the text wraps
    const verse_mark = features.show_verses
        ? '[#text(weight: "bold", super(str(n)))#sym.space.nobreak.narrow]'
        : '[]'
    // Under the 'float' chapter style the first verse of a chapter also clears the just-opened
    // flag (see the #ch note above) so that a mid-chapter heading later on keeps its normal
    // leading; other styles keep the plain one-line definition
    const float_chapters = features.show_chapters && features.show_chapters_style === 'float'
    const verse = float_chapters
        ? `#let vn(n, ..rest) = {
    state("ch-float-open", false).update(false)
    ${verse_mark}
}`
        : `#let vn(n, ..rest) = ${verse_mark}`

    // Words of Jesus (#wj) — plain unless color/bold/italic styling is enabled
    const wj_styles:string[] = []
    if (features.show_wj) {
        if (features.show_wj_color) {
            wj_styles.push(`fill: rgb("${features.show_wj_color}")`)
        }
        if (features.show_wj_bold) {
            wj_styles.push('weight: "bold"')
        }
        if (features.show_wj_italic) {
            wj_styles.push('style: "italic"')
        }
    }
    const wj = wj_styles.length
        ? `#let wj(body, ..rest) = text(${wj_styles.join(', ')}, body)`
        : '#let wj(body, ..rest) = body'

    // Translators' additions (#add, words not in the original) — italic unless markings are off
    const add = features.show_markings
        ? '#let add(c, ..rest) = emph(c)'
        : '#let add(c, ..rest) = c'

    // The whole preamble, with the computed values substituted in. The chapter/verse/wj/add
    // markers vary with the feature options above; the poetry (#q, #qm), list (#li, #lim) and
    // character styles (#qc, #qr, #qd, #lh, #lf, #qac, #qs, #bk, #tl, #sig) are static
    // and approximate the Paratext USFM default stylesheet.
    return `

// Document setup
#set document(title: "${escape_typst_str(request.title)}")
${request.running_headings ? CHAPTER_MARKS : ''}
#set page(
    width: ${overrides.width ?? bled_width(page)},
    height: ${bled_height(page)},
    margin: ${margin},
    binding: ${binding},
    header: ${header},
    footer: ${footer},
    // Gap between the running header/footer and the body, as a share of the margin it sits in
    // (Typst's own default is 30%). Deliberately margin-relative rather than font-relative: an
    // em-based gap grows with the text size while the margin doesn't, so a large font would
    // push the running head off the top of the page. A share of the trim's margin, not the
    // emitted one, so a bleed doesn't move the running head
    header-ascent: (${page.margin_top}) * 40%,
    footer-descent: (${page.margin_bottom}) * 40%,
)
// How far the page's physical left and right edges lie beyond its content area (margin plus
// bleed), which borderless images reach out by. Need context
#let pb-edge-left() = ${edge_left}
#let pb-edge-right() = ${edge_right}
// Whether the page's inside (binding) edge is on its left. Needs context
#let pb-inside-left() = ${inside_left}
${gen_image_fill(request.image_crop)}
// How much picture-story prose enlarges emphasized sentences (see story_emphasis_size)
#let pb-emphasis-size = ${story_emphasis_size(request.story_layout)}em
#set text(font: (${fonts}), size: ${typography.font_size}, lang: "${typography.lang}", dir: ${
        typography.dir}, hyphenate: ${typography.hyphenate}${
        typography.text_color ? `, fill: rgb("${typography.text_color}")` : ''})
// Widow/orphan/runt/hyphenation break penalties pinned to Typst's current defaults so a
// version bump can't silently repaginate every document. Deliberately not raised: print-Bible
// convention tolerates the occasional widow to keep justified columns full and balanced —
// aggressive avoidance in dense 2-column / bilingual-cell text just trades single lines for
// ragged page bottoms.
#set text(costs: (orphan: 100%, widow: 100%, runt: 100%, hyphenation: 100%))
// spacing matches leading (rather than Typst's larger default) so a paragraph break reads the
// same as a wrapped line — indent alone marks a new paragraph, no added gap. A literal 0pt would
// make consecutive paragraphs overlap, since block spacing is additive on top of zero rather
// than replacing the line-height advance leading provides within a paragraph
#set par(
    leading: ${leading},
    spacing: ${leading},
    justify: ${justify},
    first-line-indent: (amount: 1.5em, all: false),
)
// Bring the list body (not the marker) to roughly the paragraph first-line indent. Typst only
// exposes indent (before the marker) and body-indent (marker to body), so the marker hangs in
// the indent space and indent is reduced to absorb the marker width + body-indent, leaving the
// text near 1.5em. Inter-item and outer spacing are pinned to leading so the list keeps the
// body-paragraph rhythm and still tracks the user's line_height setting
#set list(indent: 0.6em, spacing: ${leading})
#set enum(indent: 0.6em, spacing: ${leading})
#show list: set block(above: ${leading}, below: ${leading})
#show enum: set block(above: ${leading}, below: ${leading})
// Collapse every line's own height to zero so leading (above) is the whole baseline-to-baseline
// advance — see the long note by the leading calc for the full rationale. In short: Bible body
// text is dense with verse numbers and footnote markers, and with normal font-metric spacing
// each of those would make its line a little taller than the ones around it, so paragraph
// leading would visibly wobble line to line. Zeroing top-edge/bottom-edge means no glyph on a
// line — verse number, raised marker, tall fallback font — can push it open: uniform grid.
// Scoped (not global) so headings and the running header/footer keep Typst's metric-based
// spacing. list/enum/terms need their own rules — the par rule doesn't reach their item bodies,
// so without these their wrapped lines keep the font edges on top of leading and sit looser
#show par: set text(top-edge: 0pt, bottom-edge: 0pt)
#show list: set text(top-edge: 0pt, bottom-edge: 0pt)
#show enum: set text(top-edge: 0pt, bottom-edge: 0pt)
#show terms: set text(top-edge: 0pt, bottom-edge: 0pt)

// Heading font — applies document-wide to any heading (chapter markers, section headings)
#show heading: set text(font: "${escape_typst_str(typography.font_headings)}")

// Underline sits on the font's own metric by default (offset: auto), which in serif faces like
// Crimson Pro runs tight enough to the baseline to read as touching the letters. A small explicit
// offset clears them in any font. Editor prose is the only thing that underlines anything (custom
// pages and picture-story text), so this is document-wide purely to cover both of those paths
#set underline(offset: 0.12em)

// Footnote area styling. Everything that styles the footnote area has to live here, in the
// preamble, and not in a passage's scoped block: a page resolves its footnote area against the
// style chain in force before any content is laid out, so a footnote.entry rule introduced after
// the first piece of content on the page is accepted and then silently ignored.
// Both translator footnotes and study notes land here (study notes are footnotes with a blank
// mark — see studynote below), so one size covers Blueprint.footnote_size for both
${gen_footnote_separator(overrides.footnote_entry_width, typography.notes_dir)}
${gen_notes_locale(typography)}
#show footnote.entry: set text(size: ${typography.footnote_size})
${gen_footnote_entry_width(overrides.footnote_entry_width)}

// Glue each in-text footnote marker to whatever follows it. A marker is a link, and Bible markup
// often puts one hard against the next word (\`llamadme #footnote[...]Mara\`) — Typst drops the
// space before a marker, so marker + word read as one hyphenatable word and a justified line can
// end with a hyphen right after the marker. Typst's PDF export then fails on that hyphen
// ("expected link ancestor in logical tree"); a word joiner rules out a break there
#show footnote: it => [#it#sym.wj]

// Consumer-function definitions emitted by the USX→Typst converter
${chapter}
${verse}
${wj}
${add}
// Poetry — a 1em grid: each level indents one more step. A wrapped ("turn") line hangs
// two steps, so it never lands on the next structural level's position and can't be
// mistaken for one — the standard print-Bible treatment. Relative to the line's own
// indent, so it stays modest on narrow columns unlike the old fixed deep runover.
// q_base/qm_base take a base offset that drops every level by that many steps; a
// mainly-poetry book re-binds q/qm to pass base: 1 (see gen_passage_inner) so a
// first-level line sits flush at the margin instead of always indented
${gen_pad_start(typography)}
#let q_base(n, c, base: 0) = pad_start(
    1em * calc.max(n - base, 0),
    par(hanging-indent: 2em, c),
)
// Embedded poetry — one step deeper than the equivalent q level so it stays distinct
#let qm_base(n, c, base: 0) = pad_start(
    1em * calc.max(n + 1 - base, 0),
    par(hanging-indent: 2em, c),
)
#let q(n, c, ..rest) = q_base(n, c)
#let qm(n, c, ..rest) = qm_base(n, c)
// List entry (USFM \li) — same 1em grid as poetry: one step per level, and a wrapped
// line hangs two steps so it can't be mistaken for a deeper-level item
#let li(n, c, ..rest) = pad_start(
    1em * n,
    par(hanging-indent: 2em, c),
)
// Embedded list entry — one step deeper than the equivalent li level
#let lim(n, c, ..rest) = pad_start(
    1em * (n + 1),
    par(hanging-indent: 2em, c),
)
// Stanza break (USFM \b) — a deliberate blank line between poetry stanzas
#let b(..rest) = v(1em)
// Chapter break (the generator's, not USFM's) — an empty line before a chapter that is a work of
// its own, each psalm (see psalm_breaks in content_passage.ts). Weak, so it merges with the
// paragraph spacing it stands in for (hence twice the leading: that spacing plus the empty line)
// and is dropped at the top of a page or column
#let ch_break() = v(2 * ${leading}, weak: true)
// Non-leveled wrapped paragraphs
#let qc(c, ..rest) = align(center, c)
#let qr(c, ..rest) = align(end, c)
// Poetic descriptor (USFM \qd) — a rare Hebrew musical postscript; just italicise it
// like the other paratextual notes (\qs etc.), no bespoke indent for now
#let qd(c, ..rest) = emph(c)
// Descriptive title (USFM \d) — a Psalm's Hebrew superscription (e.g. "A Psalm of David,
// to the tune of..."); italicised like the other paratextual notes above, no bespoke
// indent for now. Its own paragraph, since a translation whose verses are plain prose (the
// Hebrew WLC) would otherwise run the title into verse 1 on the same line
#let d(c, ..rest) = par(emph(c))
// List header and footer (USFM \lh, \lf) — each a paragraph of its own (as fetch.bible's HTML
// has them), whose markup has only a line break, not a blank line, between it and its
// neighbours, so as plain inline content consecutive ones would run together (the BSB's
// "And there was evening…" lines, and verses closing the letters of Revelation 2-3)
#let lh(c, ..rest) = par(strong(c))
#let lf(c, ..rest) = par(c)
// Character styles with no native Typst equivalent
#let qac(c, ..rest) = emph(c)
#let qs(c, ..rest) = emph(c)
#let bk(c, ..rest) = emph(c)
#let tl(c, ..rest) = emph(c)
#let sig(c, ..rest) = emph(c)
// Original-language word glosses used by study notes — no special styling for now
#let greek(c, ..rest) = c
#let hebrew(c, ..rest) = c
#let aramaic(c, ..rest) = c
#let latin(c, ..rest) = c
// Study note footnote — hidden in-text marker and entry mark (verse numbers are the reference).
// Defined here (global scope) so it keeps working even when a passage scope later shadows
// #footnote to disable regular translator footnotes — closures capture this binding, not that one.
// Labelled so the footnote area can give study notes a language of their own (gen_notes_locale)
#let studynote(body) = [#footnote(numbering: n => [], body)<${STUDYNOTE_LABEL}>]

`.trim()}
