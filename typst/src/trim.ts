
// Resolve a Blueprint's trim (page) size from its printing service + named size, or its
// manually entered custom dimensions. Shared by the interior margin clamp (bible_content.ts)
// and the cover's narrow-book back-margin default (app/src/services/cover.ts). Also the extras
// the printing service adds around the interior's trim: the binding gutter and the bleed.

import {get_common_sizes, get_service} from 'printing-services'

import type {BindingTypeId, GetDimensionsResult, SizeId} from 'printing-services'
import type {Blueprint, MeasureUnit, PageConfig} from './types.js'


// Map a measurement unit to the suffix Typst uses for it — the one place the two spellings
// differ, so it lives here rather than leaking a second unit vocabulary into the blueprint
export function typst_unit(unit:MeasureUnit):'mm'|'in' {
    return unit === 'mm' ? 'mm' : 'in'
}


// Convert a length between mm/inches (trim size and margins can be recorded in different units)
export function convert_unit(value:number, from:MeasureUnit, to:MeasureUnit):number {
    if (from === to) {
        return value
    }
    return from === 'mm' ? value / 25.4 : value * 25.4
}


// A user-entered spacing length (margin, column gap) as a number Typst can lay out. The editor's
// number fields have no bounds: a cleared field hands back '' and arrow-stepping runs freely below
// zero (0.95 - 1 = -0.050000000000000044), and neither renders, so both mean "no space"
export function usable_length(value:number):number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}


// The least of a page's width or height its margins may leave for text: below that the text area
// collapses (or inverts) and the compiler struggles with thousands of pages or traps outright
const MIN_TEXT_FRACTION = 1 / 3


export function fit_margins(start:number, end:number, page:number):[number, number] {
    // A pair of opposite margins (top/bottom, or inner/outer) shrunk together, keeping their
    // proportions, just enough to leave MIN_TEXT_FRACTION of the page between them. Margins that
    // already leave that much are returned as they are. All three in the same unit
    const most = page * (1 - MIN_TEXT_FRACTION)
    const total = start + end
    if (total <= most) {
        return [start, end]
    }
    return [start * most / total, end * most / total]
}


// The size a cleared custom trim dimension stands in for (the default blueprint's)
const FALLBACK_TRIM_MM = {width: 152, height: 229}

// The smallest side a page is ever laid out at, whatever was entered: a field mid-edit passes
// through every value on the way to the one meant (typing 355 is 3 first), and a tiny page sends
// the compiler into thousands of pages or traps it outright. Below any size worth printing (the
// smallest a printing service offers is 108mm wide), but it still allows an A7 pocket booklet
const MIN_PAGE_MM = 70


function at_least_min_page(value:number, unit:MeasureUnit):number {
    // A page side raised to MIN_PAGE_MM, in the side's own unit
    return Math.max(value, convert_unit(MIN_PAGE_MM, 'mm', unit))
}


// The custom trim dimensions as a size that can be laid out. Like usable_length's fields, these
// have no bounds: a cleared one hands back '' (which Typst reads as a bare unit, and bookcover
// rejects), so that falls back to the default size, and a tiny one is raised to MIN_PAGE_MM. A
// booklet's sheet also has its longer side raised to twice that, so the pages it folds into are
// never smaller than MIN_PAGE_MM and the sheet they're printed on stays the size returned here
export function usable_custom_trim(blue:Blueprint)
        :{width:number, height:number, unit:MeasureUnit} {
    const unit = blue.custom_unit
    const side = (value:number, fallback_mm:number):number => {
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
            return convert_unit(fallback_mm, 'mm', unit)
        }
        return at_least_min_page(value, unit)
    }
    const width = side(blue.custom_trim_width, FALLBACK_TRIM_MM.width)
    const height = side(blue.custom_trim_height, FALLBACK_TRIM_MM.height)
    if (!blue.booklet) {
        return {width, height, unit}
    }
    const min_sheet = convert_unit(MIN_PAGE_MM * 2, 'mm', unit)
    return width > height
        ? {width: Math.max(width, min_sheet), height, unit}
        : {width, height: Math.max(height, min_sheet), unit}
}


// Work out the trim dimensions from the selected printing service + named size, or the
// manually entered custom dimensions
export function resolve_trim(blue:Blueprint):{width:number, height:number, unit:MeasureUnit} {

    // Custom dimensions (no named size selected)
    const custom = usable_custom_trim(blue)
    if (blue.size_id === '') {
        return custom
    }

    // Named size: from the common list for the service-less modes (home/custom), else service
    const use_common = blue.service_id === 'custom' || blue.service_id === 'home'
    const sizes = use_common
        ? get_common_sizes({numbers: 'number'})
        : get_service(blue.service_id as Parameters<typeof get_service>[0])
            .get_sizes({numbers: 'number', all: true})
    const size = sizes.find(s => s.id === blue.size_id)
    if (!size) {
        // Size id not offered by this service — fall back to the custom dimensions
        return custom
    }
    return {width: size.width, height: size.height, unit: size.unit}
}


// The size of an actual reading page — the trim size, halved for fold-at-home booklets. A
// booklet's chosen size is the sheet that gets folded in half, so each reading page is half of
// it: fold across the sheet's longer axis and rotate the result upright (an A4 sheet yields A5
// pages, US Letter yields half-Letter). Both the interior page config and the cover need this
// same finished-book size — the sheet only reappears when apply_booklet() (pdf_postprocess.ts)
// places two reading pages side by side
export function resolve_reading_trim(blue:Blueprint)
        :{width:number, height:number, unit:MeasureUnit} {
    // Halving never undercuts MIN_PAGE_MM: a custom sheet is held to twice it (usable_custom_trim)
    // and the smallest named one, Pocket Book, folds to 87 x 108mm
    const trim = resolve_trim(blue)
    if (!blue.booklet) {
        return trim
    }
    const longer = Math.max(trim.width, trim.height)
    const shorter = Math.min(trim.width, trim.height)
    return {width: longer / 2, height: shorter, unit: trim.unit}
}


// The blueprint's chosen printing service's dimensions for its size, binding and page count, in
// the blueprint's own margin unit. Null when there's no service to ask (the fold-at-home and
// bring-your-own modes, whose interiors print as they are) or the service can't produce figures
// for this combination
function service_dimensions(blue:Blueprint, page_count:number)
        :GetDimensionsResult<number>|null {

    // Only a real printing service (not the fold-at-home / bring-your-own modes) has any
    if (blue.booklet || blue.service_id === 'home' || blue.service_id === 'custom'
            || blue.service_id === '') {
        return null
    }

    // Ask the service for its interior dimensions at this size, binding and page count
    try {
        const service = get_service(blue.service_id as Parameters<typeof get_service>[0])
        if (!service) {
            return null
        }
        const size = blue.size_id !== ''
            ? blue.size_id as SizeId
            : {
                unit: blue.custom_unit,
                width: blue.custom_trim_width,
                height: blue.custom_trim_height,
            }
        return service.get_dimensions({
            size,
            pages: Math.max(1, Math.round(page_count)),
            binding_type: blue.binding_type as BindingTypeId,
            unit: blue.margin_unit,
            numbers: 'number',
        })
    } catch {
        // Size/binding combination this service doesn't support
        return null
    }
}


// Whether the chosen printing service takes the cover as the interior's outer pages (front,
// blank, content, blank, back: printing-services' interior_includes_cover) rather than as a file
// of its own. Such a document always bleeds (see resolve_interior_bleed) and is padded to whole
// folded sheets (see pad_multiple), whether or not it has a cover to bind in
export function cover_in_interior(blue:Blueprint):boolean {
    if (blue.booklet || blue.service_id === 'home' || blue.service_id === 'custom'
            || blue.service_id === '') {
        return false
    }
    const service = get_service(blue.service_id as Parameters<typeof get_service>[0])
    return !!service?.raw.interior_includes_cover
}


// Whether the chosen printing service wants the cover's front and back as two pages of their own
// rather than as one wraparound sheet (printing-services' cover_separate_pages)
export function cover_separate_pages(blue:Blueprint):boolean {
    if (blue.service_id === 'home' || blue.service_id === 'custom' || blue.service_id === '') {
        return false
    }
    const service = get_service(blue.service_id as Parameters<typeof get_service>[0])
    return !!service?.raw.cover_separate_pages
}


// The binding gutter (extra inner-margin space that's swallowed by the spine) for the
// blueprint's chosen printing service, size and binding, as calculated by printing-services —
// returned in the blueprint's own margin unit. Returns 0 when there's no service to ask
// (home/booklet/custom modes) or the service can't produce a figure for this combination.
// `page_count` matters because a thicker book needs a deeper gutter, so callers pass their
// best current estimate (see margin_gutter_auto).
export function resolve_binding_gutter(blue:Blueprint, page_count:number):number {
    const dims = service_dimensions(blue, page_count)
    return dims ? Math.max(0, dims.interior_gutter) : 0
}


// Whether any of the blueprint's content prints an image (a passage's, or a picture story slide's)
function has_content_image(blue:Blueprint):boolean {
    return blue.content.some(item => (item.type === 'passage' && !!item.image)
        || (item.type === 'picture_story' && item.slides.some(slide => !!slide.image)))
}


// The bleed around the interior's pages, in the blueprint's margin unit: the printing service's
// own interior bleed (the custom service's is the one bleed the user entered, shared with the
// cover), but only when there's something to bleed, i.e. borderless images. Without any, a
// trim-size interior is what every service expects, and KDP would otherwise need its bleed option
// chosen at upload for nothing. `inside` is whether the spine edge bleeds too (KDP bleeds only
// the outer three). A booklet is never bled, as its pages are imposed onto folded sheets. A
// service that binds the cover in always bleeds, as every page must match the bled cover's size
export function resolve_interior_bleed(blue:Blueprint, page_count:number)
        :{bleed:number, inside:boolean} {
    const none = {bleed: 0, inside: true}
    const needs_bleed = cover_in_interior(blue)
        || (blue.image_style === 'borderless' && has_content_image(blue))
    if (!needs_bleed) {
        return none
    }

    // The custom service's bleed is entered by hand, in its own unit
    if (blue.service_id === 'custom') {
        if (blue.booklet) {
            return none
        }
        const bleed = convert_unit(usable_length(blue.custom_bleed), blue.custom_unit,
            blue.margin_unit)
        return {bleed, inside: true}
    }

    // Any other service's comes from printing-services
    const dims = service_dimensions(blue, page_count)
    if (!dims || !dims.interior_has_bleed || dims.interior_bleed <= 0) {
        return none
    }
    return {bleed: dims.interior_bleed, inside: dims.interior_has_bleed !== 'outer-only'}
}


// Resolve the chosen trim size + margins to a concrete PageConfig of Typst unit strings.
// page_count is only consulted for the auto binding-gutter (margin_gutter_auto); a
// plausible mid-size book is assumed when the caller has no estimate to offer
export function resolve_page_config(blue:Blueprint, page_count=300):PageConfig {
    // The reading-page size (half the chosen sheet for fold-at-home booklets)
    const trim = resolve_reading_trim(blue)

    // Optionally deepen the inner margin by the printing service's calculated binding gutter
    // so text near the spine isn't lost into the fold (no-op for home/booklet/custom modes)
    const gutter = blue.margin_gutter_auto ? resolve_binding_gutter(blue, page_count) : 0

    // A blank or negative margin (see usable_length) is no margin rather than invalid Typst,
    // and each opposite pair must leave room for text between them (see fit_margins), in the
    // margins' own unit since trim and margin units can differ
    const [margin_top, margin_bottom] = fit_margins(usable_length(blue.margin_top),
        usable_length(blue.margin_bottom), convert_unit(trim.height, trim.unit, blue.margin_unit))
    const [margin_inner, margin_outer] = fit_margins(usable_length(blue.margin_inner) + gutter,
        usable_length(blue.margin_outer), convert_unit(trim.width, trim.unit, blue.margin_unit))

    // Typst spells inches 'in' where the blueprint spells them 'inch' (see typst_unit)
    const trim_unit = typst_unit(trim.unit)
    const margin_unit = typst_unit(blue.margin_unit)

    // The printing service's bleed, when borderless images need one (in the margin unit)
    const bleed = resolve_interior_bleed(blue, page_count)

    return {
        // Reading-page size (already halved above for booklets); the 2-up sheet is
        // reassembled in apply_booklet()
        width: `${trim.width}${trim_unit}`,
        height: `${trim.height}${trim_unit}`,
        margin_top: `${margin_top}${margin_unit}`,
        margin_bottom: `${margin_bottom}${margin_unit}`,
        // Inner/outer map to typst's inside/outside binding-aware margins
        margin_left: `${margin_inner}${margin_unit}`,
        margin_right: `${margin_outer}${margin_unit}`,
        bleed: `${bleed.bleed}${margin_unit}`,
        bleed_inside: bleed.inside,
        gutter: `${gutter}${margin_unit}`,
    }
}
