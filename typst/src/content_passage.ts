
import {escape_typst_str} from 'typst-utils'

import {CHAPTER_HEADING_LEVEL, LARGE_POETRY, LOTS_OF_POETRY, SECTION_HEADING_LEVELS, TITLE_MARKER,
    escape_typst, escape_svg_for_typst, gen_fitted_image, heading_spacing, is_divider_style,
    is_inline_style, parse_unit} from './helpers.js'
import {build_aligned_rows} from './bilingual.js'
import {gen_detected_dir_arg} from './lang.js'
import {IMAGE_MAX_SHARE, beside_text_size, content_size, length_pt, typst_pt}
    from './image_layout.js'
import {bled_margins, bled_width, plus_bleed_y} from './page_bleed.js'

import type {BiblePassageData, FeatureConfig, ImageStyle, PageConfig, TypstContentItem,
    TypstPassage, TypstPassageImage} from './types.js'


// How chapter markers are drawn document-wide (Blueprint show_chapters_style, or 'none' when
// chapter numbers are hidden). Consulted where a layout can't render the document-wide marker as
// is: the bilingual columns layout, where it would otherwise draw once inside each translation's
// cell (see gen_multi_bible_grids), and two-column passages, which have no margin for the 'float'
// style's numeral (see gen_passage_inner)
export type ChapterStyle = 'divider' | 'pill' | 'inline' | 'inline_box' | 'float' | 'heading'
    | 'none'


// The chapter marker drawn in a passage's text. The 'titlepage' style draws none there, its
// chapters opening on pages of their own instead (see chapter_parts.ts)
export function text_chapter_style(features:FeatureConfig):ChapterStyle {
    return features.show_chapters && features.show_chapters_style !== 'titlepage'
        ? features.show_chapters_style : 'none'
}


// The chapter marker the USX->Typst converter emits at each chapter's opening verse
const CH_MARKER = /#ch\((\d+)\)/g


// The highest chapter number the given content reaches — what the 'float' chapter style sizes its
// margin numeral to fit (see float_chapter_size in preamble.ts). Read off the #ch() markers in the
// already-rendered passage markup: a passage records the chapter it opens on but not the one it
// ends on, so its own content is the only place the real range is written down
export function max_chapter_in_content(content:TypstContentItem[]):number {
    let max = 1
    for (const item of content) {
        if (item.type !== 'passage') {
            continue
        }
        max = Math.max(max, item.start_chapter)
        for (const bible of item.bibles) {
            for (const match of bible.content.matchAll(CH_MARKER)) {
                max = Math.max(max, Number(match[1]))
            }
        }
    }
    return max
}


// Generate Typst markup for a passage's image, shown at the top of its first page before any
// headings/content, at full width in the shape it's laid out at (see image_layout.ts), shrunk
// rather than cropped past its share of the page. A borderless image reaches the printed page's
// edges, bleed included (see gen_borderless_passage_image); every other style stays within the
// page's margins (see gen_inflow_passage_image). Either way the same gap follows it (see
// image_below)
function gen_passage_image(
    image:TypstPassageImage, page:PageConfig, image_style:ImageStyle, spacing:number,
    line_height:number,
):string {
    if (image_style === 'borderless') {
        return gen_borderless_passage_image(image, page, ['-pb-edge-left()'], spacing, line_height)
    }
    return `#${no_spacing_below(gen_inflow_passage_image(image, page, image_style))}
#v(${image_below(spacing, line_height)})`
}


// Wrap block content so the flow adds no spacing of its own below it, leaving an explicit `v()`
// as the whole gap. An inline image (a box in a paragraph) would otherwise also get the
// paragraph spacing, an extra line advance
function no_spacing_below(content:string):string {
    return `block(below: 0pt, ${content})`
}


// The gap from a passage image's bottom edge down to the first baseline below it, in body-line
// advances, whatever the image style: one blank line slot, so the gap keeps the text's own
// rhythm. Body lines have no height of their own (see gen_preamble), so the first line's
// capitals rise into it
const PASSAGE_IMAGE_BELOW_LINES = 2


// The gap below a passage image (see PASSAGE_IMAGE_BELOW_LINES) for the body's line_height,
// scaled by the document's spacing
function image_below(spacing:number, line_height:number):string {
    return spaced(PASSAGE_IMAGE_BELOW_LINES * line_height, spacing)
}


// A gap of `ems` scaled by the document's spacing (see TypographyConfig.spacing), as a Typst length
function spaced(ems:number, spacing:number):string {
    return `${Number((ems * spacing).toFixed(3))}em`
}


// A padded (plain/painted/torn) passage image as a code expression (no leading #, so it can also
// be a grid cell): normal in-flow content already respects the page's margins. As wide as the
// space it's in, up to its share of the content area's height (see beside_text_size), and
// centred when that makes it narrower. How the image fills its box follows its style (see
// gen_fitted_image)
function gen_inflow_passage_image(image:TypstPassageImage, page:PageConfig, image_style:ImageStyle)
        :string {
    const img = gen_fitted_image(escape_typst_str(image.filename), image_style)
    const max_h = typst_pt(content_size(page).height * IMAGE_MAX_SHARE)
    return `layout(size => {
    let img_h = calc.min(size.width / ${image.shape}, ${max_h})
    align(center, box(width: img_h * ${image.shape}, height: img_h, clip: true,
        ${img}))
})`
}


// A borderless passage image, placed out of the flow from the printed page's top edge (bleed
// included) down to its height beside text (see beside_text_size), once from each of `dxs`: how
// far right of the content area's left edge a page's own left edge lies (expressions needing
// context, see pb-edge-left in preamble.ts), so a facing document can repeat it on both halves.
// Full width it reaches the page's sides too; shrunk to its share of the page, it's centred on the
// page instead. A spacer then reserves its height in the flow, less the top margin it overlaps
// (bleed included), plus the gap every passage image keeps below it (see image_below)
function gen_borderless_passage_image(image:TypstPassageImage, page:PageConfig, dxs:string[],
        spacing:number, line_height:number):string {
    const filename = escape_typst_str(image.filename)
    const page_w = bled_width(page)
    const top = bled_margins(page).top
    const size = beside_text_size(page, 'borderless', image.shape)
    const full_width = size.width >= length_pt(page.width)
    const width = full_width ? page_w : typst_pt(size.width)
    const places = dxs.map(dx => `    place(top + left, dx: ${dx}, dy: -${top},
        block(width: ${page_w}, align(center,
            image("${filename}", width: ${width}, height: img_h, fit: "cover"))))`)
    return `#context {
    let img_h = ${plus_bleed_y(typst_pt(size.height), page)}
${places.join('\n')}
    v(img_h - ${top} + ${image_below(spacing, line_height)})
}`
}


// Inline passage title/subtitle sizing. The title is this multiple of the section headings' size,
// so it stays clearly above them whatever their size (1.8x the body text at the default 0.9).
// The subtitle, relative to the body text, sits well below the title's size so it reads as
// subordinate rather than as a second title line
const PASSAGE_TITLE_HEADINGS_MULT = 2
const PASSAGE_SUBTITLE_SIZE = '1.2em'
// Gap from the title's last baseline down to the top of the subtitle's capitals. It has to be
// explicit, since the title block's lines have no height of their own (see gen_passage_title).
// Generous, so the subtitle reads as a separate line attached to the title rather than as
// another wrapped line of it
const PASSAGE_SUBTITLE_GAP = '3em'
// Gap from the heading text down to the decorative icon below it
const PASSAGE_ICON_GAP = 3
// Space between an inline passage title and the passage text below it. Generous, so the book
// title stands clearly apart from the passage (a bare paragraph break would leave it only one
// line's gap above the first verse). Measured from the title's baseline, since paragraph line
// boxes are collapsed to their baseline document-wide (see preamble.ts)
const PASSAGE_TITLE_BELOW = 2.8


// The `fill` argument giving headings their own colour, or nothing so they keep the text's
function gen_headings_fill(passage:TypstPassage):string {
    return passage.headings_color ? `, fill: rgb("${passage.headings_color}")` : ''
}


// Generate the centred title (+ optional subtitle + icon) shown above a passage when passage
// titles render inline ('heading' mode) rather than as their own title page. Returned as a bare
// content expression so the caller can put it in the flow, float it to page scope, or repeat it
// once per facing half. It's styled like the section headings, in their font, weight, colour and
// (larger) size, but never italic and always centred, as a title. Leading is fixed at 1.4x each line's own
// size (em resolves per line) rather than inherited from the body, so a wrapped title spaces the
// same in every design — the
// same treatment a full title page gets. The block isn't a paragraph, so the preamble's rule
// flattening every line's height to its baseline doesn't reach it; it flattens its own instead,
// as section headings do, or the leading would be added on top of each line's height. Each line
// is then preceded by its cap height, which the flattening takes from its first line, so the
// space above the title and subtitle is unchanged. Justification and hyphenation are always off:
// a centred title must never be stretched to the measure or broken across lines. Paragraph
// spacing is zeroed so the title/subtitle gap is exactly PASSAGE_SUBTITLE_GAP — the document's
// own paragraph spacing would otherwise stack on top of it and vary with the user's line height.
function gen_passage_title(passage:TypstPassage, page:PageConfig):string {
    const title = passage.passage_title ?? ''
    const subtitle = passage.passage_subtitle
    const icon = passage.passage_icon
    const spacing = passage.spacing
    // A centred line of the block, its cap height put back above it
    const centred = (styled:string) => [
        `let line = ${styled}`,
        'v(measure(text(top-edge: "cap-height", bottom-edge: "baseline", line)).height)',
        'align(center, line)',
    ]
    const weight = passage.headings_bold ? '"bold"' : '"regular"'
    const size = `${(passage.headings_size * PASSAGE_TITLE_HEADINGS_MULT).toFixed(2)}em`
    const fill = gen_headings_fill(passage)
    // Title and subtitle each read in the direction of their own text (a user-typed title needn't
    // be in the translation's language)
    const lines = [
        'set par(leading: 1.4em, spacing: 0pt, justify: false)',
        `set text(font: "${escape_typst_str(passage.headings_font)}", hyphenate: false,`
            + ' top-edge: 0pt, bottom-edge: 0pt)',
        ...centred(`text(weight: ${weight}, size: ${size}${fill}`
            + `${gen_detected_dir_arg(title)}, [${escape_typst(title)}])`),
    ]
    if (subtitle) {
        lines.push(`v(${PASSAGE_SUBTITLE_GAP})`)
        lines.push(...centred(`text(size: ${PASSAGE_SUBTITLE_SIZE}`
            + `${gen_detected_dir_arg(subtitle)}, [${escape_typst(subtitle)}])`))
    }
    // Decorative icon under the heading, embedded as a recolored SVG. Assumed square, so it's
    // sized to the smaller of 80% of the trim width and 40% of its height (page.width/height
    // always share a unit — see gen_page in bible_content.ts)
    if (icon) {
        const page_w = parse_unit(page.width)
        const page_h = parse_unit(page.height)
        const icon_w = Math.min(page_w.num * 0.4, page_h.num * 0.3)
        const icon_bytes = `bytes("${escape_svg_for_typst(icon)}")`
        lines.push(`v(${spaced(PASSAGE_ICON_GAP, spacing)})`)
        lines.push(`align(center, image.decode(${icon_bytes},`
            + ` width: ${icon_w.toFixed(2)}${page_w.unit}))`)
    }
    return `context {\n    ${lines.join('\n    ')}\n}`
}


// Generate Typst markup for a Bible passage content item. font_size is the document text size
// (used to anchor heading sizes). font_text2/font_headings2/font_size2/font_fallbacks2 are only
// used when a second translation is actually rendered side-by-side (grid layout with 2 bibles)
// — see gen_multi_bible_grids. locale2 is the extra `text()` args giving that translation its
// own language/direction ('' = inherit; see gen_locale_args). chapter_first is whether the
// chapter the passage opens on gets its marker (see quiet_leading_chapter_marker), and
// chapter_ends whether each chapter's end is marked for a running heading (see
// mark_chapter_ends)
export function gen_passage(
    passage:TypstPassage, page:PageConfig, image_style:ImageStyle,
    font_size:string, font_text2:string, font_headings2:string, font_size2:string,
    font_fallbacks2:string[], locale2:string, line_height:number, line_height2:number,
    chapter_style:ChapterStyle, chapter_first:boolean,
    poetry_outdent:boolean, chapter_ends:boolean,
):string {
    const parts:string[] = []

    // Optional image, shown before any title/heading/content
    if (passage.image) {
        parts.push(gen_passage_image(passage.image, page, image_style, passage.spacing,
            line_height))
        parts.push('')
    }

    // Optional passage title + subtitle + icon. On a 2-column page it floats at the parent
    // (page) scope so it spans the full width above both columns — a plain block would sit
    // inside the first column
    if (passage.passage_title) {
        const block = gen_passage_title(passage, page)
        // Flag the page for the running header/footer, which leaves itself off it entirely
        parts.push(TITLE_MARKER)
        if (passage_columns(passage) === 2) {
            // A float's gap to the columns below is its `clearance`, not the block's `below`
            // (which a float ignores) — Typst's 1.5em default leaves the title almost touching
            // the first line of text, so it's set to the same gap the single-column path uses
            parts.push(`#place(top + center, scope: "parent", float: true,
    clearance: ${spaced(PASSAGE_TITLE_BELOW, passage.spacing)}, block(width: 100%, ${block}))`)
        } else {
            // width: 100% so the inner align(center) centres across the page, not the block's
            // shrink-wrapped content width
            const below = spaced(PASSAGE_TITLE_BELOW, passage.spacing)
            parts.push(`#block(width: 100%, below: ${below}, ${block})`)
        }
        parts.push('')
    }

    // Determine if we use multi-bible side-by-side grid (columns layout with 2+ bibles)
    const use_grid = passage.bibles.length > 1 && passage.multi_layout === 'columns'

    // Build the scoped block with passage-specific function definitions and show rules
    const inner = gen_passage_inner(passage, use_grid, font_size, font_text2, font_headings2,
        font_size2, font_fallbacks2, locale2, line_height, line_height2, passage.column_gap,
        chapter_style, chapter_first, poetry_outdent, chapter_ends)

    // Wrap in a scoped block so settings don't leak to other content
    parts.push(`#[
${inner}
]`)

    return parts.join('\n')
}


// Generate a passage for a double-width facing-pages document (see generate_typst_facing):
// the aligned rows' two columns become the two facing pages once post-processing splits each
// page down the centre. gutter is the centre gap (2x the inner margin, so each half keeps the
// target page's text width). Keeping a long footnote from straddling the cut is the preamble's
// job — see PreambleOverrides.footnote_entry_width.
export function gen_passage_facing(
    passage:TypstPassage, page:PageConfig, image_style:ImageStyle,
    font_size:string, font_text2:string, font_headings2:string, font_size2:string,
    font_fallbacks2:string[], locale2:string, line_height:number, line_height2:number,
    gutter:string, chapter_style:ChapterStyle, chapter_first:boolean, poetry_outdent:boolean,
    chapter_ends:boolean,
):string {
    const parts:string[] = []

    // A borderless image repeats on both halves too, each placed from its own half's left edge:
    // the double page's own for the verso, and one printed page further right for the recto
    if (passage.image && image_style === 'borderless') {
        parts.push(gen_borderless_passage_image(
            passage.image, page, ['-pb-edge-left()', `${bled_width(page)} - pb-edge-left()`],
            passage.spacing, line_height))
        parts.push('')

    // Any other image repeats on both halves within their margins, same as the title block below
    } else if (passage.image) {
        const half = gen_inflow_passage_image(passage.image, page, image_style)
        parts.push(`#${no_spacing_below(`grid(columns: (1fr, 1fr), column-gutter: ${gutter},
    ${half},
    ${half})`)}
#v(${image_below(passage.spacing, line_height)})`)
        parts.push('')
    }

    // The passage title (+ optional subtitle) repeats on both halves, since each becomes its
    // own physical page
    if (passage.passage_title) {
        const block = gen_passage_title(passage, page)
        // Same page flag as the single-page path — both halves of the double page carry the
        // title, so the whole spread's furniture goes (see gen_facing_furniture in generate.ts)
        parts.push(TITLE_MARKER)
        parts.push(`#block(width: 100%, below: ${spaced(PASSAGE_TITLE_BELOW, passage.spacing)}, grid(columns: (1fr, 1fr), column-gutter: ${gutter},
    ${block},
    ${block}))`)
        parts.push('')
    }

    // Same scoped block as gen_passage, with the facing gutter.
    // Chapter markers stay per-translation here: each half is split into its own physical page,
    // so a full-width divider would be cut in two and the second half's margin numeral lands in
    // a real inside margin — both already correct without the columns-layout adjustment. Only
    // the inline styles go through it, as each translation's number has to be moved onto its
    // own first verse (their #ch draws nothing; see inline_chapter_numbers)
    const grid_style = is_inline_style(chapter_style) ? chapter_style : 'none'
    const inner = gen_passage_inner(passage, true, font_size, font_text2, font_headings2,
        font_size2, font_fallbacks2, locale2, line_height, line_height2, gutter,
        grid_style, chapter_first, poetry_outdent, chapter_ends)
    parts.push(`#[
${inner}
]`)

    return parts.join('\n')
}


// Column count for a passage's pages. Columns are set at page level by the caller (see
// generate_typst) rather than wrapping content in a #columns block — footnote layout cost
// scales with the enclosing region, and a book-length block made large books explode in
// memory, while a page-sized region stays cheap. Multi-translation passages already split
// the page (side-by-side grid or facing halves), so they never combine with text columns.
export function passage_columns(passage:TypstPassage):1|2 {
    if (passage.bibles.length > 1) {
        return 1
    }
    if (passage.columns === 1) {
        return 1
    }
    if (passage.columns === 2) {
        return 2
    }
    // Auto: use columns for large poetry books
    return LARGE_POETRY.includes(passage.book) ? 2 : 1
}


// Generate the inner content of a passage block (function defs, show rules, content).
// gutter is the grid column gap when a multi-bible grid renders.
function gen_passage_inner(
    passage:TypstPassage, use_grid:boolean,
    font_size:string, font_text2:string, font_headings2:string, font_size2:string,
    font_fallbacks2:string[], locale2:string, line_height:number, line_height2:number,
    gutter:string,
    chapter_style:ChapterStyle, chapter_first:boolean, poetry_outdent:boolean,
    chapter_ends:boolean,
):string {
    const lines:string[] = []


    // Heading show rules
    lines.push(gen_heading_rules(passage, font_size, line_height))

    // Footnote rules (entry styling is document-wide — see gen_footnote_rules)
    lines.push(gen_footnote_rules(passage))

    // Flatten the baseline indent for poetry-heavy books (opt-out via the poetry_outdent
    // setting): re-bind #q/#qm so every poetry level shifts one step left — a first-level line
    // then sits flush at the margin like normal text rather than permanently indented (nearly
    // every line in these books is poetry, so the standard "quoted stanza" indent just wastes
    // the measure). Prose paragraphs keep their normal first-line indent — poetry levels are all
    // this setting touches, and books like Ecclesiastes are largely prose
    if (poetry_outdent && LOTS_OF_POETRY.includes(passage.book)) {
        lines.push('#let q(n, c, ..rest) = q_base(n, c, base: 1)')
        lines.push('#let qm(n, c, ..rest) = qm_base(n, c, base: 1)')
    }

    // The 'float' style's numeral hangs in the margin to the left of the text block, and a page
    // column has no margin there — the second column's numeral would land in the inter-column
    // gutter (a few mm, against a numeral several times wider) and overprint the first column's
    // text. Two-column passages re-bind #ch to draw the chapter divider instead, which needs no
    // horizontal room of its own (see gen_ch_divider_binding in preamble.ts). Bilingual passages
    // never reach this — they're always single-column (see passage_columns)
    if (chapter_style === 'float' && passage_columns(passage) === 2) {
        lines.push('#let ch = ch_columns')
        lines.push('#let ch_tight = ch_columns_tight')
    }

    // A heading (or the 'float' chapter marker's own block(), see chapter in preamble.ts)
    // normally precedes the passage's first paragraph, which is what stops Typst's
    // first-line-indent (all: false) from indenting it — that rule only skips a paragraph
    // immediately preceded by a non-paragraph flow item. When headings/chapters are hidden
    // (e.g. the "reading" preset) or absent from the source content, nothing plays that role,
    // so the passage's opening paragraph would wrongly get indented like a mid-flow
    // continuation. A zero-height block guarantees that role unconditionally, regardless of
    // heading/chapter settings — height/below 0pt keeps it invisible and spacing-neutral (an
    // equivalent #metadata(none) marker does NOT work: Typst ignores metadata entirely when
    // deciding whether the next paragraph follows a paragraph)
    lines.push('#block(below: 0pt, height: 0pt)')

    // Render the content (any 2-column layout comes from the page setting, not a block).
    // Unless chapter_first, a passage that opens exactly on a chapter boundary has its own
    // opening chapter marker quieted, leaving the passage reference to announce that chapter
    // (see quiet_leading_chapter_marker); the grid path does the same per translation
    const fetched = chapter_ends ? mark_chapter_ends([passage.bibles[0]!.content])[0]!
        : passage.bibles[0]!.content
    const own = passage.show_headings ? fetched : major_range_as_mr(fetched)
    const opened = chapter_first ? own : quiet_leading_chapter_marker(own)
    const content = use_grid ? null : breaks_psalms(passage, chapter_style)
        ? psalm_breaks(opened, passage.show_headings) : opened

    // The "heading-tight" flag, set here only when the passage actually opens with a heading, so
    // that heading drops its leading space and sits where the first line of text would (see
    // gen_heading_rules). Nothing precedes it to separate from: it opens either straight under
    // the passage title (whose own bottom margin is the gap) or at the top of a page column,
    // where a gap would drop it a line below the other column's first line. The grid path has
    // its own per-cell flag, so it only ever clears this one — as does a passage that opens with
    // text, so a flag no heading consumed can't leak into a later passage. Tested before the
    // rewrite below, which puts the flag's other producer (#ch_tight) in front of such a heading.
    // Section headings being hidden also leaves the flag down: the heading that would have
    // consumed it draws nothing, and a later chapter heading would otherwise take it and lose its
    // own leading space
    lines.push(`#state("heading-tight", false).update(${passage.show_headings && content !== null
        && HEADING_FIRST.test(content)})`)

    if (content === null) {
        lines.push(gen_multi_bible_grids(
            passage, gutter, font_text2, font_headings2, font_size2, font_fallbacks2, locale2,
            line_height, line_height2,
            chapter_style, chapter_first, chapter_ends))
    } else {
        // A bilingual book's passage that only one translation has (the other lacks the book)
        // still reads that translation's own way when the document runs the other (see
        // BiblePassageData.dir) — the rule precedes all of its paragraphs, as it has to
        const dir = passage.bibles[0]!.dir
        if (dir) {
            lines.push(`#set text(dir: ${dir})`)
        }
        // Only worth rewriting when headings actually render — with them hidden the flag would
        // be set and never consumed, and could then flatten the first heading of a later passage
        const body = is_inline_style(chapter_style)
            ? inline_chapter_numbers(content, !passage.show_headings) : content
        lines.push(mark_opening_chapter_marker(
            passage.show_headings ? tighten_chapter_before_heading(body) : body))
    }

    return lines.join('\n')
}


// Heading margins, expressed as fractions of one body line's advance (the `line_height` setting
// × font size — the same unit the body uses for its own leading/paragraph spacing) so a user's
// line_height opens up or tightens the space around headings in step with the text. `before` is
// the gap above the heading's glyphs; `after` is the whole baseline-to-baseline distance from the
// heading to its first line of text (Typst's own gap below a heading is zeroed for this — see
// gen_heading_rules), so at 1 a section heading sits exactly where one more line of the
// paragraph would. More space above than below, so a heading reads as belonging to the text it
// introduces rather than the text it follows.
const HEADING_MARGIN_LINES = {
    1: {before: 0.91, after: 1},
    2: {before: 1.09, after: 1},  // == Section: the common subheading
    3: {before: 0.54, after: 0.8},
}
// The 'heading' chapter style's "Chapter N" opens a bigger break than any section heading, so it
// gets the most space above. With only a title's margin it sat as far from the previous chapter's
// last line as from its own text, reading as a stanza break rather than a new chapter
const CHAPTER_HEADING_MARGIN_LINES = {before: 1.5, after: 1}
// The values above are calibrated against this heading-size multiplier (the Blueprint
// show_headings_size default) — both the gap above and the gap below a heading are scaled by
// headings_size / this, so the space around a heading grows and shrinks with the user's heading
// size while leaving the default design untouched.
const HEADING_MARGIN_REF_SIZE = 0.9
// The two-column grid can't use a heading's own leading `v()` for its top margin (a heading
// that opens a grid cell has that `v()` suppressed — see gen_heading_rules); it puts
// `HEADING_MARGIN_LINES[2].before + GRID_LEAD_EXTRA_LINES` on the whole row instead. The extra
// compensates for the single-column heading keeping its font ascent above the baseline while
// the grid heading's top-edge is flattened level with the other translation — without it the
// grid gap reads noticeably tighter.
const GRID_LEAD_EXTRA_LINES = 0.4


// A chunk of content that opens with a section heading (after an optional #ch / #ch_quiet
// marker — quiet_leading_chapter_marker rewrites a passage's opening #ch before this is tested)
const HEADING_FIRST = /^\s*(#ch(?:_quiet)?\(\d+\)\s*)?={1,6}\s/


// Generate heading show rules. line_height is the body line advance multiplier (Blueprint
// line_height) — heading margins scale with it, see HEADING_MARGIN_LINES.
function gen_heading_rules(passage:TypstPassage, font_size:string, line_height:number):string {
    // User-configurable subheading styling — bold and colour apply to all levels and italic to
    // the section headings' (not the chapter heading's, which marks the text's structure rather
    // than its content), while size is a multiplier relative to the body text (1 = same as text).
    // Reference ranges under headings (#mr/#sr) keep the text's colour, like a passage subtitle.
    // Level 2 (== Section: s, s1-4) is the reference size, level 1 (= Title: ms) renders slightly
    // larger and level 3 (=== Minor: sp, qa, superscriptions) slightly smaller.
    const weight = passage.headings_bold ? '"bold"' : '"regular"'
    const style = (italic:boolean) => italic ? '"italic"' : '"normal"'
    const size = (mult:number) => `${(passage.headings_size * mult).toFixed(2)}em`
    const fill = gen_headings_fill(passage)

    // A vertical gap around a heading: `lines` body-line advances, scaled by the user's
    // heading-size multiplier (relative to HEADING_MARGIN_REF_SIZE, so the default design is
    // unchanged) so a larger subheading gets proportionately more breathing room on both sides,
    // and by the document's spacing (see heading_spacing). Expressed as an em of the body text
    // size.
    const size_scale = passage.headings_size / HEADING_MARGIN_REF_SIZE
    const spacing = heading_spacing(passage.spacing)
    const gap = (lines:number, side:'above'|'below') =>
        `${(lines * line_height * size_scale * spacing[side]).toFixed(3)}em`

    // Reset the heading base size to the document text size (absolute, so Typst's built-in
    // per-level em scaling — 1.4em/1.2em/1em — can't compound with the em sizes below).
    // Wrap each heading body in a `block` so it isn't treated as a continuation
    // paragraph — otherwise the document's first-line-indent would indent it.
    //
    // Each rule drops its leading `v()` in four cases, so a heading doesn't get pushed below
    // where it should sit:
    //   - "ch-float-open": the heading immediately follows a 'float'-style chapter marker (see
    //     preamble.ts), so it should rise to sit level with the big margin numeral.
    //   - "ch-heading-open": the heading immediately follows a 'heading'-style chapter heading
    //     (see #ch_tight in preamble.ts), whose own gap below already separates the two.
    //   - "bilingual-cell-top": the heading is the first thing in its side-by-side grid cell
    //     (see gen_multi_bible_grids). With no content above it in the cell there's nothing to
    //     separate from, and the leading space would drop it a whole line below the other
    //     translation's first line (which opens straight into text).
    //   - "heading-tight": the heading has something directly above it that already provides the
    //     gap — it either opens the passage (see gen_passage_inner), where the space above is the
    //     passage title's bottom margin or the top of a page column (a gap would drop the heading
    //     a line below the second column's first line), or it follows a divider-style chapter
    //     marker, whose divider carries its own line's gap beneath it (see #ch_tight in
    //     preamble.ts). A heading at a later column top doesn't need this: `sticky` moves it to
    //     the next column and leaves the `v()` behind at the foot of the previous one.
    // All four flags are read then cleared here, so only the first heading of the
    // chapter/cell/passage is affected.
    //
    // A heading's top-edge is flattened to its baseline, like the body's lines (see gen_preamble;
    // `block(above: 0pt)` alone still leaves the font's cap height as a visible gap above the
    // glyphs), so wherever nothing sits above it the heading's baseline lands where a line of body
    // text would: on the top margin of a page or column it moved to, level with the other grid
    // cell's first line or the second column's, or one line slot below a chapter divider. The
    // leading `v()` adds the cap height back, so mid-text the gap above the capitals is unchanged.
    // The two chapter-open cases keep the natural top-edge — their target is the big margin
    // numeral or the chapter heading above, not a text baseline — and win over heading-tight when
    // a passage opens on such a chapter.
    //
    // Justification and hyphenation are always off here regardless of the document-wide settings
    // (see preamble.ts) — a heading that wraps must never be stretched to the measure or broken
    // across lines. Headings wrap often enough for this to matter: long section headings in a
    // 2-column layout, or in a half-width bilingual grid cell.
    //
    // `sticky: true` restores Typst's built-in keep-with-next: the default heading block is
    // sticky, but this full show-rule replacement would otherwise drop that, letting a heading
    // be stranded at the foot of a page/column with its passage text starting overleaf. It
    // binds to the following text block in the flow (the trailing `v()` gap doesn't break it).
    //
    // Major headings (level 1) are always centred; the rest stay at the start of the line unless
    // the design centres them (headings_align), along with a section's reference range. Centring
    // needs the full width, since a block of inline content otherwise shrinks to fit it.
    const lead = (before:number, mult:number, centre:boolean, italic:boolean) => `it => context {
    let open = state("ch-float-open", false).get() or state("ch-heading-open", false).get()
    state("ch-float-open", false).update(false)
    state("ch-heading-open", false).update(false)
    let cell_top = state("bilingual-cell-top", false).get()
    state("bilingual-cell-top", false).update(false)
    let tight = state("heading-tight", false).get()
    state("heading-tight", false).update(false)
    let body = text(weight: ${weight}, style: ${style(italic)}, size: ${size(mult)}${fill}, it.body)
    if not open and not cell_top and not tight {
        let cap = measure(text(top-edge: "cap-height", bottom-edge: "baseline", body)).height
        v(${gap(before, 'above')} + cap)
    }
    block(above: 0pt, sticky: true${centre ? ', width: 100%' : ''}, {
        set par(justify: false)
        set text(hyphenate: false)
        set text(top-edge: 0pt) if not open${centre ? '\n        set align(center)' : ''}
        body
    })`
    // The `v()` before (via lead()) and after each heading are its top and bottom margins —
    // enough space that a subheading reads as a clear break from the preceding text and as
    // attached to (not crammed against) the text it introduces. The body's lines have no height
    // of their own (see gen_preamble), so the gap after runs from the heading's baseline
    // straight to the first line's
    const m = HEADING_MARGIN_LINES
    const rule = (level:number, margins:{before:number, after:number}, mult:number,
            centre = false, italic = passage.headings_italic) =>
        `#show heading.where(level: ${level}): ${lead(margins.before, mult, centre, italic)}
    v(${gap(margins.after, 'below')})
}`

    // The reference range fetch.bible emits on the line after a heading — #mr (USFM \mr) under a
    // major heading, #sr (\sr) under a section heading — reads as that heading's subtitle: italic
    // at body size and aligned like it. It takes back the heading's gap below and sits one body
    // line under the heading instead, then repeats the heading's gap beneath itself, so the text
    // that follows sits as far from the pair as it would from the heading alone. Its lines have
    // no height of their own, like the body's, so each is exactly one line advance. Sticky like
    // the heading, so neither is stranded at the foot of a page/column apart from the text it
    // introduces
    const range = (name:string, level:1|2, centre:boolean) => `#let ${name}(c, ..rest) = {
    v(-${gap(m[level].after, 'below')} + ${line_height}em)
    block(above: 0pt, below: 0pt, width: 100%, sticky: true, {
        set par(justify: false)
        set text(hyphenate: false, top-edge: 0pt, bottom-edge: 0pt)${centre ? '\n        set align(center)' : ''}
        emph(c)
    })
    v(${gap(m[level].after, 'below')})
}`

    // Reset the base size for every heading, then style the 'heading' chapter style's own level
    // (see gen_preamble) at a level-1 title's size, with its own margins, aligned like the
    // section headings but never italic. That rule is emitted whatever show_headings says: the setting governs the
    // content's own section headings, while chapter headings are shown or hidden by the separate
    // chapter-number settings. Typst's own gap below a heading is zeroed so each rule's trailing
    // `v()` is the whole gap (left alone, it adds a fixed amount that ignores line_height)
    const centre = passage.headings_align === 'center'
    const rules = [`#show heading: set text(size: ${font_size})`,
        '#show heading: set block(below: 0pt)']
    rules.push(rule(CHAPTER_HEADING_LEVEL, CHAPTER_HEADING_MARGIN_LINES, 1.2, centre, false))

    // With section headings off, hide only the levels the fetched content itself uses, and the
    // reference ranges that belong to them. Each hidden heading still ends the paragraph before
    // it, as a shown one does: fetch.bible's markup often has nothing else there (no blank line
    // where a chapter opens, nor after a #lf line), so with nothing left in its place the next
    // chapter or section would run on in the same paragraph
    if (!passage.show_headings) {
        for (const level of SECTION_HEADING_LEVELS) {
            rules.push(`#show heading.where(level: ${level}): it => parbreak()`)
        }
        rules.push('#let mr(..rest) = none', '#let sr(..rest) = none')
        return rules.join('\n')
    }

    rules.push(rule(1, m[1], 1.2, true), rule(2, m[2], 1, centre), rule(3, m[3], 0.9, centre))
    rules.push(range('mr', 1, true), range('sr', 2, centre))
    return rules.join('\n')
}


// Generate the passage's footnote rules. Only rules that act where the note is *called* belong
// here — how the entries themselves look at the foot of the page is set document-wide in
// gen_preamble, because a footnote.entry rule this deep in the document is silently ignored
// (see the footnote area note there).
function gen_footnote_rules(passage:TypstPassage):string {
    if (!passage.show_footnotes) {
        // Shadow the footnote function so notes are never registered. A `#show footnote: none`
        // rule only hides the in-text call — the entry and separator still render at page bottom.
        // A binding like this works from a scoped block where a show rule wouldn't, since it's
        // resolved where the content calls it rather than where the page lays the entry out
        return '#let footnote(..args) = none'
    }

    // Enumerate footnotes alphabetically (a, b, c, …aa, ab…) so each in-text call shows a
    // visible superscript letter marking the word/phrase the note refers to, and the matching
    // entry at the foot of the page repeats it (Typst's default entry displays this numbering)
    return '#set footnote(numbering: "a")'
}


// Generate the aligned two-translation layout: one #grid per alignment row (verse/paragraph/
// chapter — the primary translation's boundaries drive both sides, see bilingual.ts). Each
// grid is its own layout container, which is what keeps footnote layout affordable: a single
// passage-length grid forces Typst to re-lay the whole passage per footnote (gigabytes of
// memory for a footnote-heavy book), while row-sized containers stay page-cheap. The second
// cell gets its own font scope (see Blueprint.font_text2) and shadows #footnote — notes
// render once, from the primary translation only.
function gen_multi_bible_grids(
    passage:TypstPassage, gutter:string,
    font_text2:string, font_headings2:string, font_size2:string, font_fallbacks2:string[],
    locale2:string, line_height:number, line_height2:number, chapter_style:ChapterStyle,
    chapter_first:boolean, chapter_ends:boolean,
):string {
    const fonts2 = [font_text2, ...font_fallbacks2].map(f => `"${escape_typst_str(f)}"`).join(', ')

    // The 2nd translation's own leading, anchored to its own font_size2 rather than inherited
    // from the document's #set par(leading: ...) in preamble.ts — that one bakes in an absolute
    // length from the *primary* font_size, so it wouldn't rescale on its own once this cell's
    // #set text(size: font_size2) below changes the active size. line_height2 (1 = match)
    // then only needs to express a deliberate deviation from line_height's own ratio
    const size2 = parse_unit(font_size2)
    const leading2 = `${(line_height * line_height2 * size2.num).toFixed(2)}${size2.unit}`

    // Every cell opens with this:
    //   - A zero-height block, so the cell's first paragraph counts as following a block —
    //     that's what makes the document's `#show par: set text(top-edge/bottom-edge: 0)`
    //     (uniform leading) and first-line-indent suppression apply to it. Without it a cell
    //     starting straight into a paragraph renders that paragraph with metric-based line
    //     height, so its leading visibly differs from sibling rows (most obvious with tall
    //     stacked-diacritic scripts). Same trick as gen_passage_inner.
    //   - The "bilingual-cell-top" flag, set only for a cell that actually opens with a
    //     heading, so that heading drops its leading space and sits level with the other
    //     translation's first line rather than a line lower (see gen_heading_rules). Every
    //     other cell clears the flag: a heading further down a cell ('chapter' alignment puts
    //     a whole chapter's headings in one cell) must keep its normal margins — flattened
    //     against the text above it, it would overlap the preceding line. Clearing also stops
    //     a flag no heading consumed (headings hidden) from leaking into a later cell.
    const cell_open = (opens_with_heading:boolean) => '#block(below: 0pt, height: 0pt)\n'
        + `#state("bilingual-cell-top", false).update(${opens_with_heading})`

    // set/let bindings scope to their own content block, so every second cell repeats this
    // prelude (shadowing #footnote in an outer scope wouldn't reach markup evaluated here)
    const prelude2 = (opens_with_heading:boolean) => `${cell_open(opens_with_heading)}
#let footnote(..args) = none
#set text(font: (${fonts2}), size: ${font_size2}${locale2})
#set par(leading: ${leading2}, spacing: ${leading2})
#show heading: set text(font: "${escape_typst_str(font_headings2)}")`

    // The primary translation's own direction where the document runs the other way, so its
    // column reads its own way while the columns keep the document's order (see
    // TypographyConfig.dir)
    const dir1 = passage.bibles[0]?.dir
    let primary_dir_rule = dir1 ? `#set text(dir: ${dir1})\n` : ''
    // Its margin numeral would hang off the start of its lines, which here is the column gutter
    // (over the other translation's text), so it keeps to the document's start side instead —
    // the page margin (see ch_float in preamble.ts). The facing layout passes 'none' and keeps
    // the numeral at the start of the lines, since each half's both sides are real margins
    if (dir1 && chapter_style === 'float') {
        const side = dir1 === 'rtl' ? 'left' : 'right'
        primary_dir_rule += `#let ch(n, ..rest) = ch_float(n, side: ${side}, into_text: true, ..rest)
#let ch_tight(n, ..rest) = ch_float(n, side: ${side}, ..rest)
`
    }

    const own = (bible:BiblePassageData|undefined) => !bible ? ''
        : passage.show_headings ? bible.content : major_range_as_mr(bible.content)
    // Chapter ends are marked across the rows, once they're cut: marked before, one in front of a
    // verse marker would end the row before that verse's (see mark_chapter_ends)
    const aligned = build_aligned_rows(own(passage.bibles[0]), own(passage.bibles[1]),
        passage.multi_align)
    const rows = chapter_ends ? mark_row_chapter_ends(aligned) : aligned
    const psalms = breaks_psalms(passage, chapter_style)

    // A row that opens with a heading gets the heading's top margin at the row level, since the
    // heading's own leading v() is suppressed at a cell top (see gen_heading_rules) — on the
    // whole grid, so both columns shift together and stay aligned. Matches the single-column
    // heading's top margin (see the HEADING_MARGIN_LINES / GRID_LEAD_EXTRA_LINES notes) and
    // scales with line_height and heading size the same way. Weak so it collapses away at a
    // page top.
    const size_scale = passage.headings_size / HEADING_MARGIN_REF_SIZE
        * heading_spacing(passage.spacing).above
    const row_lead_em =
        ((HEADING_MARGIN_LINES[2].before + GRID_LEAD_EXTRA_LINES) * line_height * size_scale)
            .toFixed(3)
    const row_lead = `#v(${row_lead_em}em, weak: true)\n`

    return rows.map(([a, b], i) => {
        // Unless chapter_first, the passage's own opening chapter is left to its reference/title
        // to announce, so quiet that first #ch marker on both translations of the opening row
        // (see quiet_leading_chapter_marker). Done here, not before build_aligned_rows, so the
        // chapter-splitting in bilingual.ts still sees every real #ch marker.
        if (i === 0 && !chapter_first) {
            a = quiet_leading_chapter_marker(a)
            b = quiet_leading_chapter_marker(b)
        }
        // A psalm opening partway down a cell gets its empty line there, in both translations so
        // they stay level; one opening the row gets it before the whole row instead (below), as
        // at the top of a cell it would be dropped
        const psalm_row = psalms && /^\s*#ch\(\d+\)/.test(a)
        if (psalms) {
            a = psalm_breaks(a, passage.show_headings)
            b = psalm_breaks(b, passage.show_headings)
        }

        // Tested on the original markup — quiet_chapter_markers below rewrites the #ch calls.
        // With section headings hidden nothing is drawn there, so the row takes neither the
        // heading's top margin nor the cell-top flag (which a chapter heading further down the
        // cell would otherwise consume, flattening it against the text above it)
        const a_heading = passage.show_headings && HEADING_FIRST.test(a)
        const b_heading = passage.show_headings && HEADING_FIRST.test(b)

        // The chapter marker sits in the pre-rendered markup of *both* translations, so left
        // alone it renders twice — once per column. For the divider styles, quiet both in-cell
        // markers and draw one divider across the full grid width instead; for the 'float'
        // (margin number) style, keep the primary translation's numeral and quiet the second's
        // (it would otherwise land in the column gutter); for the inline styles, each
        // translation opens its own first verse with the number. 'heading' and 'none' are left
        // as-is.
        let cell_a = a
        let cell_b = b
        let full_divider = ''
        if (is_divider_style(chapter_style)) {
            // The primary translation's boundaries drive the split, so its chunk carries the
            // #ch on every chapter-opening row; fall back to the second's just in case
            const match = /#ch\((\d+)\)/.exec(a) ?? /#ch\((\d+)\)/.exec(b)
            if (match) {
                cell_a = quiet_chapter_markers(a)
                cell_b = quiet_chapter_markers(b)
                const opening = i === 0 ? ', opening: true' : ''
                full_divider = `#ch_divider(${match[1]}${opening})\n`
            }
        } else if (chapter_style === 'float') {
            cell_b = quiet_chapter_markers(b)
        } else if (is_inline_style(chapter_style)) {
            cell_a = inline_chapter_numbers(a, !passage.show_headings)
            cell_b = inline_chapter_numbers(b, !passage.show_headings)
        }

        // A chapter marker left in a cell (no full-width divider drawn for this row) that is
        // followed by a heading further down the cell gets the same tightening as the
        // single-column path — quieted markers draw nothing, so the rewrite finds nothing there
        if (passage.show_headings) {
            cell_a = tighten_chapter_before_heading(cell_a)
            cell_b = tighten_chapter_before_heading(cell_b)
        }
        if (i === 0) {
            cell_a = mark_opening_chapter_marker(cell_a)
            cell_b = mark_opening_chapter_marker(cell_b)
        }
        cell_b = secondary_chapter_markers(cell_b)

        // The row-level heading margin is skipped when a full-width divider opens the row: the
        // divider's own bottom margin is already the gap, and stacking the two would leave the
        // divider adrift from the chapter it opens (the same imbalance #ch_tight fixes for the
        // single-column path, where the divider and heading likewise meet)
        const lead = i > 0 && !full_divider && (a_heading || b_heading) ? row_lead : ''
        const psalm_break = i > 0 && !lead && psalm_row ? '#ch_break()\n' : ''
        return `${full_divider}${lead}${psalm_break}#grid(
    columns: (1fr, 1fr),
    column-gutter: ${gutter},
    align: top,
[
${primary_dir_rule}${cell_open(a_heading)}
${cell_a}
],
[
${prelude2(b_heading)}
${cell_b}
],
)`
    }).join('\n\n')
}


// Swap a chapter marker that is immediately followed by a section heading for #ch_tight (see
// preamble.ts), which tells that heading to drop its own leading space — the marker it follows
// already provides the gap, and the two would otherwise stack into a lopsided break with the
// chapter number stranded against the previous chapter's last line. Matched on the markup rather
// than decided in Typst so the flag is only ever raised directly in front of a heading that
// consumes it, instead of every verse having to clear a leftover. Markers already quieted (in a
// bilingual cell, or a passage's own opening chapter) draw nothing and so are left alone
function tighten_chapter_before_heading(markup:string):string {
    // The line break is required: Typst only reads `=` as a heading at the start of a line
    return markup.replace(/#ch\((\d+)\)(\s*\n\s*)(={1,6}\s)/g, '#ch_tight($1)$2$3')
}


// Flag every chapter marker in a bilingual layout's second translation as such, so it draws what
// it would but marks its chapter as the second translation's (see ch_update and CHAPTER_MARKS in
// preamble.ts): the rows follow the primary's verses, while the other's chapter can open a row
// early and would otherwise set the page's chapter before any of it is there. Run once the
// cell's other rewrites are done, as they match the markers' plain forms
function secondary_chapter_markers(markup:string):string {
    return markup.replace(/#ch(_quiet|_tight)?\((\d+)/g, '#ch$1($2, secondary: true')
}


// Swap every chapter marker in a chunk of pre-rendered markup for the mark-only #ch_quiet
// (see preamble.ts) — it marks the chapter without drawing anything, used where the
// bilingual columns layout draws the marker itself rather than once per translation cell
function quiet_chapter_markers(markup:string):string {
    return markup.replace(CH_MARKER, '#ch_quiet($1)')
}


// Markup lines that open a block of their own (headings, poetry and list entries, centred and
// right-aligned lines), after which Typst doesn't indent the next paragraph's first line
const BLOCK_LINE = /^\s*(={1,6}\s|#(q|qm|li|lim|qc|qr)\()/
// A section heading or the reference range under one, as a whole line (spaces, not newlines,
// before it, so emptying it leaves the line breaks either side in place)
const HEADING_LINE = /^[ \t]*(={1,6}\s.*|#[ms]r\[.*)$/gm


// For the inline chapter styles: move each drawn chapter marker's number onto the start of the
// chapter's text, past any headings, as #ch_inline (see preamble.ts): onto a psalm's title where
// it has one of its own (one that verse 1 doesn't open), else onto the first verse, whose own
// number is then dropped when it's verse 1 since the chapter's takes its place (a chapter opening
// on a later verse keeps that verse's number after it). The marker becomes the mark-only
// #ch_quiet. Markers already quieted (a passage's own opening chapter, unless chapter_first) are
// left alone, so that verse keeps its ordinary number.
//
// The number is drawn flush at the margin wherever it opens a paragraph that Typst would indent,
// i.e. a prose paragraph straight after another one. Under a heading, at the top of a passage or
// grid cell, after a block such as a poetry line, or inside one, nothing is indented, so nothing is
// cancelled. With headings_hidden, a heading counts as the paragraph break it leaves (see
// gen_heading_rules)
export function inline_chapter_numbers(markup:string, headings_hidden = false):string {
    return markup.replace(/#ch\((\d+)\)([\s\S]*?)#vn\((\d+)\)/g,
            (_whole, chapter:string, between:string, verse:string, offset:number) => {
        const before = markup.slice(0, offset).trimEnd()
        // What precedes the chapter, past the empty line set before a psalm (see psalm_breaks),
        // which is only spacing
        const prior = before.replace(/#ch_break\(\)$/, '').trimEnd()
        const last_line = prior.slice(prior.lastIndexOf('\n') + 1)
        const title = own_title_end(between)
        // Where the number goes: the start of the title, else the verse
        const lead = title === null ? between : between.slice(0, title)
        // It opens a paragraph of its own when only whitespace, a blank line included (either
        // side of the marker), comes before it, or when it starts a list header/footer or a
        // psalm's title, each a paragraph whatever precedes it (see preamble.ts)
        const gap = markup.slice(before.length, offset)
            + (headings_hidden ? lead.replace(HEADING_LINE, '') : lead)
        const opens_par = /^#(l[fh]|d)\[$/.test(gap.trim())
            || !gap.trim() && /\n\s*\n/.test(gap)
        const indented = prior !== '' && opens_par && !BLOCK_LINE.test(last_line)
        const mark = `#ch_inline(${chapter}${indented ? ', flush: true' : ''})`
        if (title !== null) {
            // The semicolon ends the call (and isn't printed), or a title opening on a bracket,
            // "(A Psalm of David)", would be read as more arguments. A verse's text needs none, as
            // fetch.bible already writes it to follow a call
            return `#ch_quiet(${chapter})${lead}${mark};${between.slice(title)}#vn(${verse})`
        }
        const verse_mark = verse === '1' ? '' : `#vn(${verse})`
        return `#ch_quiet(${chapter})${between}${mark}${verse_mark}`
    })
}


// Where a psalm's title of its own opens, in the markup between a chapter marker and its first
// verse marker: just inside its `#d[`, or null where there's none. The range a major heading
// carries as a descriptive line (the BSB's "= BOOK I" then "#d[Psalms 1–41]") isn't a title, and
// nor is one that verse 1 opens (the BSB's `#d[#vn(1)A Psalm of David…]`), which the verse's own
// placement already covers
function own_title_end(between:string):number|null {
    for (const match of between.matchAll(/#d\[/g)) {
        const end = match.index + match[0].length
        const above = between.slice(0, match.index).trimEnd()
        const line_above = above.slice(above.lastIndexOf('\n') + 1)
        if (!/^=[^=]/.test(line_above) && between.slice(end).trim()) {
            return end
        }
    }
    return null
}


// Whether a passage's chapters get an empty line before them (see psalm_breaks): in Psalms, whose
// chapters are separate works, under the chapter styles that put no space of their own above a
// chapter (the divider and heading styles have theirs, and two-column passages draw the float
// style as a divider; see gen_passage_inner)
function breaks_psalms(passage:TypstPassage, chapter_style:ChapterStyle):boolean {
    return passage.book === 'psa' && (is_inline_style(chapter_style) || chapter_style === 'none'
        || chapter_style === 'float' && passage_columns(passage) === 1)
}


// An empty line (#ch_break, see preamble.ts) before each drawn chapter marker that a shown heading
// doesn't follow, whose own space above would already set it apart, nor the passage's own start,
// where nothing precedes it. Each psalm is a work of its own, so it shouldn't run on from the last
// as a chapter of a narrative can
function psalm_breaks(markup:string, headings_shown:boolean):string {
    return markup.replace(/#ch\(\d+\)/g, (marker, offset:number) => {
        const after = markup.slice(offset + marker.length)
        return !markup.slice(0, offset).trim() || headings_shown && /^\s*\n\s*={1,6}\s/.test(after)
            ? marker : `#ch_break()\n${marker}`
    })
}


// With section headings hidden, the range a major heading carries as a descriptive line (the
// BSB's "= BOOK I" then "#d[Psalms 1–41]") as the major heading's reference range (#mr), which is
// hidden along with it (see gen_heading_rules); as a #d it would print alone under nothing.
// Renamed rather than removed, so the markup's paragraph structure is left as it was
function major_range_as_mr(markup:string):string {
    return markup.replace(/^(=[^=\n][^\n]*\n)#d\[/gm, '$1#mr[')
}


// A passage that begins exactly on a chapter boundary (e.g. "1 Cor 6") opens with a #ch(n)
// marker that would draw the chapter number — as a divider, margin numeral or "Chapter N"
// heading depending on the document style — right where the passage's own reference/title
// already announces it. Swap just that opening marker for the mark-only #ch_quiet so the
// chapter is still marked while nothing is drawn; any later #ch(n) in a
// multi-chapter passage renders normally. A passage starting mid-chapter has no leading marker
// at all (the USX->Typst converter only emits one at a chapter's opening verse), so this is a
// no-op there.
function quiet_leading_chapter_marker(markup:string):string {
    return markup.replace(/^(\s*)#ch\((\d+)\)/, '$1#ch_quiet($2)')
}


// Flag a passage's drawn opening chapter marker as such, so the divider style drops the space it
// otherwise keeps above itself (see gen_ch_divider): nothing precedes it to divide from, and the
// gap would stack on the passage title's own bottom margin. Every style's #ch takes and ignores
// extra arguments, so only the divider needs to know. Run after tighten_chapter_before_heading,
// whose pattern doesn't expect arguments after the number; a quieted marker is left alone
function mark_opening_chapter_marker(markup:string):string {
    return markup.replace(/^(\s*)#ch(_tight)?\((\d+)\)/, '$1#ch$2($3, opening: true)')
}


// Calls whose content is a note on the text rather than the text itself
const NOTE_CALLS = new Set(['footnote', 'studynote'])


// Put a #ch_early(n) before the last verse marker of the chapter before each chapter marker
// #ch(n): a chapter mark (see CHAPTER_MARKS in preamble.ts) where that verse starts, after which
// the next verse to start is chapter n's. A page then heads itself with the chapter of the first
// verse starting on it, as printed Bibles do, even when that verse opens the page, where the
// chapter's own marker comes too late (a page's header is laid out before its body). Right
// before the verse number, a boundary the text already has (the number is set apart in bold),
// so a bare mark there changes nothing about how the text is shaped or broken into lines, unlike
// anything at the chapter's last word or between the number and its verse. A chapter with no
// verse marker of its own (outside a note) goes unmarked, leaving its own marker to mark it, as
// it always has. Takes a translation's markup as fetched, before the passage's own rewrites of
// the chapter markers, in consecutive chunks (a bilingual layout's rows), since that verse can
// be a chunk before its chapter's end
export function mark_chapter_ends(chunks:string[]):string[] {
    // Where each #ch_early goes, per chunk
    const marks = chunks.map(():[number, string][] => [])
    let last_verse:[number, number]|null = null
    chunks.forEach((chunk, c) => {
        const notes = note_ranges(chunk)
        // The first note not yet passed, as markers come in order
        let note = 0
        for (const match of chunk.matchAll(/#(vn|ch)\((\d+)\)/g)) {
            while (note < notes.length && notes[note]![1] < match.index) {
                note += 1
            }
            if (match[1] === 'ch') {
                if (last_verse) {
                    marks[last_verse[0]]!.push([last_verse[1], match[2]!])
                }
                last_verse = null
            } else if (!(note < notes.length && notes[note]![0] < match.index)) {
                last_verse = [c, match.index]
            }
        }
    })
    return chunks.map((chunk, c) => {
        const parts:string[] = []
        let done = 0
        for (const [at, chapter] of marks[c]!) {
            parts.push(chunk.slice(done, at), `#ch_early(${chapter})`)
            done = at
        }
        parts.push(chunk.slice(done))
        return parts.join('')
    })
}


// mark_chapter_ends for a bilingual layout's rows, down the primary translation's column only:
// the rows follow its verses, while the other's can fall a row early (see cut_at_verses), and
// whichever marker came first would set the page's chapter
function mark_row_chapter_ends(rows:[string, string][]):[string, string][] {
    const first = mark_chapter_ends(rows.map(row => row[0]))
    return rows.map((row, i) => [first[i]!, row[1]])
}


// The offsets of each note's brackets in markup (see NOTE_CALLS), in order, the outermost only
// where one holds another. Escaped brackets (`\[`) are text, and unbalanced ones go unmatched
function note_ranges(markup:string):[number, number][] {
    const ranges:[number, number][] = []
    const stack:number[] = []
    for (let i = 0; i < markup.length; i++) {
        const char = markup[i]
        if (char === '\\') {
            i += 1
        } else if (char === '[') {
            stack.push(i)
        } else if (char === ']') {
            const open = stack.pop()
            const name = open === undefined ? null
                : /#([a-z_]+)$/.exec(markup.slice(Math.max(0, open - 20), open))?.[1]
            if (open !== undefined && name && NOTE_CALLS.has(name)) {
                // A note closing around ones already found replaces them
                while (ranges.length && ranges[ranges.length - 1]![0] > open) {
                    ranges.pop()
                }
                ranges.push([open, i])
            }
        }
    }
    return ranges
}
