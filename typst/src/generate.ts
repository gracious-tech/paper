
import {escape_typst_str} from 'typst-utils'

import {gen_preamble, gen_chapter_mark, gen_furniture_cell, gen_furniture_slots,
    gen_furniture_heading, gen_running_states, gen_title_page_gate, gen_physical_row,
    INERT_RUNNING_SEED, FURNITURE_RULES} from './preamble.js'
import {gen_passage, gen_passage_facing, passage_columns, text_chapter_style}
    from './content_passage.js'
import {gen_title} from './content_title.js'
import {gen_custom} from './content_custom.js'
import {gen_lines} from './content_lines.js'
import {gen_picture_story} from './content_picture_story.js'
import {gen_toc} from './content_toc.js'
import {parse_unit, to_pt} from './helpers.js'
import {gen_locale_args} from './lang.js'
import {alternating_margin_dict, bled_height, bled_margins, bled_width, edge_left_expr,
    fixed_edge_left, fixed_inside_left, inside_left_expr} from './page_bleed.js'

import type {PreambleOverrides, RunningSeed} from './preamble.js'
import type {PageConfig, TextDir, TypstRequest, TypstContentItem, TypstPassage} from './types.js'


// How a compile's margins relate to the physical page — either Typst's own inside/outside swap
// (alternating each page by parity, for ordinary continuous book flow) or a fixed physical side
// pinned for every page of the compile (for half-blank/notetaking layouts, where content must
// stay on the same side as its facing notes page throughout — even across multiple content
// pages, which Typst's own binding would otherwise alternate internally)
export type MarginMode =
    | {kind:'alternating', binding:'left'|'right'}
    | {kind:'fixed', side:'left'|'right'}


// Build the #set page margin dict + binding for a MarginMode, plus where the page's physical left
// edge lies from its content (see edge_left_expr) and whether its inside edge is on the left.
// 'fixed' 'left' means this page is always the verso/left half of a spread, so its near-spine
// (inner) margin sits on the physical right; 'right' (recto) puts inner on the physical left
function margin_overrides(page:PageConfig, mode:MarginMode)
        :{margin:string, binding:'left'|'right', edge_left:string, inside_left:string} {
    if (mode.kind === 'alternating') {
        return {
            binding: mode.binding,
            margin: alternating_margin_dict(page),
            edge_left: edge_left_expr(page, mode.binding),
            inside_left: inside_left_expr(mode.binding),
        }
    }
    const margins = bled_margins(page)
    const [left, right] = mode.side === 'left'
        ? [margins.outside, margins.inside]
        : [margins.inside, margins.outside]
    return {
        binding: mode.side,
        margin: `(top: ${margins.top}, bottom: ${margins.bottom}, left: ${left}, right: ${right})`,
        edge_left: fixed_edge_left(page, mode.side),
        inside_left: fixed_inside_left(mode.side),
    }
}


// Generate a single Typst document string from a request
// This is the "inner" function — produces a compilable .typ file
// For features that need multi-document compilation (alternate interleaving, half-blank),
// use generate_pdf() instead which handles the full pipeline
// start_page offsets the built-in page counter so numbering stays continuous when a book is
// assembled from several separately-compiled documents (see compile_group in pdf_postprocess.ts).
// margin_mode defaults to alternating-by-start_page-parity (see margin_overrides); half-blank
// passages pass a 'fixed' mode instead (see pdf_postprocess.ts)
export function generate_typst(request:TypstRequest, start_page = 1, margin_mode?:MarginMode):string {
    const parts:string[] = []

    // Must precede any page content to take effect on this document's first page
    if (start_page > 1) {
        parts.push(`#counter(page).update(${start_page})`)
    }

    // Each content item compiles as its own document, so its physical first page is always
    // "odd" as far as Typst's inside/outside margin swap is concerned — counter(page).update()
    // above only affects displayed numbers, not that swap. When this item's true position in
    // the assembled book is an even page, flip the binding so "inside" still lands on the
    // correct physical side (see margin_overrides)
    const mode = margin_mode ?? {kind: 'alternating', binding: start_page % 2 === 0 ? 'right' : 'left'}

    // Document preamble (page, fonts, paragraph, footer). The first item's running-head values
    // seed the states, so the furniture on this compile's own first page — laid out before any
    // of that page's content has run — already shows the right book/chapter (see RunningSeed)
    const seed = running_seed(request.content[0])
    const states = gen_running_states(seed)
    parts.push(gen_preamble(request, {...margin_overrides(request.page, mode), seed}))

    // What the preamble's own justification rule left in effect — items only emit their own
    // where their answer differs from it, and each one that does stays in effect for the items
    // after it (a set rule at this level runs to the end of the document), so this tracks it
    let justified = request.typography.justify !== false

    // Render each content item on its own page(s)
    for (let i = 0; i < request.content.length; i++) {
        const item = request.content[i]!

        if (i > 0) {
            parts.push('#pagebreak()')
        }

        // Set the item's column count on the page itself (a set page rule on the fresh empty
        // page reconfigures it without inserting another break)
        parts.push(gen_page_columns(item))

        // Justification for this item's own text — see item_justifies
        if (item_justifies(item, request) !== justified) {
            justified = !justified
            parts.push(`#set par(justify: ${justified})`)
        }

        // Reset the running-heading state for this item — see gen_running_state_reset
        parts.push(gen_running_state_reset(item, states))

        parts.push(gen_content_item(item, request))
    }

    return parts.join('\n\n')
}


// The fixed physical side a half-blank passage's content lives on, given which side its facing
// notes page is pinned to (null when the passage isn't half-blank at all). Shared by the
// running-heading override below and pdf_postprocess.ts's margin-mode wiring (assemble_pages/
// process_faced), so both agree on which side is which
export function half_blank_content_side(half_blank:'left'|'right'|null):'left'|'right'|null {
    if (half_blank === 'left') {
        return 'right'
    }
    if (half_blank === 'right') {
        return 'left'
    }
    return null
}


// The running-head values an item starts on. Passages take book/chapter from their own data,
// while every other item type is inactive, since title/custom/lines/picture-story pages have no
// book/chapter to show; picture stories' pages are still numbered. Used both for the state
// resets below and as the state seed of a compile opening on this item (see RunningSeed)
function running_seed(item:TypstContentItem|undefined):RunningSeed {
    if (item?.type === 'picture_story') {
        return {...INERT_RUNNING_SEED, numbered: true}
    }
    if (item?.type !== 'passage') {
        return INERT_RUNNING_SEED
    }
    return {
        active: true,
        numbered: true,
        book: item.book_name,
        chapter: item.start_chapter,
        // half_blank passages always land on a fixed physical side regardless of the page — see
        // process_faced in pdf_postprocess.ts — so the live per-page parity check in preamble.ts
        // is overridden with that fixed side instead
        side: half_blank_content_side(item.half_blank),
    }
}


// Reset the running-heading state (read by preamble.ts's page-furniture row) at the start of
// each content item, so a compile holding several items switches over at each one, and mark the
// chapter a passage opens on, which the #ch(n) calls through it then mark on from (see
// CHAPTER_MARKS in preamble.ts). `states` carries the compile's seeded state accessors, so every
// access to a key shares one initial value (see gen_running_states)
function gen_running_state_reset(
    item:TypstContentItem, states:ReturnType<typeof gen_running_states>,
):string {
    const seed = running_seed(item)
    const numbered = `#${states.numbered}.update(${seed.numbered})`
    if (!seed.active) {
        return `#${states.active}.update(false)\n${numbered}`
    }
    const side = seed.side ? `"${seed.side}"` : 'none'
    return `#${states.active}.update(true)
${numbered}
#${states.book}.update("${escape_typst_str(seed.book)}")
#${gen_chapter_mark(String(seed.chapter), 'item')}
#${states.side}.update(${side})`
}


// Emit the page-level column setting for an item. Columns live on the page rather than in a
// #columns block so each page is its own layout region — footnotes inside a book-length
// #columns block forced Typst to re-lay the whole book per footnote (gigabytes of memory for
// footnote-heavy 2-column books), while page-sized regions keep the same layout cheap.
function gen_page_columns(item:TypstContentItem):string {
    if (item.type === 'passage' && passage_columns(item) === 2) {
        return `#set columns(gutter: ${item.column_gap})\n#set page(columns: 2)`
    }
    return '#set page(columns: 1)'
}


// Average character advance of a text serif as a fraction of the font size — enough to turn a
// measure into an approximate characters-per-line count. The thresholds below are soft, so a
// wider or narrower face shifting this a little doesn't change the outcome.
const AVG_CHAR_EM = 0.5

// Characters-per-line floors for justifying. Printed bibles justify two-column text at ~30
// characters a line, which optimal line breaking plus hyphenation fills cleanly. Without
// hyphenation the breaker can't split a word to fill a line, so it needs a comfortably wider
// measure before justification stops opening rivers of whitespace.
const JUSTIFY_MIN_CHARS = 30
const JUSTIFY_MIN_CHARS_NO_HYPHEN = 45


// Approximate characters per line of an item's measure: the page's text width, or half of it
// (less the gap) when a passage sets its text in two columns — either a 2-column page or the
// bilingual 'columns' layout's grid cells, which are mutually exclusive (a multi-bible passage
// is always single-column, see passage_columns). Facing pages aren't narrow — each half of the
// double page is a full page's measure — and they never reach here anyway (generate_typst_facing).
function item_chars_per_line(item:TypstContentItem, page:PageConfig, font_size:string):number {
    const pt = (value:string) => {
        const {num, unit} = parse_unit(value)
        return to_pt(num, unit)
    }
    let measure = pt(page.width) - pt(page.margin_left) - pt(page.margin_right)
    if (item.type === 'passage'
            && (passage_columns(item) === 2
                || (item.bibles.length > 1 && item.multi_layout === 'columns'))) {
        measure = (measure - pt(item.column_gap)) / 2
    }
    return measure / (AVG_CHAR_EM * pt(font_size))
}


// Whether an item's text is justified (the caller emits a rule only where this differs from
// what the preamble already set). Only running text ever is — a passage or a custom page —
// so title pages, lines pages and picture stories are never justified whatever the blueprint
// says: their text is display-size, hand-placed or fitted to its box at render time (a picture
// story's body runs up to 3x the body size, a few words a line), none of which is a measure
// worth stretching to. For running text an explicit blueprint choice wins, and 'auto' (null)
// justifies only where the measure holds enough characters to fill a line without opening
// rivers of whitespace.
function item_justifies(item:TypstContentItem, request:TypstRequest):boolean {
    if (item.type !== 'passage' && item.type !== 'custom') {
        return false
    }
    const {justify, hyphenate, font_size} = request.typography
    if (justify !== null) {
        return justify
    }
    const min = hyphenate ? JUSTIFY_MIN_CHARS : JUSTIFY_MIN_CHARS_NO_HYPHEN
    return item_chars_per_line(item, request.page, font_size) >= min
}


// Whether a passage renders as facing pages (the 'alternate' layout: translations end up on
// alternating pages, each pair reading as one open spread). Such passages compile as their
// own double-width document that post-processing splits down the centre — see process_facing
// in pdf_postprocess.ts — so nothing can merge into or out of them.
export function passage_is_alternate(item:TypstContentItem):boolean {
    return item.type === 'passage' && item.bibles.length > 1 && item.multi_layout === 'alternate'
}


// Generate the double-width document for a facing-pages passage. Every double page is one
// full spread (verso | recto): outer margins sit on both outside edges and the two inner
// margins meet at the centre cut (the grid gutter), so no margin mirroring is needed and each
// half ends up with exactly the target page's text block. start_page is the final (post-split)
// page number of the first half — each half prints its own computed number, since the built-in
// counter only advances once per double page.
export function generate_typst_facing(
    request:TypstRequest, passage:TypstPassage, start_page = 1,
):string {
    const {page, typography} = request

    // Fixed left/right margins (no inside/outside alternation across double pages): both outer
    // edges carry the outside margin and its bleed, and the centre gutter is both halves' inside
    // margins and their bleed, so each half is a whole printed page once the double page is cut
    const margins = bled_margins(page)
    const margin = `(top: ${margins.top}, bottom: ${margins.bottom}, `
        + `left: ${margins.outside}, right: ${margins.outside})`

    // Page number + running heading, into whichever slot (header/footer) the blueprint
    // chose — always overridden explicitly (even when 'none') rather than left to
    // gen_preamble's own default, since that default's dynamic left/right parity check
    // doesn't apply to a facing document's fixed left-half/right-half layout
    const gutter = `2 * ${margins.inside}`
    // The passage's own values seed the running-head states, so the furniture on the first
    // double page — laid out before any of that page's content has run — already shows the
    // right book/chapter rather than the states' empty defaults (see RunningSeed)
    const seed = running_seed(passage)
    const states = gen_running_states(seed)
    const furniture = gen_facing_furniture(request, seed, start_page, gutter,
        !!passage.passage_title, passage.book_name2)
    // One half's text width — what footnote entries are capped to so a long note stays on the
    // page it belongs to once split_facing cuts the double page down the centre
    const half_width = `${page.width} - ${page.margin_left} - ${page.margin_right}`
    const overrides:PreambleOverrides = {
        width: `2 * ${bled_width(page)}`, margin, seed, footnote_entry_width: half_width,
        edge_left: margins.outside,
        inside_left: 'false',
    }
    if (request.running_position === 'footer') {
        overrides.footer = furniture === 'none' ? 'none' : `context ${furniture}`
    } else {
        overrides.header = furniture === 'none'
            ? 'context counter(footnote).update(0)'
            : `context {
    counter(footnote).update(0)
    ${furniture}
}`
    }

    const parts:string[] = []
    parts.push(gen_preamble(request, overrides))
    // Seed the running-heading state for this passage — facing documents don't go through
    // generate_typst's per-item loop, so this mirrors gen_running_state_reset manually. A
    // facing passage can itself span multiple chapters, so #ch(n) calls within its content
    // (via gen_passage_facing below) keep marking the chapter from here, same as any other
    // passage. running-side isn't relevant here — facing pages don't interact with half_blank
    parts.push(`#${states.active}.update(true)
#${states.book}.update("${escape_typst_str(passage.book_name)}")
#${gen_chapter_mark(String(passage.start_chapter), 'item')}`)
    parts.push(gen_passage_facing(passage, page, request.image_style,
        typography.font_size, typography.font_text2,
        typography.font_headings2, typography.font_size2, typography.font_fallbacks2,
        gen_locale_args(typography.lang2, typography.dir2), typography.line_height,
        typography.line_height2,
        gutter,
        text_chapter_style(request.features),
        request.features.show_chapters_first || passage.continues, typography.poetry_outdent,
        request.running_headings))
    return parts.join('\n\n')
}


// One half's 3-cell left/center/right row (mirrors the general-case layout in preamble.ts's
// gen_page_furniture_row, but with a statically known side — a facing document's two halves
// are always verso-left/recto-right, never determined dynamically)
function furniture_half_row(dir:TextDir, is_recto:boolean, outer:string, center:string):string {
    const outer_cell = `align(${is_recto ? 'right' : 'left'}, ${outer})`
    const center_cell = `align(center, ${center})`
    const cells = is_recto
        ? ['none', center_cell, outer_cell]
        : [outer_cell, center_cell, 'none']
    return gen_physical_row(dir, ['1fr', '1fr', '1fr'], cells, 'align: horizon')
}


// Build the facing-pages page-number + running-heading row: each half gets its own computed
// page number (the built-in counter only advances once per double page — see start_page's doc
// comment above) and the running heading in its own translation's book name (`book_name2` for
// the second translation's half; the chapter is shared, since the halves' rows are aligned).
// Returns a raw block expression (not context-wrapped, matching gen_page_furniture_row's
// contract) or 'none' when neither feature is on — see generate_typst_facing for how it's
// combined with the header's footnote-counter reset
function gen_facing_furniture(
    request:TypstRequest, seed:RunningSeed, start_page:number, gutter:string, has_title:boolean,
    book_name2:string|null,
):string {
    if (!request.running_pages && !request.running_headings) {
        return 'none'
    }

    // Each half computes its own page number and heading. Ungated (unlike the general case) — a
    // facing compile is a single passage end to end, so every one of its pages is a passage page.
    // The halves show the same verses, so the spread's range is the left half's first chapter
    // to the right half's last: the left half carries the lower page number, read first. Each
    // half's book is the translation it shows, as is a recto's chapter (see CHAPTER_MARKS); a
    // verso's is always the primary's, as only its last verses are marked (see
    // mark_row_chapter_ends in content_passage.ts)
    const heading = (recto:boolean, second:boolean) => gen_furniture_cell(
        request.running_headings, gen_furniture_heading(seed, String(recto),
            second ? book_name2 ?? undefined : undefined, recto && second), null)
    const number = (expr:string) =>
        gen_furniture_cell(request.running_pages, `str(${expr})`, null)

    // The content grid runs in text direction, so an RTL document puts the primary translation
    // on the right half and the second on the left
    const dir = request.typography.dir
    const left = gen_furniture_slots(request, number(`${start_page} + 2 * (n - 1)`),
        heading(false, dir === 'rtl'))
    const right = gen_furniture_slots(request, number(`${start_page} + 2 * n - 1`),
        heading(true, dir !== 'rtl'))

    // A facing document renders exactly one passage, so its own title (if any) is what decides
    // whether the double page it opens on drops header furniture — see gen_title_page_gate
    const row = gen_physical_row(dir, ['1fr', '1fr'], [
        furniture_half_row(dir, false, left.outer, left.center),
        furniture_half_row(dir, true, right.outer, right.center),
    ], `column-gutter: ${gutter}`)

    return `{
        ${FURNITURE_RULES}
        let n = counter(page).get().first()
        ${gen_title_page_gate(has_title, request.running_position, row)}
    }`
}


// Generate a minimal Typst document for a blank page (used in post-processing). Blank/lines
// pages are pre-compiled once and their single page reused at many different positions, so
// callers pick the right MarginMode up front for however this instance will be used: generic
// padding blanks alternate by true absolute parity, while notetaking facing pages need a fixed
// side (see margin_overrides and pdf_postprocess.ts's assemble_pages/process_faced)
export function generate_typst_blank(
    request:TypstRequest, margin_mode:MarginMode = {kind: 'alternating', binding: 'left'},
):string {
    const overrides = margin_overrides(request.page, margin_mode)
    return `#set page(
    width: ${bled_width(request.page)},
    height: ${bled_height(request.page)},
    margin: ${overrides.margin},
    binding: ${overrides.binding},
)`
}


// Generate a minimal Typst document for a lines page (used in post-processing)
export function generate_typst_lines(
    request:TypstRequest, spacing:string,
    margin_mode:MarginMode = {kind: 'alternating', binding: 'left'},
):string {
    return `${generate_typst_blank(request, margin_mode)}

${gen_lines({type: 'lines', spacing})}`
}


// Render a single content item to Typst
function gen_content_item(item:TypstContentItem, request:TypstRequest):string {
    switch (item.type) {
        case 'passage':
            return gen_passage(item, request.page, request.image_style,
                request.typography.font_size,
                request.typography.font_text2, request.typography.font_headings2,
                request.typography.font_size2, request.typography.font_fallbacks2,
                gen_locale_args(request.typography.lang2, request.typography.dir2),
                request.typography.line_height, request.typography.line_height2,
                text_chapter_style(request.features),
                request.features.show_chapters_first || item.continues,
                request.typography.poetry_outdent, request.running_headings)
        case 'title':
            return gen_title(item, request.page, request.titlepage.font,
                request.titlepage.frame, request.titlepage.color_text,
                request.titlepage.color_frame, request.titlepage.text_size,
                request.titlepage.icon_size)
        case 'custom':
            return gen_custom(item, request.typography.font_size, request.typography.spacing)
        case 'lines':
            return gen_lines(item)
        case 'picture_story':
            return gen_picture_story(item, request.page, request.image_style,
                request.story_layout, request.story_alternate, request.typography.line_height,
                request.typography.font_size, {
                    font: request.typography.font_text2,
                    fallbacks: request.typography.font_fallbacks2,
                    size: request.typography.font_size2,
                    locale: gen_locale_args(request.typography.lang2, request.typography.dir2),
                    reference: request.story_text2 === 'reference',
                })
        case 'toc':
            return gen_toc(item, request.titlepage.font, request.typography.font_size,
                request.typography.line_height, request.typography.spacing)
    }
}
