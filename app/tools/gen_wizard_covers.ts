
// Render every cover the new-design wizard creates automatically (each book, part of the Bible,
// picture story and illustrated book, in each cover style), trimmed fronts only, into a local
// review page: app/tools/.cache/wizard_covers/index.html (gitignored, never deployed). For
// reviewing and redesigning the wizard's covers; nothing in the app reads it.
//
// The covers come out of exactly the code the app uses: a page on the app's own Vite dev server
// runs app/tools/wizard_covers/harness.ts, which builds each design as Create does and renders
// its cover through the app's cover worker. Each cover is kept under a hash of what it renders
// from, so a run only renders covers that changed (or are new) and drops those no longer made.
//
// Needs the local bookcover widget (:5301, the cover assets) and images collection (:3009, the
// picture stories), e.g. from the workspace root: `.bin/serve widget collection`. Bible content
// comes from production fetch.bible.
//
// Usage: .bin/gen_wizard_covers [--force]   (--force renders every cover again)

import {existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'

import sharp from 'sharp'

import {write_page} from './wizard_covers_page.ts'

import type {Page, BrowserContext} from '@playwright/test'


// This file lives in <repo>/app/tools/
const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_DIR = join(APP_DIR, '..')
const OUT_DIR = join(APP_DIR, 'tools', '.cache', 'wizard_covers')
const COVERS_DIR = join(OUT_DIR, 'covers')
const JOBS_PATH = join(OUT_DIR, 'covers.json')

// The page the harness module is loaded into (answered by the route below, never by Vite, whose
// HTML handling would serve the app itself)
const HARNESS_PAGE = '/__wizard_covers'
const HARNESS_HTML = `<!doctype html><meta charset="utf-8"><script type="module">
    import('/tools/wizard_covers/harness.ts').then(
        module => {window.harness = module},
        error => {window.harness_error = String(error)},
    )
</script>`

// The local servers the covers need, by what to tell the user when one isn't up
const NEEDED_SERVERS:Record<string, string> = {
    'http://localhost:5301/': 'the bookcover widget (:5301, cover assets)',
    'http://localhost:3009/stories.json': 'the images collection (:3009, picture stories)',
}

// Pages rendering at once, each with its own cover worker, sized for a whole cover at the
// harness's card width
const PARALLEL = 6
const CONTEXT = {locale: 'en-US', viewport: {width: 600, height: 900}, deviceScaleFactor: 1}

// WebP quality of the saved covers
const WEBP_QUALITY = 86


// A cover as the harness lists it (mirrors Job in wizard_covers/harness.ts, which is browser
// code this tsconfig can't follow into), plus what rendering it gave
interface Cover {
    id:string
    combos:{draft:Record<string, unknown>, tags:Record<string, string>, label:string}[]
    title?:string
    subtitle?:string
    error?:string
}

// The harness module's exports as the page exposes them, or why it failed to load
interface HarnessWindow {
    harness_error?:string
    harness?:{
        list_jobs():Promise<Cover[]>
        render_job(draft:unknown):Promise<{title:string, subtitle:string}>
    }
}


const force = process.argv.includes('--force')

// Stop early, with how to fix it, when a local server the covers need isn't running
const missing:string[] = []
for (const [url, what] of Object.entries(NEEDED_SERVERS)){
    const up = await fetch(url).then(response => response.ok, () => false)
    if (!up){
        missing.push(what)
    }
}
if (missing.length){
    console.error(`Not running: ${missing.join(', ')}.\n`
        + 'Start them from the workspace root with: .bin/serve widget collection')
    process.exit(1)
}

// Local assets and images, production Bible content (read by vite.config.mts when the server
// starts)
process.env['FETCH_ENDPOINT'] = 'https://v1.fetch.bible/'
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(REPO_DIR, 'e2e', 'browsers')

// (both read their environment when imported, so only after it's set)
const {chromium} = await import('@playwright/test')
const {createServer} = await import('vite')
// Its own dependency cache: this server's environment (production services) changes the config's
// defines, which Vite keys the cache on, so sharing the dev server's would re-optimise it under a
// running dev server, leaving its pages with two copies of some modules
const server = await createServer({
    configFile: join(APP_DIR, 'vite.config.mts'),
    root: APP_DIR,
    cacheDir: join(APP_DIR, 'node_modules', '.vite-tools'),
    logLevel: 'warn',
    server: {port: 5391, strictPort: false},
})
await server.listen()
// Chromium otherwise refuses the local servers on other ports (local network access), and
// taints the image a cover's SVG is drawn into. Only ever pointed at this local page
const browser = await chromium.launch({args: ['--disable-web-security',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests']})

try {
    await generate(server.resolvedUrls!.local[0]!.replace(/\/$/, ''))
} finally {
    await browser.close()
    await server.close()
}


// Open a page with the harness loaded
async function open_harness(context:BrowserContext, base:string):Promise<Page>{
    const page = await context.newPage()
    await page.route(base + HARNESS_PAGE, route => route.fulfill({contentType: 'text/html',
        body: HARNESS_HTML}))
    page.on('pageerror', error => console.error('Page error:', String(error).slice(0, 300)))
    await page.goto(base + HARNESS_PAGE)
    await page.waitForFunction(() => {
        const win = window as HarnessWindow
        return win.harness || win.harness_error
    }, null, {timeout: 300_000})
    const error = await page.evaluate(() => (window as HarnessWindow).harness_error)
    if (error){
        throw new Error(`Harness failed to load: ${error}`)
    }
    return page
}


// List the covers, render those not rendered yet, drop those no longer made, write the page
async function generate(base:string):Promise<void>{
    mkdirSync(COVERS_DIR, {recursive: true})
    const first = await open_harness(await browser.newContext(CONTEXT), base)
    const covers = await first.evaluate(() => (window as HarnessWindow).harness!.list_jobs())
    const combos = covers.reduce((sum, cover) => sum + cover.combos.length, 0)
    console.log(`${combos} combinations make ${covers.length} distinct covers`)

    // Each earlier cover's title and subtitle, kept for a cover rendered before
    const earlier = new Map<string, Cover>(existsSync(JOBS_PATH) && !force
        ? (JSON.parse(readFileSync(JOBS_PATH, 'utf8')) as Cover[]).map(cover => [cover.id, cover])
        : [])
    const queue = covers.filter(cover => {
        const before = earlier.get(cover.id)
        if (before && !before.error && existsSync(join(COVERS_DIR, `${cover.id}.webp`))){
            Object.assign(cover, {title: before.title, subtitle: before.subtitle})
            return false
        }
        return true
    })
    console.log(`${queue.length} to render`)

    // Each page renders covers off the shared queue. A failure is noted on its card rather
    // than stopping the others
    let done = 0
    const total = queue.length
    const pages = [first, ...await Promise.all(Array.from({length: PARALLEL - 1},
        async () => open_harness(await browser.newContext(CONTEXT), base)))]
    await Promise.all(pages.map(async page => {
        for (let cover = queue.shift(); cover; cover = queue.shift()){
            try {
                const result = await page.evaluate(draft => (window as HarnessWindow).harness!
                    .render_job(draft), cover.combos[0]!.draft)
                const png = await page.locator('#shot').screenshot({type: 'png'})
                await sharp(png).webp({quality: WEBP_QUALITY})
                    .toFile(join(COVERS_DIR, `${cover.id}.webp`))
                Object.assign(cover, {title: result.title, subtitle: result.subtitle})
            } catch (error){
                cover.error = String(error).split('\n').slice(0, 4).join(' ')
                console.error(`${cover.combos[0]!.label}: ${cover.error}`)
            }
            done += 1
            if (done % 50 === 0){
                console.log(`${done} of ${total} rendered`)
            }
        }
    }))

    // Drop covers no longer made
    const current = new Set(covers.map(cover => `${cover.id}.webp`))
    for (const name of readdirSync(COVERS_DIR)){
        if (!current.has(name)){
            rmSync(join(COVERS_DIR, name))
        }
    }

    writeFileSync(JOBS_PATH, JSON.stringify(covers, null, 1))
    const page_path = join(OUT_DIR, 'index.html')
    write_page(covers, page_path)
    const failed = covers.filter(cover => cover.error).length
    console.log(`${failed ? `${failed} failed. ` : ''}Review page: ${page_path}`)
}
