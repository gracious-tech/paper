// Fill in pdf_bytes and image_count on versions made before those fields existed, and optionally
// move existing large PDFs onto the shorter lifetime (see LARGE_PDF_BYTES). A dry run by default,
// reporting how big PDFs are and how many have pictures; --write changes the version docs, and
// --retention (with --write) also marks large PDFs for the bucket's daysSinceCustomTime rule.
//
// Runs on the developer's gcloud Application Default Credentials (`gcloud auth
// application-default login`), or against the emulators when FIRESTORE_EMULATOR_HOST and
// FIREBASE_STORAGE_EMULATOR_HOST are set. Project from BACKFILL_PROJECT or .firebaserc's default

import {readFile} from 'node:fs/promises'
import path from 'node:path'

import {initializeApp} from 'firebase-admin/app'
import {getFirestore, Timestamp} from 'firebase-admin/firestore'
import {getStorage} from 'firebase-admin/storage'
import {LARGE_PDF_BYTES, content_images, migrate_version_blueprint} from 'paper-bible-typst'

import {pdf_retention, retention_metadata} from '../src/retention.ts'

import type {DocumentData, DocumentSnapshot} from 'firebase-admin/firestore'


// What a stored PDF is, as far as retention cares
interface StoredPdf {
    bytes:number
    custom_time:string|null
}


// One version's planned changes, empty when it already has everything
interface VersionPlan {
    id:string
    fields:Record<string, unknown>
    // Paths to mark with the large-PDF customTime
    mark:string[]
}


// Size bands for the report, in MB (upper bounds; the last is open)
const BANDS_MB = [1, 10, 50, 100, 250, 500]


// The project to work on: BACKFILL_PROJECT, else .firebaserc's default alias
async function resolve_project():Promise<string>{
    if (process.env['BACKFILL_PROJECT']){
        return process.env['BACKFILL_PROJECT']
    }
    const rc = JSON.parse(await readFile(
        path.join(import.meta.dirname, '..', '..', '.firebaserc'), 'utf8')) as
        {projects:{default:string}}
    return rc.projects.default
}


// Every stored version PDF by path, from one listing rather than a request per version
async function list_pdfs(bucket:ReturnType<ReturnType<typeof getStorage>['bucket']>)
        :Promise<Map<string, StoredPdf>>{
    const [files] = await bucket.getFiles({prefix: 'versions/'})
    const pdfs = new Map<string, StoredPdf>()
    for (const file of files){
        if (file.name.endsWith('.pdf')){
            pdfs.set(file.name, {
                bytes: Number(file.metadata.size ?? 0),
                custom_time: (file.metadata.customTime as string|undefined) ?? null,
            })
        }
    }
    return pdfs
}


// The interior pictures a version's frozen blueprint places, or null if it can't be read
function count_images(data:DocumentData):number|null{
    try {
        return content_images(migrate_version_blueprint(data)).length
    } catch {
        return null
    }
}


// What a version is missing, given its stored PDFs
function plan_version(snap:DocumentSnapshot, pdfs:Map<string, StoredPdf>,
        retention:boolean, now:number):VersionPlan{
    const data = snap.data() ?? {}
    const plan:VersionPlan = {id: snap.id, fields: {}, mark: []}
    // Paths derived from the id, as the server does, never read from the client-written doc
    const doc_path = `versions/${snap.id}/doc.pdf`
    const cover_path = `versions/${snap.id}/cover.pdf`
    const pdf = pdfs.get(doc_path)

    if (pdf && data['pdf_bytes'] !== pdf.bytes){
        plan.fields['pdf_bytes'] = pdf.bytes
    }
    if (typeof data['image_count'] !== 'number'){
        const count = count_images(data)
        if (count !== null){
            plan.fields['image_count'] = count
        }
    }

    // A large PDF not yet marked gets the shorter lifetime from now, unless it was already due
    // to go sooner
    if (retention && pdf && pdf.bytes >= LARGE_PDF_BYTES && !pdf.custom_time){
        const expires = pdf_retention(pdf.bytes, now).pdf_expires
        const current = data['pdf_expires'] as Timestamp|null|undefined
        if (!current || current.toMillis() > expires.toMillis()){
            plan.fields['pdf_expires'] = expires
        }
        plan.mark = [doc_path, ...pdfs.has(cover_path) ? [cover_path] : []]
    }
    return plan
}


// A size band's label, e.g. "10-50MB"
function band_label(index:number):string{
    const low = index === 0 ? 0 : BANDS_MB[index - 1]
    return index < BANDS_MB.length ? `${low}-${BANDS_MB[index]}MB` : `${low}MB+`
}


// Print how big the stored interior PDFs are and how many have pictures
function report(snaps:DocumentSnapshot[], pdfs:Map<string, StoredPdf>):void{
    const bands = new Array<number>(BANDS_MB.length + 1).fill(0)
    let with_images = 0
    let total = 0
    const largest:{id:string, bytes:number, images:number|null}[] = []
    for (const snap of snaps){
        const pdf = pdfs.get(`versions/${snap.id}/doc.pdf`)
        const images = typeof snap.get('image_count') === 'number'
            ? snap.get('image_count') as number : count_images(snap.data() ?? {})
        if (images){
            with_images++
        }
        if (!pdf){
            continue
        }
        total += pdf.bytes
        const mb = pdf.bytes / 1024 / 1024
        const index = BANDS_MB.findIndex(limit => mb < limit)
        const band = index === -1 ? BANDS_MB.length : index
        bands[band] = (bands[band] ?? 0) + 1
        largest.push({id: snap.id, bytes: pdf.bytes, images})
    }
    largest.sort((a, b) => b.bytes - a.bytes)

    console.log(`${snaps.length} versions, ${with_images} with interior pictures, `
        + `${largest.length} with a stored PDF (${(total / 1024 ** 3).toFixed(2)} GB in all)`)
    bands.forEach((count, i) => console.log(`  ${band_label(i).padEnd(10)} ${count}`))
    console.log('Largest:')
    for (const item of largest.slice(0, 10)){
        console.log(`  ${item.id}  ${(item.bytes / 1024 / 1024).toFixed(1)}MB  `
            + `${item.images ?? '?'} pictures`)
    }
}


// Scan every version, report, and apply the plans when asked
async function main():Promise<void>{
    const write = process.argv.includes('--write')
    const retention = process.argv.includes('--retention')
    if (retention && !write){
        throw new Error('--retention changes PDFs\' lifetimes, so it needs --write as well')
    }

    const project = await resolve_project()
    const app = initializeApp({projectId: project,
        storageBucket: process.env['STORAGE_BUCKET'] ?? `${project}.firebasestorage.app`})
    const db = getFirestore(app)
    const bucket = getStorage(app).bucket()
    console.log(`Project ${project}${write ? '' : ' (dry run: pass --write to change anything)'}`)

    const [pdfs, versions] = await Promise.all([list_pdfs(bucket), db.collection('versions').get()])
    report(versions.docs, pdfs)

    const now = Date.now()
    const plans = versions.docs.map(snap => plan_version(snap, pdfs, retention, now))
        .filter(plan => Object.keys(plan.fields).length || plan.mark.length)
    const marks = plans.reduce((sum, plan) => sum + plan.mark.length, 0)
    console.log(`${plans.length} versions to update, ${marks} PDFs to mark for the shorter `
        + `lifetime${retention ? '' : ' (pass --retention to include those)'}`)
    if (!write){
        return
    }

    // The docs are written before their PDFs are marked, so a run cut short can only leave a doc
    // expecting its PDF to go sooner than it will (rebuilt early), never a doc promising a PDF
    // the rule has already taken
    const writer = db.bulkWriter()
    for (const plan of plans){
        if (Object.keys(plan.fields).length){
            void writer.update(db.doc(`versions/${plan.id}`), plan.fields)
        }
    }
    await writer.close()
    const metadata = retention_metadata(pdf_retention(LARGE_PDF_BYTES, now))
    for (const plan of plans){
        for (const pdf_path of plan.mark){
            await bucket.file(pdf_path).setMetadata(metadata)
        }
    }
    console.log('Done')
}


await main()
