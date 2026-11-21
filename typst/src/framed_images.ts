// Painted/torn ("framed") images are processed before Typst sees them: the photo is cropped to the
// shape of the space it'll fill, its edge painted on, and the result flattened onto the white page
// as an opaque JPEG, because printers flag any transparency in a PDF (Lulu warns about even fully
// clear pixels). BibleContent does it as it resolves each image, through its `frame_image` hook:
// the browser plugs in a canvas version for its live preview (image_frame.ts in the app), the
// server a sharp one for builds and server previews (frame.ts in the server). This works out the shape each image is cut to from the same geometry
// the Typst generators lay images out with (content_passage.ts, content_picture_story.ts), and the
// parts of the processing both sides share (crop_region, frame_orientation)

import {parse_unit} from './helpers.js'
import {prose_to_text} from './prose.js'
import {resolve_page_config} from './trim.js'

import type {Blueprint, ImageStyle, PageConfig, PictureStorySlide} from './types.js'


/** The shape a framed image is cropped to, as width / height: exactly that (`exact`), or only cut
  * down to it when taller, keeping the image's own shape otherwise */
export interface FramedCrop {
    ratio:number
    exact:boolean
}


/** The image styles that are framed by processing (the others are plain Typst layout) */
export const FRAME_STYLES = ['painted', 'torn'] as const
export type FrameStyle = typeof FRAME_STYLES[number]


/** Whether an image style is framed by processing (see FRAME_STYLES) */
export function is_frame_style(style:ImageStyle):style is FrameStyle {
    return (FRAME_STYLES as readonly string[]).includes(style)
}


/** Frame one image: its encoded bytes (any format Typst takes) cropped to `crop`, painted with
  * the style's edge in the orientation `variant` picks, and returned as an opaque JPEG */
export type FrameImageFn = (bytes:Uint8Array, style:FrameStyle, variant:number,
    crop:FramedCrop|null) => Promise<Uint8Array>


// Rows per page in a picture story's grid layout (sync: GRID_ROWS in content_picture_story.ts)
const GRID_ROWS = 4

// Points per unit of each length a PageConfig can use
const PT_PER_UNIT:Record<string, number> = {pt: 1, mm: 72 / 25.4, cm: 72 / 2.54, in: 72}


// A PageConfig length in points
function to_pt(length:string):number {
    const {num, unit} = parse_unit(length)
    const scale = PT_PER_UNIT[unit]
    if (scale === undefined) {
        throw new Error(`Not a page length: "${length}"`)
    }
    return num * scale
}


// Whether a picture-story slide will have text beside its image (sync: gen_picture_story_item in
// bible_content.ts, though a translation lacking the book can still leave a passage slide empty)
function slide_has_body(slide:PictureStorySlide):boolean {
    if (slide.mode === 'passage') {
        return !!slide.book
    }
    return prose_to_text(slide.doc) !== ''
}


// The crop for every framed image a blueprint's content shows, in content order (each passage's
// image, then each illustrated slide of a picture story): null where the image is shown whole.
// Padded geometry, as framed styles lay out like padded ones. The page's shape fills each space
// exactly; the image's own shape is only cut down where taller than half the page, and is shown
// whole where it has a page or grid cell to itself
export function framed_image_crops(blue:Blueprint, page_count?:number):(FramedCrop|null)[] {
    const page:PageConfig = resolve_page_config(blue, page_count)
    const width = to_pt(page.width) - to_pt(page.margin_left) - to_pt(page.margin_right)
    const content_h = to_pt(page.height) - to_pt(page.margin_top) - to_pt(page.margin_bottom)
    const fill_page = blue.image_ratio === 'page'

    // A space the image's own shape may only be cut down to, or exactly filled with the page's
    const capped = (w:number, h:number):FramedCrop => ({ratio: w / h, exact: fill_page})
    // A space only the page's shape fills; the image's own shape is shown whole within it
    const whole_or_fill = (w:number, h:number):FramedCrop|null =>
        fill_page ? {ratio: w / h, exact: true} : null

    const crops:(FramedCrop|null)[] = []
    for (const item of blue.content) {
        if (item.type === 'passage' && item.image) {
            // Down to the trim's half-way line, from below the top margin
            crops.push(capped(width, to_pt(page.height) / 2 - to_pt(page.margin_top)))
        } else if (item.type === 'picture_story') {
            for (const slide of item.slides) {
                if (!slide.image) {
                    continue
                }
                const body = slide_has_body(slide)
                if (blue.story_layout === 'grid') {
                    const cell_h = content_h / GRID_ROWS
                    crops.push(whole_or_fill(body ? width / 2 : width, cell_h))
                } else if (body) {
                    crops.push(capped(width, content_h / 2))
                } else {
                    crops.push(whole_or_fill(width, content_h))
                }
            }
        }
    }
    return crops
}


/** The centred part of a width x height image that a crop keeps (see FramedCrop): cut to exactly
  * its shape, or only shortened to it when taller. The whole image when there's no crop */
export function crop_region(width:number, height:number, crop:FramedCrop|null)
        :{x:number, y:number, width:number, height:number} {
    let keep_w = width
    let keep_h = height
    if (crop && width / height > crop.ratio) {
        // Wider than the space: trimmed at the sides when it must fill it exactly
        if (crop.exact) {
            keep_w = Math.round(height * crop.ratio)
        }
    } else if (crop) {
        keep_h = Math.round(width / crop.ratio)
    }
    keep_w = Math.max(1, keep_w)
    keep_h = Math.max(1, keep_h)
    return {x: Math.round((width - keep_w) / 2), y: Math.round((height - keep_h) / 2),
        width: keep_w, height: keep_h}
}


/** How a frame is turned to edge an image: quarter turns clockwise, and whether it's mirrored
  * left-right and top-bottom first. The frame is stretched to fill the image either way.
  *
  * Repeated images in a document shouldn't all look identical, so `variant` (its low 3 bits, a
  * stable per-image number: its place among the content's framed images) picks one of the 8
  * distinct orientations of a rectangle. That group has 8 elements, not 16, since a half turn
  * equals flipping both axes, so the two rotations used are a quarter turn apart rather than half
  * a turn: whichever keeps the frame's own portrait/landscape orientation aligned with the
  * image's (the frame's texture keeps its proportions), and the next one round. With the two
  * independent flips that gives 2 x 2 x 2 genuinely distinct variants. The quarter-turned half
  * stretch the texture's border thickness unevenly when the image's shape differs a lot from
  * the frame's, acceptable since the textures are irregular anyway and the variety was preferred */
export function frame_orientation(variant:number, frame_portrait:boolean,
        image_portrait:boolean):{quarter_turns:number, mirror_h:boolean, mirror_v:boolean} {
    const preferred = frame_portrait === image_portrait ? 0 : 1
    return {
        quarter_turns: (preferred + (variant & 1)) % 4,
        mirror_h: Boolean((variant >> 1) & 1),
        mirror_v: Boolean((variant >> 2) & 1),
    }
}


/** Each framed image's variant number, by the image object itself, in the order framed_image_crops
  * numbers them (each passage's image, then each illustrated slide of a picture story) */
export function framed_image_variants(blue:Blueprint):Map<object, number> {
    const variants = new Map<object, number>()
    for (const item of blue.content) {
        if (item.type === 'passage' && item.image) {
            variants.set(item.image, variants.size)
        } else if (item.type === 'picture_story') {
            for (const slide of item.slides) {
                if (slide.image) {
                    variants.set(slide.image, variants.size)
                }
            }
        }
    }
    return variants
}
