
// Where an image beside text goes, shared by the generators (content_passage.ts,
// content_picture_story.ts) and the framed images' crops (framed_images.ts), so a painted/torn
// image is always cut to exactly the space it's laid out in.
//
// Every image beside text keeps its shape (TypstPassageImage.shape: the book's own when the design
// crops images, else the image's, see BibleContent.book_image_shape) and is as large as fits: the
// full width of the page, or the full height of a grid row, up to IMAGE_MAX_SHARE of the page's
// height or the row's width. Past that it shrinks rather than being cropped, leaving white space
// beside it, so the text always keeps the rest of the page.

import {parse_unit, to_pt} from './helpers.js'

import type {ImageStyle, PageConfig} from './types.js'


// The most of a page's height (single layout, passages) or a grid row's width an image beside text
// may take
export const IMAGE_MAX_SHARE = 0.6

// Number of rows (= slides) per page in the picture-story grid layout (2 columns × 4 rows)
export const GRID_ROWS = 4


// A width and height in points
export interface Size {
    width:number
    height:number
}


// A PageConfig length in points
export function length_pt(length:string):number {
    const {num, unit} = parse_unit(length)
    if (unit === 'em') {
        throw new Error(`Not a page length: "${length}"`)
    }
    return to_pt(num, unit)
}


// A length in points as a Typst length, to 2 places (far finer than print can show)
export function typst_pt(points:number):string {
    return `${Number(points.toFixed(2))}pt`
}


// The largest size of the given shape (width / height) that fits within width x height
export function fit_shape(width:number, height:number, shape:number):Size {
    return width / shape > height
        ? {width: height * shape, height}
        : {width, height: width / shape}
}


// A page's content area, within its margins
export function content_size(page:PageConfig):Size {
    return {
        width: length_pt(page.width) - length_pt(page.margin_left) - length_pt(page.margin_right),
        height: length_pt(page.height) - length_pt(page.margin_top) - length_pt(page.margin_bottom),
    }
}


// The visible size of an image beside text on a single-layout slide or a passage's first page. A
// padded one fits within the content area's width and a share of its height; a borderless one
// within the trim's width and a share of its height, measured from the trim's edge (a borderless
// image's bleed, and its overlap with the margin, come on top, see the generators)
export function beside_text_size(page:PageConfig, image_style:ImageStyle, shape:number):Size {
    if (image_style === 'borderless') {
        return fit_shape(length_pt(page.width), length_pt(page.height) * IMAGE_MAX_SHARE, shape)
    }
    const content = content_size(page)
    return fit_shape(content.width, content.height * IMAGE_MAX_SHARE, shape)
}


// The gap (pt) between the images of neighbouring grid rows, for every style but borderless, whose
// rows touch
const GRID_ROW_GAP = 8

// The gap (pt) between a grid row's image and the text beside it: a little wider than between
// rows so the text reads clear of the picture, but far narrower than the page's margin, which
// squeezed the text's already narrow column
export const GRID_TEXT_GAP = GRID_ROW_GAP * 2


// The height of one row of the picture-story grid
export function grid_row_height(page:PageConfig):number {
    return content_size(page).height / GRID_ROWS
}


// The most height an image may take in a grid row: the row's, less half the gap between rows
// above and below it (see GRID_ROW_GAP)
export function grid_image_height(page:PageConfig, image_style:ImageStyle):number {
    return grid_row_height(page) - (image_style === 'borderless' ? 0 : GRID_ROW_GAP)
}


// The size of an image beside text in a grid row: the row's height (less its gap), up to a share
// of the row's width
export function grid_image_size(page:PageConfig, image_style:ImageStyle, shape:number):Size {
    return fit_shape(content_size(page).width * IMAGE_MAX_SHARE,
        grid_image_height(page, image_style), shape)
}
