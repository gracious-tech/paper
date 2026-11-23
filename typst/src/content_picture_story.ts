
import {escape_typst_str} from 'typst-utils'

import {gen_box_image, gen_fitted_image, parse_unit, story_emphasis_size} from './helpers.js'
import {GRID_ROWS, beside_text_size, content_size, grid_image_height, grid_image_size,
    grid_row_height, length_pt, typst_pt} from './image_layout.js'
import {bled_height, bled_margins, bled_width, plus_bleed_y} from './page_bleed.js'

import type {Size} from './image_layout.js'
import type {ImageStyle, PageConfig, TypstPictureStory, TypstPictureStorySlide} from './types.js'

// Picture-story body text is sized dynamically (per slide) to read large, like a children's
// book, without knowing the trim size in advance or overflowing its box. FIT_TARGET_RATIO_* is
// the fraction of the available box height the fitted text should fill — since the search only
// ever accepts sizes at or under this, it doubles as the overflow guard (never more than this
// fraction of the box, so always comfortably inside it). Grid cells get a higher target than the
// single layout's half-page: a quarter-row cell reads as cramped-yet-still-mostly-empty at 50%,
// where a half-page has enough room that 50% already looks intentionally spacious. FIT_MAX_SIZE_
// RATIO caps how much larger than the normal body size the fitted text may grow, so a single
// short word in a large trim's half-page doesn't blow up to an absurd size. FIT_MIN_SIZE_RATIO is
// the search's floor — a grid cell is a quarter of a single-layout half-page, so a normal-length
// verse can need to shrink well below the normal body size to hit its target there, unlike the
// spacious single layout; searching down to this floor (rather than assuming the normal body size
// always already satisfies the target) is what keeps the search's result actually verified-safe
// instead of just asserted-safe. FIT_ITERATIONS is the binary-search step count — 8 halvings of a
// range this size converges to well under 0.1pt, far finer than visually matters
const FIT_TARGET_RATIO_SINGLE = 0.5
const FIT_TARGET_RATIO_GRID = 0.8
const FIT_MAX_SIZE_RATIO = 3
const FIT_MIN_SIZE_RATIO = 0.35
const FIT_ITERATIONS = 8
// The share of its box a slide's text may fill when the stories' minimum size pushes it past its
// own fit (FIT_TARGET_RATIO_*): nearly all of it, short of the clip: true edge
const FIT_HARD_RATIO = 0.95
// Horizontal slack reserved on each side of the wrapped text (as a fraction of the fitted font
// size) so glyph overhang doesn't reach the outer clip: true box's edge — see gen_fit_body
const FIT_GUTTER_EM = 0.12


// The Typst state key of the fitted text size every slide of a picture story shares
const STORY_FIT_KEY = 'pb-story-fit'
// How many of the book's other stories' slides each story measures with its own (see story_peers)
const PEER_COUNT = 3


// The room a slide's text gets: its box's width and height as Typst lengths, and its area in pt²
interface TextRoom {
    width:string
    height:string
    area:number
}


// The slides of the book's other picture stories each story measures invisibly with its own, so
// every story aims for one text size though each is compiled as its own document (see
// assemble.ts): the PEER_COUNT slides likeliest to need the smallest text, by how much text they
// hold for the room their box gives. A guess, since only Typst knows how lines will wrap, but a
// close one, and a miss only leaves the story holding the true smallest a little smaller than the
// rest. A single-layout text-only page never shrinks the shared size (see gen_fit_body), so isn't
// a candidate. font_ratio2 is the second translation's size relative to the first's
export function story_peers(
    stories:TypstPictureStory[], page:PageConfig, image_style:ImageStyle,
    story_layout:'single'|'grid', font_ratio2:number,
):TypstPictureStorySlide[][] {
    const candidates = stories.flatMap((story, story_i) => story.slides.flatMap(slide => {
        if (!slide.body || (story_layout === 'single' && !slide.image)) {
            return []
        }
        const room = slide_room(slide, page, image_style, story_layout)
        const emphasis = story_emphasis_size(story_layout)
        const text = text_load(slide.body, emphasis)
            + (slide.body2 ? text_load(slide.body2, emphasis) * font_ratio2 ** 2 : 0)
        return [{story_i, slide, load: text / room.area}]
    }))
    const heaviest = candidates.sort((a, b) => b.load - a.load).slice(0, PEER_COUNT)
    return stories.map((_story, story_i) =>
        heaviest.filter(peer => peer.story_i !== story_i).map(peer => peer.slide))
}


// An emphasized sentence in generated body markup (see emphasize_sentences), its text captured
const EMPHASIS_SPAN = /#text\(size: pb-emphasis-size[^[]*\)\[((?:\\.|[^\]\\])*)\]/g


// About how much room some generated body markup's text takes, in normal-size characters, for
// comparing slides' text loads: each emphasized sentence's characters count by the area they take
// at `emphasis` times the size (see story_emphasis_size)
function text_load(markup:string, emphasis:number):number {
    let emphasized = 0
    const plain = markup.replace(EMPHASIS_SPAN, (_span, inner:string) => {
        emphasized += visible_length(inner)
        return ' '
    })
    return visible_length(plain) + emphasized * emphasis ** 2
}


// About how many characters some generated body markup shows: its markup calls and escapes left out
function visible_length(markup:string):number {
    return markup.replace(/#[\w.]+\([^)]*\)/g, '').replace(/[\\[\];#*_]/g, '')
        .replace(/\s+/g, ' ').trim().length
}


// The room a slide's text gets in either layout, with its image on top or on the left (the side
// changes neither size)
function slide_room(slide:TypstPictureStorySlide, page:PageConfig, image_style:ImageStyle,
        story_layout:'single'|'grid'):TextRoom {
    const shape = slide.image?.shape ?? null
    if (story_layout === 'grid') {
        return grid_room(page, image_style, shape, true).room
    }
    return single_room(page, image_style, shape ?? 1, 'top').room
}


// Generate Typst markup for a picture story. Each slide pairs an optional image with an optional
// pre-rendered body (clean scripture prose or text). 'single' layout: one slide per page, the
// image in the top or bottom half; 'grid' layout: 4 slides per page, one per row, the image in
// the left or right cell. story_alternate switches the image side per slide (top/bottom or
// left/right) instead of always using the same side. line_height is the document's own
// Blueprint.line_height setting, applied here as a literal multiplier of the body's own
// (dynamically fit) font size rather than the normal (fixed) body font size — see gen_fit_body.
// font_size/font_text2/font_size2/font_fallbacks2 are the normal-text baselines a slide's body is
// scaled from/relative to — font_text2/font_size2 only matter when a slide has a second
// translation, as does locale2 (its own language/direction, see gen_locale_args). Every slide
// shares one Typst state key (STORY_FIT_KEY, see gen_fit_body), so they all end up rendered at the
// same font size, and so do the book's other stories' slides the story measures first without
// showing them (its `peers`, see story_peers), so every story in the book aims for one size.
// min_size (pt) is a floor on that shared size, short of overflowing a slide (see
// Blueprint.story_min_font_size)
export function gen_picture_story(
    story:TypstPictureStory, page:PageConfig, image_style:ImageStyle,
    story_layout:'single'|'grid', story_alternate:boolean, line_height:number, font_size:string,
    font_text2:string, font_size2:string, font_fallbacks2:string[], locale2:string,
    min_size:number,
):string {
    const peers = story.peers.map(peer => {
        const room = slide_room(peer, page, image_style, story_layout)
        return `#${gen_fit_body(peer.body ?? '', peer.body2, line_height, font_size, font_size2,
            font_text2, font_fallbacks2, locale2, room.width, room.height, min_size,
            story_layout === 'grid' ? FIT_TARGET_RATIO_GRID : FIT_TARGET_RATIO_SINGLE,
            'measure')}\n`
    }).join('')
    if (story_layout === 'grid') {
        return peers + gen_grid_pages(
            story.slides, page, image_style, story_alternate, line_height, font_size, font_text2,
            font_size2, font_fallbacks2, locale2, min_size)
    }
    // Each slide is its own page; separate them with hard page breaks. Not alternating always
    // places the image on top; alternating flips it per slide (even = top, odd = bottom)
    return peers + story.slides
        .map((slide, i) => gen_slide(
            slide, page, image_style, story_alternate && i % 2 !== 0 ? 'bottom' : 'top',
            line_height, font_size, font_text2, font_size2, font_fallbacks2, locale2, min_size))
        .join('\n\n#pagebreak()\n\n')
}


// Binary-search the largest text size (bounded to [font_size * FIT_MIN_SIZE_RATIO,
// font_size * FIT_MAX_SIZE_RATIO]) whose rendered height stays within target_ratio of the
// given box — so a slide's text reads large (children's-book style) while never exceeding
// target_ratio of its box, regardless of trim size, passage length, or whether a second
// translation is shown. target_ratio is passed in (rather than a shared constant) since a grid
// cell and a single-layout half-page read differently at the same fill fraction — see the
// FIT_TARGET_RATIO_* constants. The search starts from FIT_MIN_SIZE_RATIO (well below the normal
// body size, not the normal body size itself) so its result is always actually verified against
// the box rather than just assumed — a normal-length verse can need to shrink below the normal
// body size to hit the target in a tight box (a grid cell, say).
//
// That locally-fitting size is folded into STORY_FIT_KEY's shared state (the running minimum
// across every slide of the story and its peers — see gen_picture_story), so every slide aims for
// the size of the one with the most text. That shared size is raised to min_size when below it,
// but a slide never goes past what fits it: raised past its own fit, it's searched again for the
// largest size within FIT_HARD_RATIO of its box (from its own fit, which is known to fit, up to
// the raised size). So the slides with the most text can be smaller than the minimum, never
// clipped.
//
// mode 'flow' is for a single-layout text-only page, whose box is the whole page: its text is
// never below the normal font_size (as before it was fitted), and when it doesn't fit at that size
// it flows onto further pages at it, so its page count is the same as unfitted text's. Such a page
// adds at least font_size to the shared size, so one long text page can't shrink the stories.
// Mode 'measure' only folds its fit into the shared size, drawing nothing: #measure lays text out
// without placing it, and a state update takes no room (a peer slide, see gen_picture_story).
//
// When body2 is given it's scaled and stacked together with body (sharing one search), scaled by
// the same ratio the user's font_size2/font_size settings already express, so the two
// translations' relative sizing is preserved rather than fit independently. avail_w/avail_h must
// be absolute Typst length expressions (not percentages) since #measure needs a concrete width
function gen_fit_body(
    body:string, body2:string|null, line_height:number, font_size:string, font_size2:string,
    font_text2:string, font_fallbacks2:string[], locale2:string, avail_w:string,
    avail_h:string, min_size:number, target_ratio:number, mode:'draw'|'flow'|'measure' = 'draw',
):string {
    const flow = mode === 'flow'
    const normal_size = parse_unit(font_size).num
    const max_size = normal_size * FIT_MAX_SIZE_RATIO
    const search_floor = normal_size * FIT_MIN_SIZE_RATIO
    const ratio2 = body2 ? parse_unit(font_size2).num / normal_size : 1
    const fonts2 = [font_text2, ...font_fallbacks2].map(f => `"${escape_typst_str(f)}"`).join(', ')
    const body2_content = body2 ? `[\n${body2}\n]` : 'none'
    const leading = `${line_height}em`
    const contribution = flow ? `calc.max(own, ${normal_size}pt)` : 'own'
    const output = flow ? `if not fits(${normal_size}pt, avail_h) {
        align(center, render(${normal_size}pt))
    } else {
        block(width: 100%, height: avail_h,
            align(center + horizon, render(calc.max(size, ${normal_size}pt))))
    }` : 'align(center + horizon, render(size))'
    return `context {
    let body_content = [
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
    // The preamble zeroes every line's own height (top-edge/bottom-edge: 0pt), so a paragraph's
    // block runs only from its first baseline to its last: the first line's ascenders and the last
    // line's descenders hang outside it, unmeasured, and would be clipped when the text nearly
    // fills its box. Insetting the block by the font's ascender and descender puts that ink
    // inside it, so measuring and centring see what's actually drawn
    let edge(top, bottom) = measure(text(size: 100pt, top-edge: top, bottom-edge: bottom)[x])
        .height / 100pt
    let ascender = edge("ascender", "baseline")
    let descender = edge("baseline", "descender")
    let render(size) = block(width: avail_w - size * ${FIT_GUTTER_EM},
            inset: (top: size * ascender, bottom: size * descender), {
        set text(size: size)
        set par(leading: ${leading}, spacing: ${leading})
        body_content
        if body2_content != none {
            v(1em)
            set text(size: size * ${ratio2}, font: (${fonts2})${locale2})
            body2_content
        }
    })
    let fits(size, h) = measure(render(size)).height <= h
    // The largest size in [lo, hi] within height h (lo itself when none is)
    let largest(lo, hi, h) = {
        for _ in range(${FIT_ITERATIONS}) {
            let mid = (lo + hi) / 2
            if fits(mid, h) { lo = mid } else { hi = mid }
        }
        lo
    }
    let own = largest(${search_floor}pt, ${max_size}pt, avail_h * ${target_ratio})
    let story_size = state("${STORY_FIT_KEY}", ${max_size}pt)
    story_size.update(old => calc.min(old, ${contribution}))${mode === 'measure' ? '' : `
    let want = calc.max(story_size.final(), ${min_size}pt)
    let hard_h = avail_h * ${FIT_HARD_RATIO}
    let size = if want <= own or fits(want, hard_h) { want } else { largest(own, want, hard_h) }
    ${output}`}
}`
}


// Render a single slide's page. The layout is built from a full-page-height reserving block plus
// absolutely-placed image/body regions, rather than stacked in-flow boxes — placed content can't
// be pushed onto extra pages by paragraph leading or inter-block spacing, so each slide stays
// exactly one page.
function gen_slide(
    slide:TypstPictureStorySlide, page:PageConfig, image_style:ImageStyle,
    image_position:'top'|'bottom', line_height:number, font_size:string, font_text2:string,
    font_size2:string, font_fallbacks2:string[], locale2:string, min_size:number,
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
            slide.body, slide.body2, line_height, font_size, font_size2, font_text2,
            font_fallbacks2, locale2, content_w, content_h, min_size, FIT_TARGET_RATIO_SINGLE,
            'flow')}`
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
    const {room, img_h, covered, image_w} = single_room(page, image_style, slide.image.shape,
        image_position)
    const image_place = gen_half_image(filename, page, image_style, image_position, content_h,
        image_w)
    const fit = gen_fit_body(
        slide.body, slide.body2, line_height, font_size, font_size2, font_text2, font_fallbacks2,
        locale2, room.width, 'text_h', min_size, FIT_TARGET_RATIO_SINGLE)
    return `${reserve}
#context {
    let img_h = ${img_h}
    let text_h = ${room.height}
    ${image_place}
    place(top + left, dy: ${image_position === 'top' ? covered : '0pt'},
        block(width: 100%, height: text_h, clip: true, ${fit}))
}`
}


// The room a single-layout slide's text gets beside its image (see beside_text_size): the content
// area less the image's height, or, for a borderless image measured from the page's edge, less
// only the part of it past the margin. Also the image's height (as placed, its bleed included),
// that part it covers, and its width (pt)
function single_room(page:PageConfig, image_style:ImageStyle, shape:number,
        image_position:'top'|'bottom'):{room:TextRoom, img_h:string, covered:string,
        image_w:number} {
    const content = content_size(page)
    const content_w = `(${page.width}) - (${page.margin_left}) - (${page.margin_right})`
    const content_h = `${page.height} - ${page.margin_top} - ${page.margin_bottom}`
    const size = beside_text_size(page, image_style, shape)
    let img_h = typst_pt(size.height)
    let covered = img_h
    let covered_pt = size.height
    if (image_style === 'borderless') {
        const image_top = image_position === 'top'
        img_h = plus_bleed_y(img_h, page)
        covered = `calc.max(0pt, ${img_h} - ${bled_margins(page)[image_top ? 'top' : 'bottom']})`
        covered_pt = Math.max(0,
            size.height - length_pt(image_top ? page.margin_top : page.margin_bottom))
    }
    const room = {width: content_w, height: `(${content_h}) - ${covered}`,
        area: content.width * (content.height - covered_pt)}
    return {room, img_h, covered, image_w: size.width}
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
    story_alternate:boolean, line_height:number, font_size:string, font_text2:string,
    font_size2:string, font_fallbacks2:string[], locale2:string, min_size:number,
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
                slide, row, image_left, page, image_style, line_height, font_size, font_text2,
                font_size2, font_fallbacks2, locale2, min_size)
        })
        pages.push(`${reserve}\n${rows.join('\n')}`)
    }
    return pages.join('\n\n#pagebreak()\n\n')
}


// One row of the grid: a slide's image and body side by side, or spanning the full row width when
// the slide is missing one of them (mirrors gen_slide's image-only/body-only/blank handling)
function gen_grid_row(
    slide:TypstPictureStorySlide, row:number, image_left:boolean, page:PageConfig,
    image_style:ImageStyle, line_height:number, font_size:string, font_text2:string,
    font_size2:string, font_fallbacks2:string[], locale2:string, min_size:number,
):string {
    const row_h = grid_row_height(page)
    const content_w = typst_pt(content_size(page).width)
    const cell_h = typst_pt(row_h)
    const dy = typst_pt(row_h * row)

    // No image: the body (if any) spans the full row width, centred and fit-sized to the row's
    // area; blank row otherwise
    if (!slide.image) {
        if (!slide.body) {
            return ''
        }
        const fit = gen_fit_body(
            slide.body, slide.body2, line_height, font_size, font_size2, font_text2,
            font_fallbacks2, locale2, content_w, cell_h, min_size, FIT_TARGET_RATIO_GRID)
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
        slide.body, slide.body2, line_height, font_size, font_size2, font_text2, font_fallbacks2,
        locale2, room.width, room.height, min_size, FIT_TARGET_RATIO_GRID)
    const text_place = gen_grid_text_place(text_dx, dy, text_cell_w, cell_h, text_inset, fit)
    return `${image_place}\n${text_place}`
}


// The room a grid slide's text gets: the whole row without an image (shape null), else what the
// image's cell (see grid_image_size) leaves of it, less an inset by the page's margin on the edge
// touching the image, so the text isn't flush against it and reads with the same breathing room
// as the page's own margins. Also the image's size, the text's cell width and that inset
function grid_room(page:PageConfig, image_style:ImageStyle, shape:number|null,
        image_left:boolean):{room:TextRoom, size:Size, text_cell_w:string, text_inset:string} {
    const content = content_size(page)
    const row_h = grid_row_height(page)
    if (shape === null) {
        const width = typst_pt(content.width)
        return {room: {width, height: typst_pt(row_h), area: content.width * row_h},
            size: {width: 0, height: 0}, text_cell_w: width, text_inset: '0pt'}
    }
    const size = grid_image_size(page, image_style, shape)
    const text_cell_w = typst_pt(content.width - size.width)
    const inset_side = image_left ? page.margin_left : page.margin_right
    const room = {width: `(${text_cell_w}) - (${inset_side})`, height: typst_pt(row_h),
        area: (content.width - size.width - length_pt(inset_side)) * row_h}
    const text_inset = image_left ? `(left: ${inset_side})` : `(right: ${inset_side})`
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
