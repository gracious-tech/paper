
import {escape_typst_str} from 'typst-utils'

import {gen_box_image, gen_fitted_image, parse_unit} from './helpers.js'
import {GRID_ROWS, GRID_TEXT_GAP, beside_text_size, content_size, grid_image_height, grid_image_size,
    grid_row_height, length_pt, typst_pt} from './image_layout.js'
import {bled_height, bled_margins, bled_width, plus_bleed_y} from './page_bleed.js'

import type {Size} from './image_layout.js'
import type {ImageStyle, PageConfig, TypstPictureStory, TypstPictureStorySlide} from './types.js'

// Picture-story body text is sized per slide to fill its box, reading large like a children's
// book whatever the trim, and is set at a step of FIT_LADDER: a fixed ratio scale up from
// FIT_LADDER_BASE (14, 17.5, 22, 27, 34pt, …), each slide on the highest step whose text fits. A
// big page simply reaches higher steps; a book only shows a handful of sizes, its boxes being
// alike, so it reads as deliberate rather than every page a different size; and as a step is
// never above the slide's own fit, it can't overflow. FIT_TARGET_* is the fraction of the box's
// height the fitted text may fill (the search only accepts sizes at or under it, so it doubles as
// the overflow guard): its first for text that's big at that fill (FIT_ROOMY or more), rising to
// its second for text that would be small (FIT_LADDER_BASE or less), so a fuller slide uses more
// of its box rather than leaving small text amid empty space. Grid cells get a higher target than
// the single layout's half-page: a quarter-row cell reads as cramped-yet-still-mostly-empty at
// 50%, where a half-page has enough room that 50% already looks intentionally spacious.
//
// A slide too full for the ladder, though filling up to FIT_HARD_RATIO of its box (the upper
// target), is set at its own fit, down to FIT_FLOOR (the size of its plain narration: its quoted
// speech, usually most of it, is enlarged on top, see emphasize_sentences). Too full even for
// that, it enlarges its emphasis less (down to FIT_EMPHASIS_MIN times the text, still
// bold/italic/coloured) before at last going smaller. FIT_MAX_HEIGHT_RATIO caps the size at a share of the box's height, so a
// single short word doesn't blow up to an absurd size, while a bigger page may still go bigger.
// FIT_MIN_SIZE_RATIO (of the normal body size) is the search's floor, so a crowded slide still
// finds a verified size rather than an assumed one. FIT_ITERATIONS is the binary-search step
// count — 8 halvings converge far finer than matters
const FIT_HARD_RATIO = 0.85
const FIT_TARGET_SINGLE:FitTarget = [0.5, FIT_HARD_RATIO]
const FIT_TARGET_GRID:FitTarget = [0.8, FIT_HARD_RATIO]
// A borderless grid's rows touch, with no gap to hold the next row's picture off the text, so its
// text fills less of its row: about 16pt clear above and below on a default page, as at its side
// (see GRID_TEXT_GAP)
const FIT_TARGET_GRID_BORDERLESS:FitTarget = [0.7, 0.75]
const FIT_ROOMY = 22
const FIT_MAX_HEIGHT_RATIO = 1 / 6
const FIT_MIN_SIZE_RATIO = 0.35
const FIT_ITERATIONS = 8
const FIT_LADDER_BASE = 14
const FIT_LADDER = 1.25
const FIT_FLOOR = 12
const FIT_EMPHASIS_MIN = 1.15
// Horizontal slack reserved on each side of the wrapped text (as a fraction of the fitted font
// size) so glyph overhang doesn't reach the outer clip: true box's edge — see gen_fit_body
const FIT_GUTTER_EM = 0.12
// A reference second translation (see StoryText2) is never set smaller than this, however small
// its own size, unless the slide's own text has had to go smaller still
const REFERENCE_MIN_PT = 7
// The space above a reference second translation, as a multiple of its size
const REFERENCE_GAP = 1.5


// The fraction of its box a slide's text may fill: for big text, and for small (see FIT_TARGET_*)
type FitTarget = [number, number]


// How a slide's second translation is set: its font and fallbacks, its own size (an absolute
// length: the document's font_size scaled by Blueprint.font_size2), its own language/direction
// args (see gen_locale_args), and whether it's a reference, at that size on every slide (see
// gen_fit_body) rather than scaled with each slide's fit
export interface StoryText2 {
    font:string
    fallbacks:string[]
    size:string
    locale:string
    reference:boolean
}


// The room a slide's text gets: its box's width and height as Typst lengths
interface TextRoom {
    width:string
    height:string
}


// Generate Typst markup for a picture story. Each slide pairs an optional image with an optional
// pre-rendered body (clean scripture prose or text). 'single' layout: one slide per page, the
// image in the top or bottom half; 'grid' layout: 4 slides per page, one per row, the image in
// the left or right cell. story_alternate switches the image side per slide (top/bottom or
// left/right) instead of always using the same side. line_height is the document's own
// Blueprint.line_height setting, applied here as a literal multiplier of the body's own
// (dynamically fit) font size rather than the normal (fixed) body font size — see gen_fit_body.
// font_size is the normal-text baseline a slide's body is scaled from, and text2 how a slide's
// second translation is set, when it has one
export function gen_picture_story(
    story:TypstPictureStory, page:PageConfig, image_style:ImageStyle,
    story_layout:'single'|'grid', story_alternate:boolean, line_height:number, font_size:string,
    text2:StoryText2,
):string {
    if (story_layout === 'grid') {
        return gen_grid_pages(
            story.slides, page, image_style, story_alternate, line_height, font_size, text2)
    }
    // Each slide is its own page; separate them with hard page breaks. Not alternating always
    // places the image on top; alternating flips it per slide (even = top, odd = bottom)
    return story.slides
        .map((slide, i) => gen_slide(
            slide, page, image_style, story_alternate && i % 2 !== 0 ? 'bottom' : 'top',
            line_height, font_size, text2))
        .join('\n\n#pagebreak()\n\n')
}


// Binary-search the largest text size (between font_size * FIT_MIN_SIZE_RATIO and
// FIT_MAX_HEIGHT_RATIO of the box's height) whose rendered height stays within the target of
// the given box, then take the highest FIT_LADDER step at or under it, or, too full for the ladder,
// make room down to FIT_FLOOR as the constants above describe — so a slide's text reads large
// while never overflowing its box, regardless of trim size, passage length, or whether a second
// translation is shown. The target is passed in since a grid cell and a single-layout half-page
// read differently at the same fill fraction (see FIT_TARGET_*). Emphasized sentences are
// measured at their enlarged size like the rest: the body is a function of that size, whose
// parameter shadows the preamble's pb-emphasis-size the markup refers to.
//
// flow is for a single-layout text-only page, whose box is the whole page: its text is never
// below the normal font_size (as before it was fitted), and when it doesn't fit at that size it
// flows onto further pages at it, so its page count is the same as unfitted text's.
//
// When body2 is given it's stacked below body and measured with it (sharing one search). It's
// scaled by the same ratio text2.size/font_size already express, so the two translations'
// relative sizing is preserved rather than fit independently; or, as a reference, set at its own
// size on every slide (never larger than body's) and a gap of its own size, body being fitted in
// the room it leaves. avail_w/avail_h must be absolute Typst length expressions (not percentages)
// since #measure needs a concrete width
function gen_fit_body(
    body:string, body2:string|null, line_height:number, font_size:string, text2:StoryText2,
    avail_w:string, avail_h:string, target:FitTarget, flow = false,
):string {
    const normal_size = parse_unit(font_size).num
    const search_floor = normal_size * FIT_MIN_SIZE_RATIO
    const own_size2 = parse_unit(text2.size).num
    const size2 = text2.reference
        ? `calc.min(${Math.max(own_size2, REFERENCE_MIN_PT)}pt, size)`
        : `size * ${own_size2 / normal_size}`
    // The space above the second translation, a reference's fixed with it so it's alike on every
    // slide (in the first's ems it would widen with each slide's fit)
    const gap2 = text2.reference ? `${REFERENCE_GAP} * ${size2}` : '1em'
    const fonts2 = [text2.font, ...text2.fallbacks].map(f => `"${escape_typst_str(f)}"`).join(', ')
    const body2_content = body2 ? `pb-emphasis-size => [\n${body2}\n]` : 'none'
    const leading = `${line_height}em`
    const output = flow ? `if not fits(${normal_size}pt, avail_h, emphasis) {
        align(center, render(${normal_size}pt, emphasis))
    } else {
        block(width: 100%, height: avail_h,
            align(center + horizon, render(calc.max(size, ${normal_size}pt), emphasis)))
    }` : 'align(center + horizon, render(size, emphasis))'
    return `context {
    let body_content(pb-emphasis-size) = [
${body}
    ]
    let body2_content = ${body2_content}
    let avail_w = ${avail_w}
    let avail_h = ${avail_h}
    // Wraps text narrower than the full available width, scaled to the candidate size — glyph
    // ink (comma tails, italic slant, kerning) can extend past its nominal advance width, and at
    // the large sizes this fit targets that overhang is big enough for the outer clip: true box
    // to visibly slice a character in half. This gutter keeps lines clear of that edge; it's
    // recalculated per candidate size since the overhang scales with it.
    // Unlike the preamble's zero-height lines (one grid for verse text), each line here is as tall
    // as the font's ascender and descender at its own biggest text, with leading reduced by the
    // same so a paragraph of one size keeps the line_height pitch. A paragraph's leading resolves
    // at its starting size, so with zeroed edges a quote enlarged mid-paragraph got only the
    // narration's pitch and its lines nearly touched. The edges also keep the first line's
    // ascenders and the last line's descenders inside the block, so measuring and centring see
    // what's drawn. Leading may go negative for a line_height under the font's own extent. The
    // edges are set on the text too, not only by the par rule (which must override the preamble's
    // zeroed par edges): text with no paragraph break isn't a paragraph to Typst, so the rule
    // alone missed it and its lines, zero-height under the reduced leading, overlapped
    let edge(top, bottom) = measure(text(size: 100pt, top-edge: top, bottom-edge: bottom)[x])
        .height / 100pt
    let leading = ${leading} - (edge("ascender", "baseline") + edge("baseline", "descender")) * 1em
    // The text at a size, its emphasis enlarged by emph (an em length, see pb-emphasis-size)
    let render(size, emph) = block(width: avail_w - size * ${FIT_GUTTER_EM}, {
        set text(size: size, top-edge: "ascender", bottom-edge: "descender")
        show par: set text(top-edge: "ascender", bottom-edge: "descender")
        set par(leading: leading, spacing: leading)
        body_content(emph)
        if body2_content != none {
            v(${gap2})
            set text(size: ${size2}, font: (${fonts2})${text2.locale})
            body2_content(emph)
        }
    })
    let fits(size, h, emph) = measure(render(size, emph)).height <= h
    // The largest value in [lo, hi] that ok() accepts (lo itself when none is)
    let largest(lo, hi, ok) = {
        for _ in range(${FIT_ITERATIONS}) {
            let mid = (lo + hi) / 2
            if ok(mid) { lo = mid } else { hi = mid }
        }
        lo
    }
    let full_emph = pb-emphasis-size
    let least_emph = calc.min(full_emph, ${FIT_EMPHASIS_MIN}em)
    let max_size = calc.max(${search_floor}pt, avail_h * ${Number(FIT_MAX_HEIGHT_RATIO.toFixed(4))})
    let fit_within(h) = largest(${search_floor}pt, max_size, s => fits(s, h, full_emph))
    let base = ${FIT_LADDER_BASE}pt
    // The fuller the slide (the smaller its text at the lower target), the more of its box it may
    // fill, up to the upper target (see FIT_TARGET_*)
    let roomy = ${FIT_ROOMY}pt
    let low_fit = fit_within(avail_h * ${target[0]})
    let fuller = calc.clamp((roomy - low_fit) / (roomy - base), 0, 1)
    let target_h = avail_h * (${target[0]} + ${Number((target[1] - target[0]).toFixed(4))} * fuller)
    let fit = if fuller > 0 and ${target[1] > target[0]} { fit_within(target_h) } else { low_fit }
    let floor = ${FIT_FLOOR}pt
    // On the ladder: its highest step at or under the fit (a hair's tolerance so a fit landing
    // exactly on a step isn't rounded down past it by floating point). Between the floor and the
    // ladder: the fit itself. Below the floor: the most emphasis that lets the floor fit, then
    // whatever size fits with the least
    let (size, emphasis) = if fit >= base {
        let step = calc.floor(calc.log(fit / base, base: ${FIT_LADDER}) + 1e-6)
        (calc.min(fit, base * calc.pow(${FIT_LADDER}, step)), full_emph)
    } else if fit >= floor {
        (fit, full_emph)
    } else if fits(floor, target_h, least_emph) {
        (floor, largest(least_emph, full_emph, e => fits(floor, target_h, e)))
    } else {
        (largest(fit, floor, s => fits(s, target_h, least_emph)), least_emph)
    }
    ${output}
}`
}


// Render a single slide's page. The layout is built from a full-page-height reserving block plus
// absolutely-placed image/body regions, rather than stacked in-flow boxes — placed content can't
// be pushed onto extra pages by paragraph leading or inter-block spacing, so each slide stays
// exactly one page.
function gen_slide(
    slide:TypstPictureStorySlide, page:PageConfig, image_style:ImageStyle,
    image_position:'top'|'bottom', line_height:number, font_size:string, text2:StoryText2,
):string {
    // The content area (within the margins), the region places are measured in
    const content_w = `(${page.width}) - (${page.margin_left}) - (${page.margin_right})`
    const content_h = `${page.height} - ${page.margin_top} - ${page.margin_bottom}`
    // An empty full-height block that makes the page fill exactly one page
    const reserve = `#block(width: 100%, height: ${content_h})`

    // No image: the body fills the page (vertically centred, fitted like the rest but flowing
    // onto further pages when too long, see gen_fit_body), or a blank page if there's no body
    if (!slide.image) {
        if (!slide.body) {
            return reserve
        }
        return `#${gen_fit_body(
            slide.body, slide.body2, line_height, font_size, text2, content_w, content_h,
            FIT_TARGET_SINGLE, true)}`
    }

    const filename = escape_typst_str(slide.image.filename)

    // Image only: fill the whole page
    if (!slide.body) {
        return `${reserve}\n${gen_full_image(filename, page, image_style, content_h)}`
    }

    // Image + body: the image takes the top or bottom of the page in the shape it's laid out at
    // (see beside_text_size), and the body the rest, sized to fill ~half that area (see
    // gen_fit_body) and clipped as a last-resort overflow guard. A borderless image starts at the
    // page's edge, so its height is from there and only the part past the margin takes from the
    // body's area
    const {room, img_h, text_dy, image_w} = single_room(page, image_style, slide.image.shape,
        image_position)
    const image_place = gen_half_image(filename, page, image_style, image_position, content_h,
        image_w)
    const fit = gen_fit_body(
        slide.body, slide.body2, line_height, font_size, text2, room.width, 'text_h',
        FIT_TARGET_SINGLE)
    return `${reserve}
#context {
    let img_h = ${img_h}
    let text_h = ${room.height}
    ${image_place}
    place(top + left, dy: ${text_dy},
        block(width: 100%, height: text_h, clip: true, ${fit}))
}`
}


// The room a single-layout slide's text gets beside its image (see beside_text_size): the content
// area less the image's height, or, for a borderless image measured from the page's edge, less
// only the part of it past the margin (the text, centred in its box and filling at most
// FIT_HARD_RATIO of it, keeps clear of the picture with no gap of its own). Also the image's
// height (as placed, its bleed included), how far down the text starts, and the image's width (pt)
function single_room(page:PageConfig, image_style:ImageStyle, shape:number,
        image_position:'top'|'bottom'):{room:TextRoom, img_h:string, text_dy:string,
        image_w:number} {
    const content_w = `(${page.width}) - (${page.margin_left}) - (${page.margin_right})`
    const content_h = `${page.height} - ${page.margin_top} - ${page.margin_bottom}`
    const size = beside_text_size(page, image_style, shape)
    let img_h = typst_pt(size.height)
    let covered = img_h
    if (image_style === 'borderless') {
        img_h = plus_bleed_y(img_h, page)
        covered = `calc.max(0pt, ${img_h} - ${bled_margins(page)[image_position]})`
    }
    const room = {width: content_w, height: `(${content_h}) - ${covered}`}
    const text_dy = image_position === 'top' ? covered : '0pt'
    return {room, img_h, text_dy, image_w: size.width}
}


// Absolutely-placed image at the top or bottom of a slide, `img_h` tall (a variable in scope,
// see gen_slide) and `width` (pt) wide, centred, as a code-mode expression needing context.
// Padded (plain/painted/torn) keeps the image within the margins; 'borderless' takes it out to the
// printed page's edges, bleed included, reaching its sides too when it's the trim's full width.
// How a padded image fills its space follows its style (see gen_fitted_image)
function gen_half_image(
    filename:string, page:PageConfig, image_style:ImageStyle,
    which:'top'|'bottom', content_h:string, width:number,
):string {
    if (image_style !== 'borderless') {
        const dy = which === 'top' ? '0pt' : `(${content_h}) - img_h`
        return `place(top + left, dy: ${dy},
        block(width: 100%, height: img_h, align(center,
            block(width: ${typst_pt(width)}, height: img_h, clip: true,
                ${gen_fitted_image(filename, image_style)}))))`
    }
    // Borderless: offset out past the margins and bleed to the page's edges
    const margins = bled_margins(page)
    const page_w = bled_width(page)
    const image_w = width >= length_pt(page.width) ? page_w : typst_pt(width)
    const sized = `block(width: ${page_w}, align(center,
            image("${filename}", width: ${image_w}, height: img_h, fit: "cover")))`
    return which === 'top'
        ? `place(top + left, dx: -pb-edge-left(), dy: -${margins.top},\n        ${sized})`
        : `place(bottom + left, dx: -pb-edge-left(), dy: ${margins.bottom},\n        ${sized})`
}


// Absolutely-placed full-page image for an image-only slide
function gen_full_image(
    filename:string, page:PageConfig, image_style:ImageStyle, content_h:string,
):string {
    if (image_style !== 'borderless') {
        return `#place(top + left,
    block(width: 100%, height: ${content_h}, clip: true,
        ${gen_box_image(filename, image_style, '100%', '100%')}))`
    }
    // Borderless: reaches every edge of the printed page, bleed included
    return `#context place(top + left, dx: -pb-edge-left(), dy: -${bled_margins(page).top},
    ${gen_box_image(filename, image_style, bled_width(page), bled_height(page))})`
}


// Grid layout: slides chunked GRID_ROWS at a time, each chunk its own page of stacked rows (2
// columns — one row per slide, image in one cell and body in the other). Uses the same
// full-height-reserving-block approach as gen_slide so each page of rows can't grow past one page
function gen_grid_pages(
    slides:TypstPictureStorySlide[], page:PageConfig, image_style:ImageStyle,
    story_alternate:boolean, line_height:number, font_size:string, text2:StoryText2,
):string {
    const content_h = `${page.height} - ${page.margin_top} - ${page.margin_bottom}`
    const reserve = `#block(width: 100%, height: ${content_h})`

    const pages:string[] = []
    for (let start = 0; start < slides.length; start += GRID_ROWS) {
        const rows = slides.slice(start, start + GRID_ROWS).map((slide, row) => {
            // Not alternating always puts the image on the left; alternating flips it per row,
            // globally across the whole story (not restarting each page)
            const image_left = !story_alternate || (start + row) % 2 === 0
            return gen_grid_row(
                slide, row, image_left, page, image_style, line_height, font_size, text2)
        })
        pages.push(`${reserve}\n${rows.join('\n')}`)
    }
    return pages.join('\n\n#pagebreak()\n\n')
}


// One row of the grid: a slide's image and body side by side, or spanning the full row width when
// the slide is missing one of them (mirrors gen_slide's image-only/body-only/blank handling)
function gen_grid_row(
    slide:TypstPictureStorySlide, row:number, image_left:boolean, page:PageConfig,
    image_style:ImageStyle, line_height:number, font_size:string, text2:StoryText2,
):string {
    const row_h = grid_row_height(page)
    const content_w = typst_pt(content_size(page).width)
    const cell_h = typst_pt(row_h)
    const dy = typst_pt(row_h * row)
    const target = image_style === 'borderless' ? FIT_TARGET_GRID_BORDERLESS : FIT_TARGET_GRID

    // No image: the body (if any) spans the full row width, centred and fit-sized to the row's
    // area; blank row otherwise
    if (!slide.image) {
        if (!slide.body) {
            return ''
        }
        const fit = gen_fit_body(
            slide.body, slide.body2, line_height, font_size, text2, content_w, cell_h, target)
        return gen_grid_text_place('0pt', dy, content_w, cell_h, '0pt', fit)
    }

    const filename = escape_typst_str(slide.image.filename)

    // Image only: fills the whole row's width, and its height less the gap between rows
    if (!slide.body) {
        const alone_h = grid_image_height(page, image_style)
        return gen_grid_cell_image(filename, image_style, '0pt',
            typst_pt(row_h * row + (row_h - alone_h) / 2), content_w, typst_pt(alone_h))
    }

    // Image + body: split the row into image/text cells, on whichever side image_left picks (see
    // grid_room), the image centred in the row's height when shrunk to its share of the row
    const {room, size, text_cell_w, text_inset} = grid_room(page, image_style, slide.image.shape,
        image_left)
    const image_w = typst_pt(size.width)
    const image_dx = image_left ? '0pt' : text_cell_w
    const text_dx = image_left ? image_w : '0pt'
    const image_dy = typst_pt(row_h * row + (row_h - size.height) / 2)
    const image_place = gen_grid_cell_image(
        filename, image_style, image_dx, image_dy, image_w, typst_pt(size.height))
    const fit = gen_fit_body(
        slide.body, slide.body2, line_height, font_size, text2, room.width, room.height, target)
    const text_place = gen_grid_text_place(text_dx, dy, text_cell_w, cell_h, text_inset, fit)
    return `${image_place}\n${text_place}`
}


// The room a grid slide's text gets beside its image: what the image's cell (see
// grid_image_size) leaves of the row, less an inset of GRID_TEXT_GAP on the edge touching the
// image, so the text isn't flush against it. Also the image's size, the text's cell width and
// that inset
function grid_room(page:PageConfig, image_style:ImageStyle, shape:number, image_left:boolean)
        :{room:TextRoom, size:Size, text_cell_w:string, text_inset:string} {
    const size = grid_image_size(page, image_style, shape)
    const text_cell_w = typst_pt(content_size(page).width - size.width)
    const gap = typst_pt(GRID_TEXT_GAP)
    const room = {width: `(${text_cell_w}) - ${gap}`, height: typst_pt(grid_row_height(page))}
    const text_inset = image_left ? `(left: ${gap})` : `(right: ${gap})`
    return {room, size, text_cell_w, text_inset}
}


// Place an already-sized/fit content expression into a text cell, clipped to its cell bounds.
// inset (a Typst inset value — a length, or a `(left: ..)`/`(right: ..)` dictionary) pads the
// edge touching the image, if any
function gen_grid_text_place(
    dx:string, dy:string, width:string, height:string, inset:string, content:string,
):string {
    return `#place(top + left, dx: ${dx}, dy: ${dy},
    block(width: ${width}, height: ${height}, clip: true, inset: ${inset}, ${content}))`
}


// Absolutely-placed image for one cell of the grid, always within the margins: a borderless one
// too, square-cornered with its rows touching, since bled off the page the cells that reach an
// edge would be cut unevenly against those that don't
function gen_grid_cell_image(
    filename:string, image_style:ImageStyle, dx:string, dy:string, width:string, height:string,
):string {
    return `#place(top + left, dx: ${dx}, dy: ${dy},
    block(width: ${width}, height: ${height}, clip: true,
        ${gen_box_image(filename, image_style, '100%', '100%')}))`
}
