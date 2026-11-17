
// The printed page around a trimmed one. A PageConfig describes the trim (see its bleed field),
// and everything here adds the bleed back where the page is actually emitted: its size, its
// margins (each grown by the bleed on its edge, so the text block stays where the trim puts it)
// and the reach of borderless images out to the page's physical edges.

import {parse_unit, to_pt} from './helpers.js'

import type {PageConfig} from './types.js'


// Bleed on the outside, top and bottom edges, and on the inside (spine) edge, as Typst lengths,
// or null for an edge that doesn't bleed
function bleed_edges(page:PageConfig):{outside:string|null, inside:string|null} {
    if (!bleed_pt(page)) {
        return {outside: null, inside: null}
    }
    return {outside: page.bleed, inside: page.bleed_inside ? page.bleed : null}
}


// A length with bleed added, as a Typst expression; the length as it is where there's no bleed,
// so a page that doesn't bleed comes out exactly as it always has
function plus(length:string, ...bleeds:(string|null)[]):string {
    const added = bleeds.filter(bleed => bleed !== null)
    return added.length ? `(${[length, ...added].join(' + ')})` : length
}


// A vertical length reaching on past the trim's top or bottom edge to the printed page's
export function plus_bleed_y(length:string, page:PageConfig):string {
    return plus(length, bleed_edges(page).outside)
}


// The printed page's width as a Typst expression: the trim plus the bleed on both sides
export function bled_width(page:PageConfig):string {
    const {outside, inside} = bleed_edges(page)
    return plus(page.width, outside, inside)
}


// The printed page's height as a Typst expression: the trim plus the bleed top and bottom
export function bled_height(page:PageConfig):string {
    const {outside} = bleed_edges(page)
    return plus(page.height, outside, outside)
}


// Each margin as emitted: the trim's own margin plus the bleed beyond that edge
export function bled_margins(page:PageConfig)
        :{top:string, bottom:string, inside:string, outside:string} {
    const {outside, inside} = bleed_edges(page)
    return {
        top: plus(page.margin_top, outside),
        bottom: plus(page.margin_bottom, outside),
        inside: plus(page.margin_left, inside),
        outside: plus(page.margin_right, outside),
    }
}


// Typst's own inside/outside margin dict for pages that alternate sides with their parity
export function alternating_margin_dict(page:PageConfig):string {
    const margins = bled_margins(page)
    return `(top: ${margins.top}, bottom: ${margins.bottom}, `
        + `inside: ${margins.inside}, outside: ${margins.outside})`
}


// A Typst expression for the distance from the content area's left edge out to the page's
// physical left edge (margin plus bleed), for borderless images. Pages that alternate sides
// decide it by their physical page number, as Typst's binding does when it swaps inside and
// outside: with binding left an odd page has its inside on the left, with binding right an even
// one does. Needs context
export function edge_left_expr(page:PageConfig, binding:'left'|'right'):string {
    const margins = bled_margins(page)
    return `if calc.odd(here().page()) == ${binding === 'left'} {${margins.inside}} `
        + `else {${margins.outside}}`
}


// The same distance for a page pinned to one side of a spread: a verso ('left') has its outside
// on the left, a recto its inside
export function fixed_edge_left(page:PageConfig, side:'left'|'right'):string {
    const margins = bled_margins(page)
    return side === 'left' ? margins.outside : margins.inside
}


// A Typst expression for whether a page's inside (binding) edge is on its left, decided by its
// physical page number as edge_left_expr does. Needs context
export function inside_left_expr(binding:'left'|'right'):string {
    return `calc.odd(here().page()) == ${binding === 'left'}`
}


// The same for a page pinned to one side of a spread: a recto ('right') has its inside on the left
export function fixed_inside_left(side:'left'|'right'):string {
    return side === 'right' ? 'true' : 'false'
}


// The bleed's lengths in points, and whether it's on the inside edge too, for cropping it off a
// page that has been rendered (previews) or marking where the trim is (print). Null when the page
// doesn't bleed
export function bleed_pt(page:PageConfig):{bleed:number, inside:boolean}|null {
    const {num, unit} = parse_unit(page.bleed)
    if (num <= 0) {
        return null
    }
    return {bleed: to_pt(num, unit), inside: page.bleed_inside}
}


// Where the trim sits on a rendered page, in points from its top-left. A recto has its inside
// edge on the left, so with an outside-only bleed only a verso's trim is moved in from the left
export function trim_box_pt(page:PageConfig, recto:boolean)
        :{left:number, top:number, width:number, height:number}|null {
    const bleed = bleed_pt(page)
    if (!bleed) {
        return null
    }
    const width = parse_unit(page.width)
    const height = parse_unit(page.height)
    const left = recto && !bleed.inside ? 0 : bleed.bleed
    return {left, top: bleed.bleed, width: to_pt(width.num, width.unit),
        height: to_pt(height.num, height.unit)}
}
