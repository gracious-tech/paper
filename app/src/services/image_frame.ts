
// Decorative painted/torn image borders via canvas masking, for the live preview — ported from
// gracious-tech/bookcover's generator/src/frame.ts (same technique used for book cover photos).
// BibleContent frames each image as it resolves it, through its frame_image hook: here on a canvas
// (frame_preview_image, see content.ts), and on the server with sharp for builds and server
// previews (frame.ts in the server), from the same crop and orientation (crop_region and
// frame_orientation in paper-bible-typst).
// The frame PNG is opaque (white) at its border and transparent in the centre; drawing it with
// 'destination-out' erases the photo pixels beneath it, leaving an irregular edge, which is then
// filled with the page's white and saved as an opaque JPEG. Printers flag any transparency left in
// a PDF (Lulu warns about even fully clear pixels, and flattens a soft edge into a visibly
// different box)

import {crop_region, frame_orientation, is_frame_style} from 'paper-bible-typst'

import {ASSETS_PREFIX} from '@/services/typst'

import type {FramedCrop, FrameImageFn, FrameStyle} from 'paper-bible-typst'
import type {ImageStyle} from '@/services/types'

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


// Apply a painted/torn frame to a photo: crop it to the shape of the space it'll fill (`crop`, see
// framed_image_crops in paper-bible-typst) at its own resolution, paint the frame's edge on in the
// orientation `variant` picks (see frame_orientation), and flatten it onto white. Typst then shows
// it whole in that space (a "contain" fit), so the painted edge is never cut away
async function apply_image_frame(image:Blob, style:ImageStyle, variant:number,
        crop:FramedCrop|null):Promise<Blob> {
    if (!is_frame_style(style)) {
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

    // The frame's orientation for this variant
    const frame_bitmap = await createImageBitmap(frame_blob)
    const {quarter_turns: rot_steps, mirror_h, mirror_v} = frame_orientation(variant,
        frame_bitmap.height >= frame_bitmap.width, height >= width)
    const angle_rad = rot_steps * (Math.PI / 2)
    const scale_x = mirror_h ? -1 : 1
    const scale_y = mirror_v ? -1 : 1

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


// Framed copies, per fetched image (the passage-image cache hands back the same bytes for as long
// as it keeps them, so these go when it lets them go) and then per style, variant and crop, so a
// preview recompiled on every edit only frames each image once
const framed_cache = new WeakMap<Uint8Array, Map<string, Promise<Uint8Array>>>()


// Frame an image as BibleContent resolves it (its frame_image hook), for the live preview
export const frame_preview_image:FrameImageFn = (bytes, style, variant, crop) => {
    let framed = framed_cache.get(bytes)
    if (!framed) {
        framed = new Map()
        framed_cache.set(bytes, framed)
    }
    const key = `${style}:${variant}:${crop ? `${crop.exact}:${crop.ratio}` : 'whole'}`
    let promise = framed.get(key)
    if (!promise) {
        promise = apply_image_frame(new Blob([bytes as Uint8Array<ArrayBuffer>]), style, variant,
            crop).then(async blob => new Uint8Array(await blob.arrayBuffer()))
        framed.set(key, promise)
        // Don't cache failures — a later resolve should retry
        promise.catch(() => framed.delete(key))
    }
    return promise
}
