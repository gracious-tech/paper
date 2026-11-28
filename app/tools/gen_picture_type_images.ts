// Render the new-design wizard's pictures for the two picture types
// (src/assets/images/design_types/type_picture_story.webp and type_illustrated.webp): the tops
// of two facing pages, of collection pictures and placeholder bars for text. Picture per verse
// shows two consecutive moments of one story over a line or two of large text each; picture per
// section shows one section under its picture and heading, its text running on over the facing
// page, so it reads as mostly text beside the picture book. The bars carry no words, so one
// picture serves every UI locale. Each also gets a `_no_god` copy without any picture of God
// (paper_images' `god` tag), shown while the user hides them (see images_of_god.ts).
//
// The pictures come from the image collection: production's, unless IMAGES_ENDPOINT names
// another (e.g. `IMAGES_ENDPOINT=http://localhost:3009/`, served by `.bin/serve collection` from
// the workspace root).
//
// Usage: .bin/gen_picture_type_images

import {join} from 'node:path'

import sharp from 'sharp'

import {IMAGES_DIR} from './type_images_manifest.ts'


const ENDPOINT = process.env['IMAGES_ENDPOINT'] || 'https://collection.images.freely.giving/'
const COLLECTION = 'wildbible'

// The pictures' size, matching the text types' pictures
const WIDTH = 700
const HEIGHT = 350

// The fold between the facing pages, and each page's margins round its picture
const FOLD = 24
const PAGE = (WIDTH - FOLD) / 2
const MARGIN = 16
const TOP = 18
const INNER = PAGE - MARGIN * 2
const PICTURE_HEIGHT = Math.round(INNER * 9 / 16)

// Placeholder text is light grey, a section's heading a shade darker
const TEXT_COLOR = '#b8b8b8'
const HEADING_COLOR = '#8f8f8f'


// Placeholder bars for a page's text, as SVG in the page's inner coordinates (y from the top of
// the page, x from its inner left edge)
type Bars = (top:number) => string

// A placeholder line of text: a bar with rounded ends
function bar(x:number, y:number, width:number, height:number, fill:string):string{
    return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${height / 2}"
        fill="${fill}"/>`
}


// A picture-story slide's text: a few large lines, centred
function verse_bars(widths:number[]):Bars{
    return top => widths.map((width, i) =>
        bar((INNER - width) / 2, top + 38 + i * 36, width, 15, TEXT_COLOR)).join('')
}


// Justified lines of prose from `top`, enough to run off the foot of the page, where each line
// in `breaks` ends a paragraph (short) and the next is indented. Spaced as 12pt text on a 6x9"
// page would be at this scale, the illustrated Bible's size and a typical trim
function prose(top:number, breaks:number[]):string{
    let svg = ''
    for (let i = 0; top + i * 18 < HEIGHT; i++){
        const indent = breaks.includes(i - 1) ? 20 : 0
        const width = breaks.includes(i) ? INNER * 0.45 : INNER - indent
        svg += bar(indent, top + i * 18, width, 7, TEXT_COLOR)
    }
    return svg
}


// A section's start: a centred heading, then its prose
function section_bars(heading:number, breaks:number[]):Bars{
    return top => bar((INNER - heading) / 2, top + 20, heading, 12, HEADING_COLOR)
        + prose(top + 50, breaks)
}


// A section's prose continued from the previous page
function continued_bars(breaks:number[]):Bars{
    return top => prose(top, breaks)
}


// Each picture's two pages: a collection image id (null for a page of text only) and its text's
// bars, left page first, keyed by its file's name after `type_`
type Page = [string|null, Bars]
const TYPES:Record<string, [Page, Page]> = {
    // Jesus asleep in the boat, then standing up in the storm
    picture_story: [
        ['mrk_4:38', verse_bars([240, 170])],
        ['mrk_4:39', verse_bars([220, 250, 110])],
    ],
    // The Samaritan finding the man, then bringing him to the inn
    picture_story_no_god: [
        ['luk_10:33', verse_bars([240, 170])],
        ['luk_10:34', verse_bars([220, 250, 110])],
    ],
    // The baptism of Jesus, its section running on over the facing page
    illustrated: [
        ['mrk_1:10', section_bars(130, [3])],
        [null, continued_bars([5, 14])],
    ],
    // The disciples' boat in the storm
    illustrated_no_god: [
        ['mrk_4:37', section_bars(130, [3])],
        [null, continued_bars([5, 14])],
    ],
}


for (const [type, [left, right]] of Object.entries(TYPES)){
    const fold = Buffer.from(`<svg width="${FOLD}" height="${HEIGHT}"><defs>
        <linearGradient id="g"><stop offset="0" stop-color="#fff"/>
        <stop offset="0.5" stop-color="#d8d8d8"/><stop offset="1" stop-color="#fff"/>
        </linearGradient></defs><rect width="${FOLD}" height="${HEIGHT}" fill="url(#g)"/></svg>`)
    const path = join(IMAGES_DIR, `type_${type}.webp`)
    await sharp({create: {width: WIDTH, height: HEIGHT, channels: 3, background: '#ffffff'}})
        .composite([
            {input: await render_page(...left), left: 0, top: 0},
            {input: fold, left: PAGE, top: 0},
            {input: await render_page(...right), left: PAGE + FOLD, top: 0},
        ])
        .webp({quality: 85}).toFile(path)
    console.info(path)
}


// One page: any picture, with the print's rounded corners (4% of the shorter side), above the
// bars for its text, which otherwise start at the top margin
async function render_page(image_id:string|null, bars:Bars):Promise<Buffer>{
    const text_top = image_id ? TOP + PICTURE_HEIGHT : TOP
    const svg = `<svg width="${PAGE}" height="${HEIGHT}"><g transform="translate(${MARGIN} 0)">${
        bars(text_top)}</g></svg>`
    const layers:sharp.OverlayOptions[] = [{input: Buffer.from(svg), left: 0, top: 0}]
    if (image_id){
        layers.unshift({input: await picture(image_id), left: MARGIN, top: TOP})
    }
    return sharp({create: {width: PAGE, height: HEIGHT, channels: 3, background: '#ffffff'}})
        .composite(layers).png().toBuffer()
}


// A collection image cropped to the page's picture box, its corners rounded
async function picture(image_id:string):Promise<Buffer>{
    const url = `${ENDPOINT}${COLLECTION}/${image_id}/full.jpg`
    const resp = await fetch(url)
    if (!resp.ok){
        throw new Error(`Couldn't download ${url} (${resp.status})`)
    }
    const radius = Math.min(INNER, PICTURE_HEIGHT) * 0.04
    const mask = Buffer.from(`<svg width="${INNER}" height="${PICTURE_HEIGHT}"><rect
        width="${INNER}" height="${PICTURE_HEIGHT}" rx="${radius}" ry="${radius}"/></svg>`)
    return sharp(Buffer.from(await resp.arrayBuffer()))
        .resize(INNER, PICTURE_HEIGHT, {fit: 'cover'})
        .composite([{input: mask, blend: 'dest-in'}]).png().toBuffer()
}
