
import {shallowRef, toRaw} from 'vue'

import {track_browser_compile, BrowserMemoryError} from '@/services/compile_mode'

import type {CustomFont} from 'typst-fonts'
import type {TypstRequest, ProgressFn, SvgPage} from 'paper-bible-typst'
import type {WorkerAction, WorkerResponse} from './typst_worker'


// The shared static assets tree (fonts/, typst/ WASM, and bookcover's docs/frames/backgrounds)
// — published to assets.paper.bible by the bookcover repo, whose dev server serves the same
// tree at /generator_assets/ during development
export const ASSETS_PREFIX = import.meta.env.USE_PROD_SERVICES
    ? 'https://assets.paper.bible/'
    : 'http://localhost:5301/generator_assets/'


// What the worker answers a request with: the action's own value, plus the page count of the
// bytes when the action was a PDF compile (see WorkerResult in typst_worker.ts)
interface ActionOutcome {
    result:Uint8Array|string|number|SvgPage[]|null
    pages:number|null
}

// A compiled PDF and how many pages it has — counted in the worker, so no caller needs pdf-lib
export interface CompiledPdf {
    bytes:Uint8Array
    pages:number
}

// Handlers awaiting a response from the worker, keyed by request id, with the action they asked
// for (see abandon). on_progress is undefined for actions that never emit progress (init,
// set_custom_fonts, the pdf-lib actions)
interface PendingHandlers {
    resolve:(outcome:ActionOutcome)=>void
    reject:(error:Error)=>void
    on_progress:ProgressFn|undefined
    action:WorkerAction
}


function is_abandonable(action:WorkerAction):boolean{
    // Whether a request is only for showing on screen (a preview, a page estimate), and so may
    // be given up on when it's too slow. A build's compile never is
    return action.action === 'compile_svg_preview'
        || (action.action === 'compile_pdf' && !!action.preview)
}


// Failure of a request that also poisoned the worker's WASM compiler (a trap, e.g. an
// out-of-memory abort). The worker is recycled in response, so compile callers retry once on
// the fresh worker (see send_compile)
class FatalWorkerError extends Error {}

// The worker script itself failing (it never loaded, or threw outside any request), which comes
// with no detail beyond the browser's ErrorEvent
class WorkerCrashError extends Error {}


// Failure of a request whose worker was thrown away before it answered (see abandon)
export class AbandonedCompileError extends Error {}


// Gaps between tries at starting the compiler when its files can't be downloaded (a connection
// dropping as the page loads)
const INIT_RETRY_GAPS_MS = [2000, 5000, 15000]


export function is_fetch_failure(error:unknown):boolean {
    // Whether an error (e.g. one relayed from the worker) is a download failing at the network,
    // in each engine's wording (Chromium, WebKit, Firefox), the WASM's own streaming download
    // included (Chromium: "WebAssembly compilation aborted: Network error: ...")
    return error instanceof Error
        && /^(Failed to fetch|Load failed|NetworkError when attempting to fetch)|Network error:/
            .test(error.message)
}


// Client for the Typst Web Worker: same async API as typst-web's TypstWeb class, but every call
// is relayed to the worker (see typst_worker.ts) so WASM compilation never blocks the UI thread.
// The worker is treated as disposable: its WASM compiler permanently accumulates memory for
// every unique source it compiles (nothing in-realm can free it) and a trap corrupts it for
// good, so when a result reports the compiler worn (memory budget exceeded) or fatal (trapped)
// the worker is terminated and respawned — the only way to hand WASM memory back to the browser
export class TypstWorkerClient {

    private worker!:Worker
    private next_id = 0
    private pending = new Map<number, PendingHandlers>()
    // Arguments of the last init/set_custom_fonts calls, replayed into each respawned worker
    private assets_prefix = ''
    private custom_fonts:CustomFont[]|null = null
    // Set when a result reports the worker worn, actioned once no requests are in flight
    private recycle_needed = false
    // Public sends await this before posting, so they never race an in-progress recycle
    private gate:Promise<void> = Promise.resolve()

    constructor(){
        this.spawn_worker()
    }

    // Create the worker and wire up its message handlers (re-run on every recycle)
    private spawn_worker():void {
        this.worker = new Worker(new URL('./typst_worker.ts', import.meta.url), {type: 'module'})
        // Whether this worker has answered anything, so a crash says whether its script ever ran
        let answered = false

        // Resolve/reject the matching call for each result, or forward progress updates without
        // resolving (any number of these may arrive before the matching result)
        this.worker.onmessage = (event:MessageEvent<WorkerResponse>) => {
            answered = true
            const response = event.data
            const handlers = this.pending.get(response.id)
            if (response.kind === 'progress'){
                handlers?.on_progress?.(response.event)
                return
            }
            this.pending.delete(response.id)

            // A fatal failure (WASM trap) poisons the compiler for every queued request too —
            // fail them all now (compile callers retry once, see send_compile) and swap in a
            // fresh worker immediately. That includes a trap in a preview nobody is waiting for
            // any more (see abandon), which still ran in this worker
            if (!response.ok && response.fatal){
                handlers?.reject(new FatalWorkerError(response.error))
                for (const other of this.pending.values()){
                    other.reject(new FatalWorkerError(response.error))
                }
                this.pending.clear()
                this.gate = this.recycle()
                return
            }

            if (!handlers){
                return
            }

            if (response.ok){
                this.recycle_needed ||= response.worn
                handlers.resolve({result: response.result, pages: response.pages})
            } else {
                handlers.reject(new Error(response.error))
            }

            // A worn worker is recycled proactively, between requests so none are lost with it
            if (this.recycle_needed && this.pending.size === 0){
                this.recycle_needed = false
                this.gate = this.recycle()
            }
        }

        // A crash of the worker script itself (rather than a handled compile error) fails all
        // in-flight calls, since no response will ever arrive for them
        this.worker.onerror = event => {
            // Handled here, so the browser doesn't also pass it on to this page as an uncaught
            // error (reported again with nothing to say where it came from)
            event.preventDefault()
            // With no message (typically the module script failing to load), say at least whether
            // it ever ran, and which request it died on
            const oldest = this.pending.get(Math.min(...this.pending.keys()))
            const error = new WorkerCrashError(event.message || 'Typst worker failed'
                + ` (${answered ? 'after answering' : 'before answering any request'}`
                + `, during ${oldest ? oldest.action.action : 'no request'})`)
            for (const handlers of this.pending.values()){
                handlers.reject(error)
            }
            this.pending.clear()
        }
    }

    // Replace the worn/poisoned worker with a fresh one, replaying init and custom fonts so
    // the swap is invisible to callers
    private async recycle():Promise<void> {
        this.worker.terminate()
        this.spawn_worker()
        await this.start()
    }

    // Give the current worker init and any custom fonts. Its files failing to download, or the
    // worker failing to start at all, is tried again after each of INIT_RETRY_GAPS_MS, on a fresh
    // worker so nothing of the failed try lingers
    private async start():Promise<void> {
        for (const gap of INIT_RETRY_GAPS_MS){
            try {
                await this.bootstrap()
                return
            } catch (error){
                if (!is_fetch_failure(error) && !(error instanceof WorkerCrashError)){
                    throw error
                }
            }
            await new Promise(resolve => setTimeout(resolve, gap))
            this.worker.terminate()
            this.spawn_worker()
        }
        await this.bootstrap()
    }

    // One try of start()
    private async bootstrap():Promise<void> {
        // Post both bootstrap messages synchronously so a request already past the gate can't
        // sneak in between them (the worker answers strictly in order)
        const init_done = this.post({action: 'init', assets_prefix: this.assets_prefix})
        const fonts_done = this.custom_fonts
            ? this.post({action: 'set_custom_fonts', fonts: this.custom_fonts})
            : null
        // Both settle when the worker crashes, so the fonts' failure is never left unhandled
        await Promise.all([init_done, fonts_done])
    }

    // Hand the compiler's accumulated memory back to the browser ahead of something else
    // memory-hungry (the cover worker's own compiler, on a phone), by recycling the worker as
    // soon as no requests are in flight
    release_memory():void {
        if (this.pending.size){
            this.recycle_needed = true
        } else {
            this.gate = this.gate.then(() => this.recycle())
        }
    }

    // Give up on the on-screen compiles in flight (see is_abandonable) — one taking far too long,
    // which no message can interrupt — failing each with AbandonedCompileError. The worker is
    // only swapped for a fresh one when one of those is what it's running: a build it's running
    // instead (which a preview queued behind it was waiting on) carries on, and the given-up
    // results are dropped when they come. Whatever else was queued behind a killed preview goes
    // to the fresh worker, so a build never pays for a preview being slow
    abandon():void {
        // The worker answers strictly in order, so the oldest request is the one it's running
        const running = this.pending.get(Math.min(...this.pending.keys()))
        for (const [id, handlers] of this.pending){
            if (is_abandonable(handlers.action)){
                handlers.reject(new AbandonedCompileError('Compile abandoned'))
                this.pending.delete(id)
            }
        }
        if (running && !is_abandonable(running.action)){
            return
        }
        const survivors = [...this.pending.values()]
        this.pending.clear()
        this.recycle_needed = false
        this.gate = this.recycle()
        for (const handlers of survivors){
            // The recycle replays init and the latest custom fonts itself, so those just wait on it
            const replayed = handlers.action.action === 'init'
                || handlers.action.action === 'set_custom_fonts'
            const outcome = replayed
                ? this.gate.then(() => ({result: null, pages: null}))
                : this.send(handlers.action, handlers.on_progress)
            outcome.then(handlers.resolve, handlers.reject)
        }
    }

    // Post one request to the current worker and await its matching result. on_progress, if
    // given, is called for every progress update the worker reports before the result arrives
    private post(action:WorkerAction, on_progress?:ProgressFn):Promise<ActionOutcome> {
        const id = this.next_id++
        return new Promise((resolve, reject) => {
            this.pending.set(id, {resolve, reject, on_progress, action})
            this.worker.postMessage({...action, id})
        })
    }

    // As post(), but first waits out any in-progress worker recycle (all public API goes
    // through this)
    private async send(action:WorkerAction, on_progress?:ProgressFn):Promise<ActionOutcome> {
        await this.gate
        return this.post(action, on_progress)
    }

    // Send a compile action, retrying once if it poisoned the worker: the failure triggers a
    // recycle (see onmessage above), so when it was caused by accumulated memory rather than
    // by the document itself, the retry succeeds on the fresh worker
    private async send_compile(
        action:WorkerAction, on_progress?:ProgressFn,
    ):Promise<ActionOutcome> {
        return await track_browser_compile(this.send_compile_once_retried(action, on_progress))
    }

    // send_compile itself, apart from marking the compile as in progress for its whole length
    private async send_compile_once_retried(
        action:WorkerAction, on_progress?:ProgressFn,
    ):Promise<ActionOutcome> {
        try {
            return await this.send(action, on_progress)
        } catch (error){
            if (!(error instanceof FatalWorkerError)){
                throw error
            }
            try {
                return await this.send(action, on_progress)
            } catch (retry_error){
                // A fresh worker failing the same way means the document itself exceeds the
                // 32-bit WASM heap — surface something clearer than the raw trap message, and
                // something compile_mode.ts can tell is the device's limit
                if (retry_error instanceof FatalWorkerError){
                    throw new BrowserMemoryError('Document too large to generate in the browser '
                        + `(${retry_error.message})`)
                }
                throw retry_error
            }
        }
    }

    // Initialise the WASM compiler in the worker (base fonts only — fonts are (re)loaded per
    // compile based on what each request needs), retried as a recycle's is (see start)
    async init(assets_prefix:string):Promise<void> {
        this.assets_prefix = assets_prefix
        await this.gate
        await this.start()
    }

    // Send the current set of user-uploaded fonts to the worker. Unlike the in-thread generator
    // this replaced, the worker gets a copy of the array, so re-call this after every upload
    async set_custom_fonts(fonts:CustomFont[]):Promise<void> {
        // toRaw since Vue reactive proxies can't be structured-cloned across the worker boundary
        this.custom_fonts = toRaw(fonts)
        try {
            await this.send({action: 'set_custom_fonts', fonts: this.custom_fonts})
        } catch (error){
            // A compile queued ahead of this trapped and took the worker down with it, failing
            // this too — but the recycle replays this.custom_fonts, so that's what to wait on
            if (!(error instanceof FatalWorkerError)){
                throw error
            }
            await this.gate
        }
    }

    // Compile a request to a finished PDF (booklet/alternate/half-blank handled in the worker),
    // with the page count the worker counted off it.
    // preview relaxes print-only padding (trailing blanks dropped, even page counts only) for
    // on-screen display — never use it for a document that will be printed.
    // fonts, when given, are the only custom fonts this compile sees (instead of the open
    // design's set from set_custom_fonts) — applied atomically in the worker, see WorkerAction
    async compile_pdf(
        request:TypstRequest, on_progress?:ProgressFn, preview = false, fonts?:CustomFont[],
    ):Promise<CompiledPdf> {
        const action:WorkerAction = {action: 'compile_pdf', request, preview,
            ...fonts && {fonts: fonts.map(font => toRaw(font))}}
        const outcome = await this.send_compile(action, on_progress)
        return {bytes: outcome.result as Uint8Array, pages: outcome.pages!}
    }

    // Compile a request to its pages in reading order as standalone SVGs, for the preview (see
    // generate_svg_preview in paper-bible-typst)
    async compile_svg_preview(request:TypstRequest, on_progress?:ProgressFn):Promise<SvgPage[]> {
        return (await this.send_compile({action: 'compile_svg_preview', request}, on_progress))
            .result as SvgPage[]
    }

    // Count the pages of a PDF this client didn't compile (one already sitting in Storage).
    // Needs no compiler, so it works even if the WASM init failed
    async page_count(pdf:Uint8Array):Promise<number> {
        return (await this.send({action: 'page_count', pdf})).result as number
    }

    // Bind a cover into a compiled interior (see bind_cover in paper-bible-typst), with the bound
    // document's page count. Needs no compiler, like page_count
    async bind_cover(interior:Uint8Array, cover:Uint8Array, booklet:boolean)
            :Promise<CompiledPdf> {
        const outcome = await this.send({action: 'bind_cover', interior, cover, booklet})
        return {bytes: outcome.result as Uint8Array, pages: outcome.pages!}
    }
}


// In-browser Typst PDF generator (worker client) — set once the worker's WASM compiler has
// initialised. shallowRef so Vue tracks assignment without deeply proxying the client instance.
export const typst_generator = shallowRef<TypstWorkerClient|null>(null)
