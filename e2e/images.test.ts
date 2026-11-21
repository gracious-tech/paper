// Passage images with a painted or torn border. The border is framed onto a copy of the image as
// the content is resolved for each compile: on a canvas for the browser's live preview
// (image_frame.ts), with sharp on the server for builds (server/src/frame.ts). Nothing framed is
// ever stored, so the image the user supplied is all the design and its versions name, and each
// style is always framed from it rather than stacked on an already-framed copy

import {createHash} from 'node:crypto'

import {PDFDocument, PDFName, PDFRawStream} from 'pdf-lib'

import {test, expect, boot, click_button, design_data, build_version} from './fixtures'
import {admin_bucket, admin_db, seed_own_design} from './helpers/admin'
import {storage_url} from './stack'

import type {Page} from '@playwright/test'


// A photo-sized solid red PNG, made by the page's own canvas (the same encoder the app uses)
async function red_png(page:Page):Promise<Buffer>{
    const bytes = await page.evaluate(async () => {
        const canvas = new OffscreenCanvas(400, 300)
        const context = canvas.getContext('2d')!
        context.fillStyle = '#ff0000'
        context.fillRect(0, 0, 400, 300)
        const blob = await canvas.convertToBlob({type: 'image/png'})
        return [...new Uint8Array(await blob.arrayBuffer())]
    })
    return Buffer.from(bytes)
}


// Every image the preview's interior pages embed (not the cover's), as data URLs
async function preview_images(page:Page):Promise<string[]>{
    return await page.evaluate(async () => {
        const images:string[] = []
        for (const img of document.querySelectorAll<HTMLImageElement>(
                '.preview .frame img.page:not(.cover)')){
            const svg = await (await fetch(img.src)).text()
            images.push(...svg.match(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g) ?? [])
        }
        return images
    })
}


// The RGB of an image's corner and centre pixels, decoded by the page
async function corner_and_centre(page:Page, data_url:string):Promise<number[][]>{
    return await page.evaluate(async (url:string) => {
        const bitmap = await createImageBitmap(await (await fetch(url)).blob())
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const context = canvas.getContext('2d')!
        context.drawImage(bitmap, 0, 0)
        const rgb = (x:number, y:number) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]
        return [rgb(1, 1), rgb(Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2))]
    }, data_url)
}


// Whether a colour is within JPEG noise of another
function near(actual:number[], expected:number[]):boolean{
    return actual.every((value, i) => Math.abs(value - expected[i]!) < 24)
}


// The one framed image a preview shows, once it's shown: an opaque JPEG (the original is a PNG),
// white where its border was cut away and the photo untouched in the middle
async function framed_preview(page:Page, not?:string):Promise<string>{
    let image = ''
    await expect.poll(async () => {
        const images = await preview_images(page)
        image = images[0] ?? ''
        return images.length === 1 && image.startsWith('data:image/jpeg') && image !== not
    }, {timeout: 2 * 60 * 1000}).toBe(true)
    const [corner, centre] = await corner_and_centre(page, image)
    expect(near(corner!, [255, 255, 255])).toBe(true)
    expect(near(centre!, [255, 0, 0])).toBe(true)
    return image
}


test('a painted, then torn, border is framed from the original wherever it compiles',
        async ({page}) => {
    // Two preview compiles in the WASM engine, and a build on the server
    test.setTimeout(5 * 60 * 1000)
    const uid = await boot(page)

    // A design whose one passage has an uploaded photo, shown with a painted border
    const original = await red_png(page)
    const hash = createHash('sha256').update(original).digest('hex')
    const design_id = await seed_own_design(uid, {simple_mode: false})
    const original_path = `design_assets/${design_id}/${hash}.png`
    await admin_bucket.file(original_path).save(original, {contentType: 'image/png'})
    const design = await design_data(design_id)
    const items = design['content_items'] as Record<string, Record<string, unknown>>
    await admin_db.doc(`designs/${design_id}`).update({
        'blueprint.image_style': 'painted',
        'content_items.passage_1': {...items['passage_1'], image: {source: 'upload',
            url: storage_url(original_path), path: original_path, hash, original: null}},
    })

    // The preview frames it as it compiles
    await page.goto(`/designs/${design_id}`)
    const painted = await framed_preview(page)

    // Switching to torn frames the original again, not the painted copy
    await page.getByRole('button', {name: 'Advanced options', exact: true}).click()
    await click_button(page, 'Torn')
    await framed_preview(page, painted)
    await click_button(page, 'Done')

    // The design itself still names only what the user supplied, which is still as supplied, and
    // no framed copy was stored anywhere
    await expect.poll(async () => ((await design_data(design_id))['blueprint'] as
        Record<string, unknown>)['image_style']).toBe('torn')
    const stored_items = (await design_data(design_id))['content_items'] as
        Record<string, {image:{path:string}}>
    expect(stored_items['passage_1']!.image.path).toBe(original_path)
    expect((await admin_bucket.file(original_path).download())[0].equals(original)).toBe(true)
    expect((await admin_bucket.getFiles({prefix: `design_cache/${design_id}/`}))[0]).toEqual([])

    // A build (on the server, as it has an image) freezes the original as it is, and the server
    // frames it into the PDF: an opaque JPEG, with no transparency for a printer to flag
    const version = await build_version(page, design_id)
    expect(version.data['status']).toBe('available')
    const blueprint = version.data['blueprint'] as {content:{image:{path:string,
        original:unknown}}[]}
    expect(blueprint.content[0]!.image.path).toBe(`version_assets/${design_id}/${hash}.png`)
    expect(blueprint.content[0]!.image.original).toBe(null)
    const pdf = await PDFDocument.load(
        (await admin_bucket.file(`versions/${version.id}/doc.pdf`).download())[0])
    const images = [...pdf.context.enumerateIndirectObjects()]
        .map(([, object]) => object)
        .filter((object):object is PDFRawStream => object instanceof PDFRawStream
            && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))
    expect(images.map(image => [String(image.dict.get(PDFName.of('Filter'))),
        image.dict.has(PDFName.of('SMask'))])).toEqual([['/DCTDecode', false]])
})
