// Downloads the parts of the shared assets tree the server reads (fonts/ and frames/) from the
// public assets host into a local assets/ dir, for machines with no bookcover checkout to link to
// and no access to the bucket, such as CI's e2e job. The bucket can't be listed over HTTPS, so
// every path is derived: the curated fonts from the live fonts manifest, the Noto fallbacks from
// the list typst-fonts bundles (the same one that names them for the server), and the frames
// from FRAME_STYLES (so paper-bible-typst must be built first). Files already present are kept,
// so a rerun only fetches what's new. Built-in backgrounds aren't fetched, as no journey builds a
// cover with one on the server
//
// Usage: node e2e/fetch_assets.ts [assets_dir]   (default: assets/ in the repo root)

import {access, mkdir, readFile, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'

import {FRAME_STYLES} from 'paper-bible-typst'

import type {BundledFont, NotoManifest} from 'typst-fonts'


const HOST = 'https://assets.paper.bible/'
// Enough parallel downloads to matter, without opening hundreds of connections at once
const CONCURRENCY = 16

const root = path.resolve(import.meta.dirname, '..')
const assets_dir = path.resolve(process.argv[2] ?? path.join(root, 'assets'))


/** Fetch one asset's bytes, failing on any non-OK response */
async function fetch_bytes(key:string):Promise<Uint8Array>{
    const url = HOST + key.split('/').map(encodeURIComponent).join('/')
    const response = await fetch(url)
    if (!response.ok){
        throw new Error(`${response.status} for ${url}`)
    }
    return new Uint8Array(await response.arrayBuffer())
}


/** Write an asset under assets_dir, creating its directory */
async function save(key:string, bytes:Uint8Array):Promise<void>{
    const dest = path.join(assets_dir, key)
    await mkdir(path.dirname(dest), {recursive: true})
    await writeFile(dest, bytes)
}


/** Whether an asset is already on disk */
async function exists(key:string):Promise<boolean>{
    return access(path.join(assets_dir, key)).then(() => true, () => false)
}


/** The Noto fallback list typst-fonts bundles (not among its exports, so read from its dist) */
async function noto_manifest():Promise<NotoManifest>{
    const entry = createRequire(import.meta.url).resolve('typst-fonts')
    const file = path.join(path.dirname(entry), 'generated', 'noto_manifest.json')
    return JSON.parse(await readFile(file, 'utf8')) as NotoManifest
}


// The manifest is always fetched fresh, as it's what says which fonts exist and how to treat them
const manifest_bytes = await fetch_bytes('fonts/manifest.json')
const curated = JSON.parse(new TextDecoder().decode(manifest_bytes)) as BundledFont[]
const noto = await noto_manifest()

const keys = [
    ...curated.flatMap(font => font.files.map(file => `fonts/${font.family}/${file}`)),
    ...[...noto.sans, ...noto.serif]
        .flatMap(font => font.files.map(file => `fonts/_noto/${font.family}/${file}`)),
    ...FRAME_STYLES.map(style => `frames/${style}.png`),
]
const missing:string[] = []
for (const key of keys){
    if (!await exists(key)){
        missing.push(key)
    }
}

// A small worker pool rather than every download at once
let next = 0
async function worker():Promise<void>{
    while (next < missing.length){
        const key = missing[next++]!
        await save(key, await fetch_bytes(key))
    }
}
await Promise.all(Array.from({length: CONCURRENCY}, worker))
// Written last, so an interrupted run never leaves a manifest naming files that aren't there
await save('fonts/manifest.json', manifest_bytes)

console.log(`Assets in ${assets_dir}: ${missing.length} of ${keys.length} files downloaded`)
