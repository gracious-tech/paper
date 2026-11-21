// Painted/torn image framing on the server, with sharp: the counterpart of the browser's canvas
// version (image_frame.ts in the app), which only frames the live preview's images now. Builds and
// server previews hand their images over unframed and BibleContent frames each as it's resolved
// (see the frame_image hook in paper-bible-typst), so a browser never has to download a book's
// full-size originals to frame them. The crop and the frame's orientation come from the same
// shared functions the browser uses, so both come out the same

import {readFile} from 'node:fs/promises'
import path from 'node:path'

import sharp from 'sharp'
import {crop_region, frame_orientation} from 'paper-bible-typst'

import {config} from './config.ts'

import type {FrameImageFn, FrameStyle} from 'paper-bible-typst'


// JPEG quality for the flattened result (sync: JPEG_QUALITY in the app's image_frame.ts): high
// enough that the painted edge's fine brushwork and the photo stay clean in print
const JPEG_QUALITY = 92

// The frame masks, read once each from the assets tree (frames/ is synced to the compile Lambda,
// see lambda_bootstrap.ts)
const frame_files = new Map<FrameStyle, Promise<Buffer>>()


function read_frame(style:FrameStyle):Promise<Buffer>{
    // A frame mask PNG's bytes: opaque at its border, transparent in the centre
    let promise = frame_files.get(style)
    if (!promise){
        promise = readFile(path.join(config.assets_dir, 'frames', `${style}.png`))
        frame_files.set(style, promise)
        // A failed read isn't remembered, so a later image tries again
        promise.catch(() => frame_files.delete(style))
    }
    return promise
}


// Frame one image (see FrameImageFn): the photo cropped to its space at its own resolution, the
// frame stretched over it in the variant's orientation, and wherever the frame covers the photo,
// white. The canvas version erases the photo under the frame then fills white beneath, which comes
// to the same thing: the frame's coverage, in white, laid over the photo
export const frame_image:FrameImageFn = async (bytes, style, variant, crop) => {
    // The photo upright as its EXIF says (as a browser decodes it), then cut to its space, in
    // sRGB (whatever it was, greyscale or CMYK included) with any transparency of its own
    // flattened onto white as the canvas version's fill does
    const upright = await sharp(bytes).rotate().raw().toBuffer({resolveWithObject: true})
    const region = crop_region(upright.info.width, upright.info.height, crop)
    const {width, height} = region
    const photo = await sharp(upright.data, {raw: upright.info})
        .extract({left: region.x, top: region.y, width, height})
        .flatten({background: '#ffffff'})
        .toColourspace('srgb')
        .raw().toBuffer({resolveWithObject: true})

    // The frame stretched to the photo, mirrored, then turned (each a pipeline of its own, as sharp
    // applies operations in a fixed order of its own rather than the order they're given). A
    // quarter turn swaps its sides, so it's stretched to the photo's turned the other way first
    const frame_png = await read_frame(style)
    const frame_meta = await sharp(frame_png).metadata()
    const {quarter_turns, mirror_h, mirror_v} = frame_orientation(variant,
        (frame_meta.height ?? 0) >= (frame_meta.width ?? 0), height >= width)
    const sideways = quarter_turns % 2 === 1
    const stretched = await sharp(frame_png)
        .ensureAlpha()
        .resize(sideways ? height : width, sideways ? width : height, {fit: 'fill'})
        .raw().toBuffer({resolveWithObject: true})
    const mirrored = await sharp(stretched.data, {raw: stretched.info})
        .flop(mirror_h).flip(mirror_v)
        .raw().toBuffer({resolveWithObject: true})
    const coverage = await sharp(mirrored.data, {raw: mirrored.info})
        .rotate(quarter_turns * 90)
        .extractChannel('alpha')
        .raw().toBuffer()

    // The frame's coverage as white, laid over the photo and saved as an opaque JPEG
    const edge = await sharp({create: {width, height, channels: 3, background: '#ffffff'}})
        .joinChannel(coverage, {raw: {width, height, channels: 1}})
        .raw().toBuffer()
    const framed = await sharp(photo.data, {raw: photo.info})
        .composite([{input: edge, raw: {width, height, channels: 4}}])
        .jpeg({quality: JPEG_QUALITY})
        .toBuffer()
    return new Uint8Array(framed.buffer, framed.byteOffset, framed.byteLength)
}
