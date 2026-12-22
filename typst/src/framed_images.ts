// Painted/torn ("framed") images are processed before Typst sees them: the photo is cropped to the
// shape of the space it'll fill, its edge painted on, and the result flattened onto the white page
// as an opaque JPEG, because printers flag any transparency in a PDF (Lulu warns about even fully
// clear pixels). BibleContent does it as it resolves each image, through its `frame_image` hook:
// the browser plugs in a canvas version for its live preview (image_frame.ts in the app), the
// server a sharp one for builds and server previews (frame.ts in the server). This works out the
// shape each image is cut to from the same geometry the Typst generators lay images out with
// (image_layout.ts), and the parts of the processing both sides share (crop_region,
// frame_orientation)

import {content_size, grid_image_height} from './image_layout.js'
import {prose_to_text} from './prose.js'
import {resolve_page_config} from './trim.js'

import type {Blueprint, ContentPassageImage, ImageStyle, PageConfig, PictureStorySlide}
    from './types.js'


/** The shape a framed image is cropped to fill, as width / height */
export interface FramedCrop {
    ratio:number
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


// Whether a picture-story slide will have text beside its image (sync: gen_picture_story_item in
// bible_content.ts, though a translation lacking the book can still leave a passage slide empty)
export function slide_has_body(slide:PictureStorySlide):boolean {
    if (slide.mode === 'passage') {
        return !!slide.book
    }
    return prose_to_text(slide.doc) !== ''
}


// The crop for every framed image a blueprint's content shows, in content order (each passage's
// image, then each illustrated slide of a picture story), when the design crops images to `shape`
// (see BibleContent.book_image_shape): an image beside text takes that shape, and an image alone
// fills its page's content area or grid row (padded geometry, as framed styles lay out like padded
// ones). Every image is shown whole when the design doesn't crop (`shape` null)
export function framed_image_crops(blue:Blueprint, shape:number|null, page_count?:number)
        :(FramedCrop|null)[] {
    const page:PageConfig = resolve_page_config(blue, page_count)
    const content = content_size(page)
    const alone = blue.story_layout === 'grid'
        ? content.width / grid_image_height(page, blue.image_style)
        : content.width / content.height

    const crops:(FramedCrop|null)[] = []
    for (const item of blue.content) {
        if (item.type === 'passage' && item.image) {
            crops.push(shape === null ? null : {ratio: shape})
        } else if (item.type === 'picture_story') {
            for (const slide of item.slides) {
                if (slide.image) {
                    crops.push(shape === null ? null
                        : {ratio: slide_has_body(slide) ? shape : alone})
                }
            }
        }
    }
    return crops
}


/** The centred part of a width x height image that a crop keeps (see FramedCrop): cut to exactly
  * its shape. The whole image when there's no crop */
export function crop_region(width:number, height:number, crop:FramedCrop|null)
        :{x:number, y:number, width:number, height:number} {
    let keep_w = width
    let keep_h = height
    if (crop && width / height > crop.ratio) {
        keep_w = Math.round(height * crop.ratio)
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
  * numbers them (see content_images) */
export function framed_image_variants(blue:Blueprint):Map<object, number> {
    return new Map(content_images(blue).map((image, i) => [image, i]))
}


/** Every image a blueprint's content shows, in content order: each passage's image, then each
  * illustrated slide of a picture story */
export function content_images(blue:Blueprint):ContentPassageImage[] {
    return blue.content.flatMap(item => {
        if (item.type === 'passage') {
            return item.image ? [item.image] : []
        }
        return item.type === 'picture_story'
            ? item.slides.flatMap(slide => slide.image ? [slide.image] : [])
            : []
    })
}
