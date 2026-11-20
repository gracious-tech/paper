
// Decorative painted/torn image borders via canvas masking — ported from gracious-tech/bookcover's
// generator/src/frame.ts (same technique used for book cover photos). The frame PNG is opaque
// (white) at its border and transparent in the centre; drawing it with 'destination-out' erases
// the photo pixels beneath it, leaving an irregular edge, which is then filled with the page's
// white and saved as an opaque JPEG. Printers flag any transparency left in a PDF (Lulu warns
// about even fully clear pixels, and flattens a soft edge into a visibly different box)

import {ASSETS_PREFIX} from '@/services/typst'

import type {FramedCrop} from 'paper-bible-typst'
import type {ImageStyle} from '@/services/types'


// Frame PNGs published by the bookcover repo alongside its other generator assets
const FRAME_STYLES = ['painted', 'torn'] as const
type FrameStyle = typeof FRAME_STYLES[number]

// Cached frame Blob fetches — the same two ~small PNGs are reused for every masked image
const frame_cache = new Map<FrameStyle, Promise<Blob>>()

// Fetch (and cache) a frame mask PNG
function fetch_frame(style:FrameStyle):Promise<Blob> {
    let promise = frame_cache.get(style)
    if (!promise) {
        promise = fetch(`${ASSETS_PREFIX}frames/${style}.png`).then(response => {
            if (!response.ok) {
                throw new Error(`Failed to fetch frame asset "${style}": ${response.status}`)
            }
            return response.blob()
        })
        frame_cache.set(style, promise)
        // Don't cache failures — a later attempt should retry
        promise.catch(() => frame_cache.delete(style))
    }
    return promise
}


// Whether a Blueprint image_style needs canvas masking (the other styles are plain Typst layout)
export function is_masked_image_style(style:ImageStyle):style is FrameStyle {
    return (FRAME_STYLES as readonly string[]).includes(style)
}


// Create a 2D canvas — a DOM element on the main thread, OffscreenCanvas inside a worker
function make_canvas(width:number, height:number):HTMLCanvasElement|OffscreenCanvas {
    if (typeof document === 'undefined') {
        return new OffscreenCanvas(width, height)
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    return canvas
}


// JPEG quality for the flattened result: high enough that the painted edge's fine brushwork and
// the photo stay clean in print
const JPEG_QUALITY = 0.92


// Export a canvas' contents as a JPEG Blob (handles both canvas types)
function canvas_jpeg_blob(canvas:HTMLCanvasElement|OffscreenCanvas):Promise<Blob> {
    if ('convertToBlob' in canvas) {
        return canvas.convertToBlob({type: 'image/jpeg', quality: JPEG_QUALITY})
    }
    return new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(blob => {
            if (blob) {
                resolve(blob)
            } else {
                reject(new Error('canvas.toBlob returned null'))
            }
        }, 'image/jpeg', JPEG_QUALITY)
    })
}


// The centred part of a width x height image that a crop keeps (see FramedCrop): cut to exactly
// its shape, or only shortened to it when taller. The whole image when there's no crop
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


// Apply a painted/torn frame to a photo: crop it to the shape of the space it'll fill (`crop`, see
// framed_image_crops in paper-bible-typst) at its own resolution, paint the frame's edge on, and
// flatten it onto white. Typst then shows it whole in that space (a "contain" fit), so the painted
// edge is never cut away.
//
// The frame is rotated and/or flipped so repeated images in the same document don't all look
// identical — the full symmetry group of a rectangle (4 rotations × 2 reflection axes) has 8
// distinct elements, not 16, since rotating 180° always equals flipping both axes at once
// (rotate(R + 180°) ≡ rotate(R) then flip both — a flip is a determinant -1 transform, and two of
// them compose back to a determinant +1 rotation). To land on all 8 without that collision, the
// two rotation choices used here are 90° apart rather than 180° apart: whichever step keeps the
// frame's own portrait/landscape orientation aligned with the photo's (best proportions — see
// below), and the next step around. Combined with an independent horizontal + vertical flip, that
// gives 2 × 2 × 2 = 8 genuinely distinct variants (verified by hashing each one's alpha channel —
// they don't collide). `variant` (its low 3 bits) picks which one deterministically — the caller
// passes a stable per-image number (see content_images.ts's resolve_content_for_style) so the
// same photo always renders the same way on repeat compiles, while different photos in the same
// document usually differ.
//
// Trade-off: only the orientation-matched rotation keeps the frame's own aspect proportional to
// the photo's — the other (90° off) stretches the brushstroke/torn texture's border thickness
// unevenly when the photo's aspect ratio differs a lot from the frame PNG's own. Half of the 8
// variants use it. Acceptable here since the frame textures are already irregular/organic (some
// stretch isn't very noticeable) and more per-image variety was preferred over guaranteeing
// identical proportions on every variant
export async function apply_image_frame(image:Blob, style:ImageStyle, variant:number,
        crop:FramedCrop|null):Promise<Blob> {
    if (!is_masked_image_style(style)) {
        return image
    }

    const [img_bitmap, frame_blob] = await Promise.all([createImageBitmap(image), fetch_frame(style)])
    const region = crop_region(img_bitmap.width, img_bitmap.height, crop)
    const width = region.width
    const height = region.height

    const canvas = make_canvas(width, height)
    const ctx = (canvas as HTMLCanvasElement).getContext('2d')!

    // The kept part of the photo, pixel for pixel
    ctx.drawImage(img_bitmap, region.x, region.y, width, height, 0, 0, width, height)
    img_bitmap.close()

    // Pick the rotation/flip combo for this variant (see function comment)
    const frame_bitmap = await createImageBitmap(frame_blob)
    const frame_portrait = frame_bitmap.height >= frame_bitmap.width
    const canvas_portrait = height >= width
    const preferred_rot = frame_portrait === canvas_portrait ? 0 : 1
    const rot_steps = (preferred_rot + (variant & 1)) % 4
    const flip_h = Boolean((variant >> 1) & 1)
    const flip_v = Boolean((variant >> 2) & 1)
    const angle_rad = rot_steps * (Math.PI / 2)
    const scale_x = flip_h ? -1 : 1
    const scale_y = flip_v ? -1 : 1

    // When rotated 90°/270° the draw dimensions must be swapped so the frame fills the canvas in
    // screen space (the rotation exchanges width and height)
    const draw_w = rot_steps % 2 === 1 ? height : width
    const draw_h = rot_steps % 2 === 1 ? width : height

    // destination-out: opaque frame pixels erase the photo beneath them, leaving the border
    // transparent while the photo shows through untouched at the centre
    ctx.save()
    ctx.globalCompositeOperation = 'destination-out'
    ctx.translate(width / 2, height / 2)
    ctx.rotate(angle_rad)
    ctx.scale(scale_x, scale_y)
    ctx.drawImage(frame_bitmap, -draw_w / 2, -draw_h / 2, draw_w, draw_h)
    ctx.restore()
    frame_bitmap.close()

    // destination-over: white fills in beneath what's left, softly through the edge's partly
    // erased pixels, so the result is opaque
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)

    return canvas_jpeg_blob(canvas)
}
