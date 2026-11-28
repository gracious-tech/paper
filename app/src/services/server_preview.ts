
// Previews made on the server, for a device that compiles there (see compile_mode.ts), or whose
// browser couldn't make this one. The server reads the design from Firestore rather than being
// sent it, so unsaved edits are flushed first, and the painted/torn image variants it can't make
// itself (masking needs a canvas) are made here and uploaded beforehand.
//
// The request is only accepted by /api/preview, since a preview can take longer than any request
// is held open for. The outcome arrives on a previews/{id} doc, and the output itself is a file
// in the design's cache prefix: the same pages and cover the browser makes (see preview.ts), as
// JSON.

import {doc, onSnapshot, waitForPendingWrites} from 'firebase/firestore'
import {ref as storage_ref, getBytes} from 'firebase/storage'

import {blue, page_count_guess} from '@/services/state'
import {firestore, firebase_storage} from '@/services/firebase'
import {api, ApiOfflineError} from '@/services/api'
import {current_design_id, flush_changes} from '@/services/designs'
import {render_signature, set_page_estimate, fresh_estimate} from '@/services/page_estimate'
import {retry_network} from '@/services/network_retry'
import {settle_server_mode} from '@/services/compile_mode'
import {remember_previewed_cover, cover_json} from '@/services/cover'
import {report_error} from '@/services/errors'

import type {PreviewPages, PreviewSection, PreviewSize} from 'paper-bible-typst'
import type {CompileProgress} from '@/services/compile_progress'
import type {Preview} from '@/services/preview'


// How long to wait for the server to make a preview before giving up on it. A preview is only a
// window of the document, so this is generous, but something has to give up: a job lost from the
// compile function's queue never settles its doc at all
export const SERVER_PREVIEW_TIMEOUT_MS = 3 * 60 * 1000


// The server made the preview and failed (its error report's id, for support), refused it once
// it came to make it (the design deleted, or no longer the caller's, while the job was queued), or
// never made it
export class ServerPreviewError extends Error {
    error_id:string|null
    refusal:string|null
    // Facts for the client's own report of it (see report_error's `context`)
    context:Record<string, string|number>

    constructor(message:string, error_id:string|null = null, refusal:string|null = null,
            context:Record<string, string|number> = {}){
        super(message)
        this.error_id = error_id
        this.refusal = refusal
        this.context = context
    }

    get reported():boolean{
        // Whether there's nothing left for the client to report: the server reported its own
        // failure, or a refusal wasn't a failure at all
        return !!this.error_id || !!this.refusal
    }
}


// The fields of a previews/{id} doc the client reads
interface PreviewDoc {
    status:'pending'|'available'|'failed'
    path:string|null
    page_estimate:number|null
    truncated:boolean|null
    dropped_before:boolean|null
    dropped_after:boolean|null
    error_id:string|null
    // Why the server refused the job, if it did (absent from docs made before it was recorded)
    refusal?:string|null
}


export async function request_server_preview(size:PreviewSize, section:PreviewSection,
        on_progress?:(event:CompileProgress) => void):Promise<Preview>{
    // Have the server preview the open design as it is now (a phone's window, or the desktop's
    // `section`), and wait for the result. The page estimate it brings is kept if the design
    // hasn't changed meanwhile, and its outcome settles a provisional switch to the server (see
    // settle_server_mode)
    const design_id = current_design_id.value
    if (!design_id){
        throw new Error('No design open to preview')
    }
    on_progress?.({stage: 'server'})
    const signature = render_signature()
    const rendered_from = cover_json(blue.cover)

    // The server reads the design from Firestore (and frames its painted/torn images itself, see
    // frame.ts in the server). Every write has to have landed, not just the latest edits: a new
    // design shows in this tab (and can be opened) before its creation reaches Firestore, which on
    // a slow connection took minutes, during which the server knew no such design
    await flush_changes()
    await waitForPendingWrites(firestore)
    const page_count = page_count_guess()

    // Accepted straight away, or refused (an ApiError) — a lost connection is waited out, since
    // there's nothing here to try again but this
    const body = {design_id, page_count, size, section}
    const {preview_id} = await retry_network(
        () => api<{preview_id:string}>('/api/preview', body),
        error => error instanceof ApiOfflineError, `preview_${design_id}`)

    const result = await await_preview(preview_id, {size, section, page_count})
    // A refusal says nothing about whether the server copes where the device can't
    if (result.refusal){
        throw new ServerPreviewError(`The server refused the preview: ${result.refusal}`, null,
            result.refusal)
    }
    settle_server_mode(result.status === 'available')
    if (result.status !== 'available' || !result.path){
        throw new ServerPreviewError('The server failed to make the preview', result.error_id)
    }
    const bytes = await gunzip_if_needed(
        new Uint8Array(await getBytes(storage_ref(firebase_storage, result.path))))
    if (render_signature() === signature && result.page_estimate !== null){
        set_page_estimate(result.page_estimate, signature)
    }
    const {pages, covers} = JSON.parse(new TextDecoder().decode(bytes)) as PreviewPages
    if (size === 'desktop' && covers[0]){
        remember_previewed_cover(design_id, rendered_from, covers[0])
    }
    return {pages, covers, truncated: !!result.truncated,
        dropped_before: !!result.dropped_before, dropped_after: !!result.dropped_after}
}


function await_preview(preview_id:string, request:Record<string, string|number>)
        :Promise<PreviewDoc>{
    // The preview's doc once the server has settled it, or a ServerPreviewError if that takes
    // longer than SERVER_PREVIEW_TIMEOUT_MS (a job lost from the queue never settles at all)
    return new Promise((resolve, reject) => {
        // What the listener last saw, so a timeout says whether the doc was never heard of, seen
        // pending (a slow or lost job), or only ever seen from the cache (no connection)
        const started = Date.now()
        let snapshots = 0
        let last_seen = 'nothing'
        let last_from_cache = 'n/a'
        let last_at_ms = -1
        // Stop listening, and stop the clock, once there's an answer either way
        let unsubscribe = () => {}
        const finish = (settle:() => void) => {
            clearTimeout(timer)
            unsubscribe()
            settle()
        }
        const timer = setTimeout(() => {
            const context = {...request, preview_id, snapshots, last_seen, last_from_cache,
                last_at_ms, online: String(navigator.onLine)}
            finish(() => reject(new ServerPreviewError('The server took too long to preview', null,
                null, context)))
        }, SERVER_PREVIEW_TIMEOUT_MS)
        unsubscribe = onSnapshot(doc(firestore, 'previews', preview_id), snapshot => {
            const data = snapshot.data() as PreviewDoc|undefined
            snapshots += 1
            last_seen = data ? data.status : 'missing'
            last_from_cache = String(snapshot.metadata.fromCache)
            last_at_ms = Date.now() - started
            if (data && data.status !== 'pending'){
                finish(() => resolve(data))
            }
        }, error => {
            finish(() => reject(error))
        })
    })
}


async function gunzip_if_needed(bytes:Uint8Array):Promise<Uint8Array>{
    // A preview's file as written, whether or not its gzip was already undone on the way. It's
    // stored gzipped with a Content-Encoding the browser normally undoes itself, but whatever
    // serves it might not pass that on (an emulator, a proxy), and JSON can't start with gzip's
    // magic number, so it's told apart by that
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b){
        return bytes
    }
    const stream = new Blob([bytes as BlobPart]).stream()
        .pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
}


// The server estimate being made for a render_signature(), so concurrent callers share it
let estimating:{signature:string, promise:Promise<void>}|null = null


export function ensure_server_estimate(max_wait_ms:number):Promise<void>{
    // Make sure the page estimate reflects the open design on a device that compiles on the
    // server, where estimates otherwise only come from previews and builds: if it's stale, the
    // server makes a phone's preview whose pages go unused. Waits at most `max_wait_ms` (the
    // estimate still lands once it arrives), and never throws, like ensure_page_estimate
    if (fresh_estimate(blue) !== null || !current_design_id.value){
        return Promise.resolve()
    }
    const signature = render_signature()
    if (estimating?.signature !== signature){
        const promise = (async () => {
            try {
                await request_server_preview('phone', 'start')
            } catch (error){
                if (!(error instanceof ServerPreviewError && error.reported)){
                    const extra = error instanceof ServerPreviewError ? error.context : {}
                    report_error('silent', error, {context: {stage: 'server_estimate', ...extra}})
                }
            } finally {
                if (estimating?.signature === signature){
                    estimating = null
                }
            }
        })()
        estimating = {signature, promise}
    }
    return Promise.race([estimating.promise,
        new Promise<void>(resolve => setTimeout(resolve, max_wait_ms))])
}
