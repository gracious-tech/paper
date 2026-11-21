// Framing a painted/torn image on the server (frame.ts): the photo cut to its space, the frame's
// border laid over it in white, and the result an opaque JPEG. The frame is a stand-in written to
// a temporary assets tree: portrait, opaque white in a band round its edge, clear in the middle

import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'

import sharp from 'sharp'
import {describe, it, expect, beforeAll, afterAll, vi} from 'vitest'


let assets_dir = ''


// The module fresh, reading frames from the temporary assets tree
async function load(){
    vi.resetModules()
    process.env['ASSETS_DIR'] = assets_dir
    return await import('../../server/src/frame.ts')
}


// A pixel's RGB from an encoded image
async function pixel(bytes:Uint8Array, x:number, y:number):Promise<number[]>{
    const {data, info} = await sharp(bytes).raw().toBuffer({resolveWithObject: true})
    const at = (y * info.width + x) * info.channels
    return [data[at]!, data[at + 1]!, data[at + 2]!]
}


beforeAll(async () => {
    assets_dir = await mkdtemp(path.join(tmpdir(), 'frame_assets_'))
    await mkdir(path.join(assets_dir, 'frames'))
    // 100x150, opaque for 10px round the edge and clear inside
    const width = 100
    const height = 150
    const rgba = Buffer.alloc(width * height * 4)
    for (let y = 0; y < height; y++){
        for (let x = 0; x < width; x++){
            const edge = x < 10 || y < 10 || x >= width - 10 || y >= height - 10
            rgba.set([255, 255, 255, edge ? 255 : 0], (y * width + x) * 4)
        }
    }
    await sharp(rgba, {raw: {width, height, channels: 4}}).png()
        .toFile(path.join(assets_dir, 'frames', 'torn.png'))
})

afterAll(async () => {
    delete process.env['ASSETS_DIR']
    await rm(assets_dir, {recursive: true, force: true})
})


describe('frame_image', () => {

    it('cuts the photo to its space, whitens the frame\'s border, and makes an opaque JPEG', async () => {
        const {frame_image} = await load()
        // A red 400x300 photo, cut to exactly twice as wide as tall
        const photo = await sharp({create: {width: 400, height: 300, channels: 3,
            background: '#ff0000'}}).png().toBuffer()
        const framed = await frame_image(new Uint8Array(photo), 'torn', 0,
            {ratio: 2, exact: true})

        const meta = await sharp(framed).metadata()
        expect([meta.format, meta.width, meta.height, meta.hasAlpha]).toEqual(['jpeg', 400, 200,
            false])
        // White under the border, the photo untouched in the middle (allowing for JPEG noise)
        const near = (actual:number[], expected:number[]) =>
            actual.every((value, i) => Math.abs(value - expected[i]!) < 24)
        expect(near(await pixel(framed, 2, 2), [255, 255, 255])).toBe(true)
        expect(near(await pixel(framed, 397, 100), [255, 255, 255])).toBe(true)
        expect(near(await pixel(framed, 200, 100), [255, 0, 0])).toBe(true)
    })

    it('flattens a photo\'s own transparency onto white', async () => {
        const {frame_image} = await load()
        const clear = await sharp({create: {width: 200, height: 200, channels: 4,
            background: {r: 0, g: 0, b: 255, alpha: 0}}}).png().toBuffer()
        const framed = await frame_image(new Uint8Array(clear), 'torn', 5, null)
        const [r, g, b] = await pixel(framed, 100, 100)
        expect(Math.min(r!, g!, b!)).toBeGreaterThan(230)
    })
})
