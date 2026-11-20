// Painted/torn ("framed") images are processed in the browser before any compile, since it takes a
// canvas: the photo is cropped to the shape of the space it'll fill, its edge painted on, and the
// result flattened onto the white page as an opaque JPEG, because printers flag any transparency
// in a PDF (Lulu warns about even fully clear pixels). This works out that shape from the same
// geometry the Typst generators lay images out with (content_passage.ts, content_picture_story.ts)
// and names the processed copy, which the server's previews find by the same name

import {parse_unit} from './helpers.js'
import {prose_to_text} from './prose.js'
import {resolve_page_config} from './trim.js'
import {design_cache_prefix} from './asset_paths.js'

import type {Blueprint, ImageStyle, PageConfig, PictureStorySlide} from './types.js'


/** The shape a framed image is cropped to, as width / height: exactly that (`exact`), or only cut
  * down to it when taller, keeping the image's own shape otherwise */
export interface FramedCrop {
    ratio:number
    exact:boolean
}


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


// A crop as a short path segment: e1.414 fills exactly, m0.750 caps the height, whole is uncut
function crop_key(crop:FramedCrop|null):string {
    return crop ? `${crop.exact ? 'e' : 'm'}${crop.ratio.toFixed(3)}` : 'whole'
}


/** Where the processed copy of a framed image lives, in the design's cache prefix (nothing on the
  * design doc names it, so it's swept by age): `index` is its place among the content's images,
  * which picks its frame's rotation/flip, and `hash` the source image's */
export function framed_image_path(design_id:string, style:ImageStyle, index:number, hash:string,
        crop:FramedCrop|null):string {
    return `${design_cache_prefix(design_id)}${style}_v${index}_${crop_key(crop)}_${hash}.jpg`
}
