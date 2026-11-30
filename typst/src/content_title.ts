
import {escape_typst_str} from 'typst-utils'
import {border_reach, border_typst_call} from 'bookcover-core'
import {BORDERS_TYPST} from 'bookcover-core/borders-typst'

import {escape_typst, escape_svg_for_typst, parse_unit, to_mm} from './helpers.js'
import {gen_detected_dir_arg} from './lang.js'

import type {BorderId} from 'bookcover-core'
import type {PageConfig, TypstTitlePage} from './types.js'


// The frames' Typst module (bookcover-core's borders), as the virtual file title pages import it
// from. BibleContent adds it to the request's assets whenever title pages have a frame
export const BORDERS_TYPST_FILE = 'borders.typ'
export const BORDERS_TYPST_BYTES = new TextEncoder().encode(BORDERS_TYPST)


// The nearest a title page's frame comes to the trim, so trimming that drifts can't reach it
const FRAME_MIN_MM = 6

// Space kept between a title page's text and its frame's reach, as a fraction of the frame's
// shorter side
const FRAME_TEXT_GAP = 0.05


// How far a title page's frame sits out from its margin box on each side, in mm (negative is in
// from it). The frame goes halfway between the trim and the margin, at least FRAME_MIN_MM from
// the trim. On the inside that's measured from the binding gutter, which the frame keeps clear of
export function frame_insets(page:PageConfig)
        :{top:string, bottom:string, inside:string, outside:string} {
    const mm = (length:string) => {
        const {num, unit} = parse_unit(length)
        return to_mm(num, unit)
    }
    const inside = mm(page.margin_left)
    const gutter = Math.min(mm(page.gutter ?? '0mm'), inside)
    // The frame's distance from the trim on a side with margin `margin`, `from` of it unusable
    const at = (margin:number, from = 0) => from + Math.max(FRAME_MIN_MM, (margin - from) / 2)
    const out = (margin:number, from = 0) => (margin - at(margin, from)).toFixed(2)
    return {
        top: out(mm(page.margin_top)),
        bottom: out(mm(page.margin_bottom)),
        inside: out(inside, gutter),
        outside: out(mm(page.margin_right)),
    }
}


// The widest a title page's text column can be and stay clear of its frame, in mm: inside the
// frame's measured reach (bookcover-core's border_reach) plus a gap, on both sides. The column is
// centred on the margin box, so it's the side whose frame comes in furthest that limits it, and
// which side is the inside isn't known until laid out, so both are taken as the nearer one
export function frame_text_width(page:PageConfig, frame:BorderId):number {
    const mm = (length:string) => {
        const {num, unit} = parse_unit(length)
        return to_mm(num, unit)
    }
    const out = frame_insets(page)
    const content_w = mm(page.width) - mm(page.margin_left) - mm(page.margin_right)
    const content_h = mm(page.height) - mm(page.margin_top) - mm(page.margin_bottom)
    const area_short = Math.min(content_w + Number(out.inside) + Number(out.outside),
        content_h + Number(out.top) + Number(out.bottom))
    const clear = border_reach(frame).x * area_short + area_short * FRAME_TEXT_GAP
    return Math.max(0, content_w + 2 * Math.min(Number(out.inside), Number(out.outside)) - 2 * clear)
}


// Generate Typst markup for a decorative title page. Styling (font/frame/colors/text + icon
// size) is document-wide (see TitlepageConfig on TypstRequest) so it's passed in explicitly
// rather than read off the item, which only carries its own text/icon content
export function gen_title(
    title:TypstTitlePage, page:PageConfig,
    font:string, frame:BorderId|null, color_text:string, color_frame:string,
    text_size = 1, icon_size = 1,
):string {
    const parts:string[] = []
    const font_escaped = escape_typst_str(font)

    const page_w = parse_unit(page.width)
    const page_h = parse_unit(page.height)

    // The frame, drawn halfway out into the page's margins (see frame_insets). It's placed out
    // from the margin box, by more on whichever side the page's inside edge is on (known only
    // once laid out, hence context). Imported inside its own block, so the module's names never
    // enter the document's scope
    if (frame) {
        const out = frame_insets(page)
        parts.push(`// Frame`)
        parts.push(`#context {`)
        parts.push(`    import "${BORDERS_TYPST_FILE}": border`)
        parts.push(`    let (out_left, out_right) = if pb-inside-left() `
            + `{ (${out.inside}mm, ${out.outside}mm) } else { (${out.outside}mm, ${out.inside}mm) }`)
        parts.push(`    place(top + left, dx: -out_left, dy: -${out.top}mm, block(`)
        parts.push(`        width: 100% + out_left + out_right, height: 100% + ${out.top}mm + ${
            out.bottom}mm,`)
        parts.push(`        ${border_typst_call(frame, color_frame)}))`)
        parts.push(`}`)
        parts.push('')
    }

    // Display type scaled to the trim, then by the user's text-size multiplier
    const page_h_mm = to_mm(page_h.num, page_h.unit)
    const title_pt = (page_h_mm / 210 * 30 * text_size).toFixed(1)
    const subtitle_pt = (page_h_mm / 210 * 15 * text_size).toFixed(1)
    const sub_gap = (Number(title_pt) * 1).toFixed(1)

    // Gap between the text group and the icon below it — a fixed fraction of the trim height so
    // it scales with the page rather than the font
    const icon_gap = `${(page_h.num * 0.06).toFixed(2)}${page_h.unit}`

    // Cap the text column at 2/3 of the trim width (and never wider than the live content area)
    // — a title page wants a more generous margin than the body text, so long titles wrap early
    // rather than running the full measure. A frame narrows it further (see frame_text_width)
    const page_w_mm = to_mm(page_w.num, page_w.unit)
    const margin_l = parse_unit(page.margin_left)
    const margin_r = parse_unit(page.margin_right)
    const content_w_mm = page_w_mm - to_mm(margin_l.num, margin_l.unit) - to_mm(margin_r.num, margin_r.unit)
    const max_w_mm = frame ? frame_text_width(page, frame) : Infinity
    const text_w = `${Math.min(content_w_mm, page_w_mm * 2 / 3, max_w_mm).toFixed(2)}mm`

    // Leading for the title/subtitle — fixed, deliberately independent of the user's body
    // line-height so a wrapped title always spaces the same regardless of design settings.
    // preamble.ts zeroes every paragraph's top-edge/bottom-edge document-wide, so `leading` is
    // the whole baseline-to-baseline advance here: 1.4em == 1.4x line height. `em` resolves per
    // line, so the title and (smaller) subtitle each get the same 1.4x spacing
    const title_leading = '1.4em'

    // A styled text run — title and subtitle differ only in size. Each reads in the direction of
    // its own text, so a Hebrew title over an English subtitle lays out right in both
    const text_run = (size:string, body:string):string[] => [
        `#text(`,
        `    font: "${font_escaped}",`,
        `    weight: 700,`,
        `    size: ${size}pt,`,
        `    fill: rgb("${color_text}")${gen_detected_dir_arg(body)},`,
        `)[${escape_typst(body)}]`,
    ]

    // The title + subtitle column: centred text in a fixed-width block with its own leading.
    // Justification and hyphenation are always off here regardless of the document settings —
    // a centred title must never be stretched to the measure or broken across lines. Each of
    // the two lines is emitted only when it has text, so a missing title/subtitle leaves no
    // empty run (and no stray gap) to knock the group off centre
    const text_group = ():string[] => {
        const inner:string[] = [
            `#set par(leading: ${title_leading}, justify: false)`,
            `#set text(hyphenate: false)`,
            `#align(center)[`,
        ]
        if (title.title) {
            inner.push(...text_run(title_pt, title.title))
        }
        if (title.subtitle) {
            if (title.title) {
                inner.push(`#v(${sub_gap}pt)`)
            }
            inner.push(...text_run(subtitle_pt, title.subtitle))
        }
        inner.push(`]`)
        return [`#block(width: ${text_w})[`, ...inner, `]`]
    }

    // Title, subtitle and icon are one group, vertically centred on the page as a unit (the
    // full-height block gives horizon alignment the whole page to centre within). Every piece
    // is optional — an absent one contributes nothing, so whatever remains stays centred
    const group:string[] = []
    if (title.title || title.subtitle) {
        group.push(...text_group())
    }
    if (title.icon) {
        // Recolored SVG embedded as an image, scaled to a fraction of the page width by the
        // user's size multiplier
        const icon_w = `${(page_w.num / 4 * icon_size).toFixed(2)}${page_w.unit}`
        const icon_bytes = `bytes("${escape_svg_for_typst(title.icon)}")`
        if (group.length) {
            group.push(`#v(${icon_gap})`)
        }
        group.push(`#image.decode(${icon_bytes}, width: ${icon_w})`)
    }

    // Optical-centring nudge. preamble.ts collapses every paragraph's top edge to the baseline,
    // so the group's bounding box starts at the title's first baseline even though the caps rise
    // ~0.7em above it; the icon below sits in a true box. Horizon-centring that box leaves the
    // *visible* composition sitting high, so push the group down by about half the missing cap
    // overhang. Measured from whichever text line leads the group (none → no nudge).
    const lead_pt = title.title ? Number(title_pt) : (title.subtitle ? Number(subtitle_pt) : 0)
    const nudge = `${(lead_pt * 0.35).toFixed(1)}pt`

    parts.push(`#block(width: 100%, height: 100%, place(center + horizon, dy: ${nudge})[`)
    parts.push(...group)
    parts.push(`])`)

    return parts.join('\n')
}
