// The live preview's framing hook (image_frame.ts's frame_preview_image): each fetched image is
// framed once per style, variant and crop however often the preview recompiles. The canvas is a
// stand-in (Node has none) whose output counts how many times it was drawn

import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest'

vi.mock('@/services/typst', () => ({ASSETS_PREFIX: '/'}))

const {frame_preview_image} = await import('@/services/image_frame')


// How many images the stand-in canvas has framed, which each framed copy carries as its byte
let drawn = 0


beforeEach(() => {
    drawn = 0
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob([new Uint8Array([1])]))))
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({width: 300, height: 200,
        close: () => undefined})))
    vi.stubGlobal('OffscreenCanvas', class {
        getContext(){
            return new Proxy({}, {get: () => () => undefined, set: () => true})
        }
        async convertToBlob(){
            drawn += 1
            return new Blob([new Uint8Array([drawn])])
        }
    })
})

afterEach(() => {
    vi.unstubAllGlobals()
})


describe('frame_preview_image', () => {

    it('frames an image once however often it is resolved', async () => {
        const bytes = new Uint8Array([9])
        const first = await frame_preview_image(bytes, 'painted', 0, null)
        const again = await frame_preview_image(bytes, 'painted', 0, null)
        expect([...first, ...again]).toEqual([1, 1])
    })

    it('frames again for another style, variant, crop or image', async () => {
        const bytes = new Uint8Array([9])
        await frame_preview_image(bytes, 'painted', 0, null)
        await frame_preview_image(bytes, 'torn', 0, null)
        await frame_preview_image(bytes, 'painted', 1, null)
        await frame_preview_image(bytes, 'painted', 0, {ratio: 1.5, exact: true})
        await frame_preview_image(new Uint8Array([9]), 'painted', 0, null)
        expect(drawn).toBe(5)
    })

    it('forgets a failure, so the next resolve tries again', async () => {
        vi.stubGlobal('createImageBitmap', vi.fn(async () => {
            throw new Error('decode')
        }))
        const bytes = new Uint8Array([9])
        await expect(frame_preview_image(bytes, 'painted', 0, null)).rejects.toThrow('decode')
        vi.stubGlobal('createImageBitmap', vi.fn(async () => ({width: 300, height: 200,
            close: () => undefined})))
        expect([...await frame_preview_image(bytes, 'painted', 0, null)]).toEqual([1])
    })
})
