
import {reactive, ref, computed, watch, onScopeDispose} from 'vue'
import {collection, doc, query, where, orderBy, limit, onSnapshot, getDoc, getDocs, setDoc,
    serverTimestamp, Timestamp} from 'firebase/firestore'
import type {ComputedRef} from 'vue'
import type {DocumentData, Unsubscribe} from 'firebase/firestore'
import {ref as storage_ref, getDownloadURL} from 'firebase/storage'
import {migrate_version_blueprint, version_cover_bound_in, version_bound_cover_pages}
    from 'paper-bible-typst'

import {firestore, firebase_storage} from '@/services/firebase'
import {api} from '@/services/api'
import {user, signed_in_user} from '@/services/auth'
import {content} from '@/services/content'
import {designs, current_design_id, until_listed} from '@/services/designs'
import {read_wizard_state} from '@/services/new_design'
import {report_error} from '@/services/errors'
import {storage_public_url} from '@/services/design_assets'
import {version_progress, build_requests} from '@/services/compile_progress'

import type {DesignMeta, Version} from '@/services/types'


let unsub_list:Unsubscribe|null = null


// The open design's rendered versions (scoped sync, re-subscribed whenever it changes)
export const versions = reactive([] as Version[])
export const selected_version_id = ref(null as string|null)
export const selected_version = computed(() => {
    return versions.find(item => item.id === selected_version_id.value)
})


// The most recently rendered version of the open design, if any
export const latest_version = computed(() => versions[0] ?? null)


// Whether the open design has no rendered version matching its current content — the condition
// ViewDesign.vue uses to decide editor-vs-version-list. Every version is checked, not just the
// newest: after restoring an older version over the design (see restore_version_into_design)
// the content *has* been rendered, just not by the most recent render
export const design_needs_editor = computed(() => {
    const design = designs.find(item => item.id === current_design_id.value)
    if (!design){
        return true
    }
    return !versions.some(item => item.save_token === design.save_token)
})


// Same condition as design_needs_editor, but usable for any row in the /designs list (not just
// the currently-open design) — reads the denormalized `latest_version` summary on the design doc
// instead of the live per-design `versions` subscription, which is only ever populated for the
// open design. Every write of that summary keeps it pointed at the version representing the
// design's current content, which is what makes the cheap save_token comparison here hold
export function design_needs_version(design:DesignMeta):boolean{
    return !design.latest_version || design.save_token !== design.latest_version.save_token
}


// A pending version is treated as stuck once it's sat this long past its latest compile attempt.
// That's beyond any compile that can still finish: the server fallback stamps a fresh attempt
// (server_started) when it starts and is capped at 5 min by the compile Lambda's configured timeout
// (infra/cloudformation.yml), so this must stay above that — below it, a slow server compile
// still running would be offered a retry and compiled twice. The server's per-user compile lock
// (COMPILE_LOCK_MS in server/src/quota.ts) lapses no later than this, so a retry offered here is
// never refused by the lock a dead compile left behind. Crossing it means the compile's driver
// went away — the tab that clicked "Build it" reloaded/closed/crashed, or the invocation was
// killed.
// `compile_and_upload` (version_compile.ts) runs only in that one tab and nothing else ever
// advances a pending doc, so past this the UI offers a retry instead of an unbounded progress
// screen
export const STUCK_MS = 6 * 60 * 1000


function attempt_started(version:Version):number{
    // When the latest attempt at the version (or its pending cover) began, in this browser or on
    // the server — whichever came last, since either may be the one that died
    const browser = (version.compile_started ?? version.created).getTime()
    return Math.max(browser, version.server_started?.getTime() ?? 0)
}


export function compiling_on_server(version:Version):boolean{
    // Whether the server took over the version's latest attempt (a browser retry since restamps
    // compile_started, ending it)
    return !!version.server_started
        && version.server_started >= (version.compile_started ?? version.created)
}


export function version_stuck(version:Version):boolean{
    // Whether a pending version has been abandoned mid-compile (see STUCK_MS). Reads the wall
    // clock directly, so components re-run it against a ticking ref to keep the result current.
    // One this tab is still compiling isn't abandoned however long it takes (a big book on a
    // slow phone can pass STUCK_MS), and retrying it would only race the attempt in progress
    if (version.status !== 'pending' || version.id in version_progress){
        return false
    }
    return Date.now() - attempt_started(version) > STUCK_MS
}


// The wall clock for checks that flip with time alone (see cover_stuck), ticking every few
// seconds once anything has read it
const coarse_now = ref(Date.now())
let coarse_timer:ReturnType<typeof setInterval>|null = null
function read_coarse_now():number{
    coarse_timer ??= setInterval(() => {
        coarse_now.value = Date.now()
    }, 5000)
    return coarse_now.value
}


function cover_stuck(version:Version):boolean{
    // Whether a cover handed to the server was abandoned (see STUCK_MS), so it reads as failed
    // and is offered a retry rather than spinning forever. Reactive to the passing of time
    return version.cover_status === 'pending'
        && read_coarse_now() - attempt_started(version) > STUCK_MS
}


export function cover_pending(version:Version):boolean{
    // Whether the version's interior is available and the server is still rendering its cover
    return version.status === 'available' && version.cover_status === 'pending'
        && !cover_stuck(version)
}


export function preparing_version(design_id:string):{id:string, clicked:number}|null{
    // The open design's version that Build it was clicked for in this tab but whose doc hasn't
    // arrived yet, if any (see build_requests). Only while that build is still in progress here,
    // so a version deleted after its build never reads as on its way
    for (const [id, request] of Object.entries(build_requests)){
        if (request.design_id === design_id && id in version_progress
                && !versions.some(item => item.id === id)){
            return {id, clicked: request.clicked}
        }
    }
    return null
}


export function use_pending_clock(get_version:() => Version|null|undefined,
        get_preparing:() => number|null = () => null)
        :{elapsed:ComputedRef<string>, stuck:ComputedRef<boolean>}{
    // A live "m:ss" readout of how long a pending version's current compile attempt has run, and
    // whether it's stuck (see version_stuck). get_preparing gives when Build it was clicked for
    // a version that has no doc yet (see preparing_version), which is timed instead while there's
    // no pending version. The clock only ticks while one of the two is waiting.
    // Must be called from a component's setup() (or another effect scope), which stops the clock
    const now = ref(Date.now())
    let timer:ReturnType<typeof setInterval>|null = null
    const stop = () => {
        if (timer){
            clearInterval(timer)
            timer = null
        }
    }
    // When the wait being timed began, or null when nothing is waiting. Counted from the current
    // attempt, not the version's age — a regen or retry restamps compile_started — except that a
    // build clicked in this tab counts from the click, which came before the doc existed
    const started_at = ():number|null => {
        const version = get_version()
        if (version?.status === 'pending'){
            return build_requests[version.id]?.clicked
                ?? (version.compile_started ?? version.created).getTime()
        }
        return get_preparing()
    }

    watch(() => started_at() !== null, pending => {
        stop()
        if (pending){
            now.value = Date.now()
            // Sub-second ticks keep the seconds digit in step with the real clock
            timer = setInterval(() => {
                now.value = Date.now()
            }, 100)
        }
    }, {immediate: true})
    onScopeDispose(stop)

    const elapsed = computed(() => {
        const started = started_at()
        if (started === null){
            return ''
        }
        const diff = Math.max(0, (now.value - started) / 1000)
        const minutes = Math.floor(diff / 60).toString()
        const seconds = Math.floor(diff % 60).toString().padStart(2, '0')
        return `${minutes}:${seconds}`
    })

    // Re-run version_stuck against the ticking clock so it flips without any other change
    const stuck = computed(() => {
        void now.value
        const version = get_version()
        return version ? version_stuck(version) : false
    })

    return {elapsed, stuck}
}


// --- List sync ------------------------------------------------------------------------------


function version_from_doc(id:string, data:DocumentData):Version{
    // Build a Version from its Firestore doc
    return {
        id,
        design_id: data['design_id'] as string,
        owner: data['owner'] as string,
        created: ((data['created'] ?? Timestamp.now()) as Timestamp).toDate(),
        compile_started: ((data['compile_started'] ?? null) as Timestamp|null)?.toDate() ?? null,
        server_started: ((data['server_started'] ?? null) as Timestamp|null)?.toDate() ?? null,
        title: data['title'] as string,
        // Migrated to the current schema here, at the single point every consumer reads a
        // version's blueprint through — regeneration, cover re-render, "keep a copy" and
        // restore-into-design all get the current shape without each needing to know. The clone
        // migrate_version_blueprint() works on is what keeps that in memory: the stored blueprint
        // is immutable by rule, and nothing here is ever written back to it (see migrate.ts)
        blueprint: migrate_version_blueprint(data),
        status: data['status'] as Version['status'],
        cover_status: (data['cover_status'] ?? null) as Version['cover_status'],
        cover_render_version: (data['cover_render_version'] ?? null) as number|null,
        pages: (data['pages'] ?? null) as number|null,
        pdf_path: data['pdf_path'] as string,
        pdf_expires: ((data['pdf_expires'] ?? null) as Timestamp|null)?.toDate() ?? null,
        pdf_bytes: (data['pdf_bytes'] ?? null) as number|null,
        image_count: (data['image_count'] ?? null) as number|null,
        copied_from: (data['copied_from'] ?? null) as string|null,
        custom_fonts: (data['custom_fonts'] ?? []) as Version['custom_fonts'],
        save_token: data['save_token'] as string,
        // Frozen from the parent design and validated like the blueprint beside it, since both
        // are client-written (and server-written for a copy) — see read_wizard_state
        ...read_wizard_state(data),
        error: (data['error'] ?? null) as string|null,
        error_id: (data['error_id'] ?? null) as string|null,
    }
}


export function stop_versions_sync():void{
    // Drop the versions listener ahead of a uid change — see stop_design_sync() in designs.ts
    unsub_list?.()
    unsub_list = null
    versions.splice(0, versions.length)
}


export function start_versions_sync(design_id:string,
        on_loaded:(loaded:Version[]) => void = () => undefined):void{
    // Keep the reactive `versions` list mirrored from Firestore, scoped to one design (most
    // recent first) — re-subscribes (tearing down the previous listener) as the open design
    // changes. on_loaded gets the list as it was when the design was opened (the first snapshot)
    unsub_list?.()
    versions.splice(0, versions.length)
    let first = true
    unsub_list = onSnapshot(
        query(collection(firestore, 'versions'),
            where('design_id', '==', design_id), orderBy('created', 'desc')),
        snap => {
            versions.splice(0, versions.length, ...snap.docs.map(item => {
                return version_from_doc(item.id, item.data({serverTimestamps: 'estimate'}))
            }))
            if (first){
                first = false
                on_loaded([...versions])
            }
        },
        error => {
            // Silent, as a stale list costs nothing until the next load
            report_error('silent', error, {context: {listener: 'version_list'}})
        })
}


export async function fetch_latest_version_id(design_id:string):Promise<string|null>{
    // Look up the most recently rendered version of a design without needing edit access —
    // versions are publicly readable by id, and this query's result is no more revealing than
    // that (see ViewDesign.vue, which uses this to give a bare /designs/:id link read access
    // to a design's latest version, same as if the specific version link had been shared)
    const snap = await getDocs(query(collection(firestore, 'versions'),
        where('design_id', '==', design_id), orderBy('created', 'desc'), limit(1)))
    return snap.docs[0]?.id ?? null
}


export function until_version_settled(id:string):Promise<Version['status']|null>{
    // Resolve with a version's status once it leaves `pending` — whichever engine compiled it,
    // since a server fallback only ever reports back through the doc. Gives up as still pending
    // after STUCK_MS (a compile that died never settles), and null if the doc is gone
    return new Promise(resolve => {
        let unsub:Unsubscribe|null = null
        const settle = (status:Version['status']|null) => {
            clearTimeout(timer)
            unsub?.()
            resolve(status)
        }
        const timer = setTimeout(() => settle('pending'), STUCK_MS)
        unsub = onSnapshot(doc(firestore, 'versions', id),
            snap => {
                const status = snap.exists() ? (snap.data()['status'] as Version['status']) : null
                if (status !== 'pending'){
                    settle(status)
                }
            },
            () => settle(null))
    })
}


// --- Status helpers -------------------------------------------------------------------------


export function version_expired(version:Version):boolean{
    // Whether the version's PDF has passed its Storage lifetime (metadata remains)
    return version.status === 'available'
        && version.pdf_expires !== null && version.pdf_expires.getTime() <= Date.now()
}


export function version_debug_ref(version:Version|null):string{
    // Identifying string for a version (host + id + saved error-report id) — shown to users to
    // quote in a support request, and prefilled into the "Contact us" link's description
    const error_part = version?.error_id ? ` error:${version.error_id}` : ''
    return location.hostname + ' version:' + (version?.id ?? '') + error_part
}


export function version_contact_url(version:Version|null):string{
    // "Contact us" link with the version's debug ref prefilled as the message description
    return 'https://gracious.tech/contact?desc=' + encodeURIComponent(version_debug_ref(version))
}


export function has_cover_file(version:Version):boolean{
    // Whether the version publishes its cover as a cover.pdf of its own: it has one that isn't
    // bound into its doc.pdf's outer pages (see version_cover_bound_in)
    return !!version.blueprint.cover && !version_cover_bound_in(version)
}


export function content_pages(version:Version):number|null{
    // The version's page count less any bound-in cover's pages, the count a binding's page
    // limits are measured against (printing-services excludes the cover from them)
    return version.pages === null ? null : version.pages - version_bound_cover_pages(version)
}


export function cover_failed(version:Version):boolean{
    // Whether the version's interior is available but its wraparound cover failed to render —
    // the interior PDF can still be viewed/downloaded, the cover can't (and can be regenerated
    // on its own via regenerate_cover in version_compile.ts). A server render that was
    // abandoned counts as failed
    return version.status === 'available'
        && (version.cover_status === 'failed' || cover_stuck(version))
}


export function version_missing_bibles(version:Version):string[]{
    // Translations the version's frozen blueprint renders that fetch.bible no longer offers. Its
    // PDF can't be rebuilt without them, and swapping in another (as clean_blueprint() does for a
    // live design) would change the text of a document that has already been shared
    return version.blueprint.bibles.filter(id => !(id in content.translations))
}


export function version_retryable(version:Version):boolean{
    // Whether the current user may retry/regenerate this version (compile, expired PDF, or
    // cover-only). Firestore/Storage rules gate the underlying writes by the version's own
    // `owner` field, set at creation to whichever editor triggered that particular compile —
    // not by the parent design's editor_uids — so a co-editor who didn't own the original
    // compile can't retry it either, even though they can edit the design
    return version.owner === user.value?.uid
}


// --- Access ---------------------------------------------------------------------------------


function expected_url_failure(error:unknown):boolean{
    // Whether a failed PDF URL lookup is nothing to report: the object was already
    // lifecycle-deleted, or the request was aborted (Storage only raises 'canceled' on an XHR
    // abort, and the app never cancels these lookups, so it's the browser dropping the request
    // as the page unloads — nothing is left waiting for the URL, the same as errors.ts's is_abort)
    const code = (error as {code?:string}).code
    return code === 'storage/object-not-found' || code === 'storage/canceled'
}


export async function get_pdf_url(version:Version):Promise<string|null>{
    // Resolve a download URL for the version's PDF, or null if it isn't (or is no longer)
    // available — a null for an 'available' version means the PDF expired
    if (version.status !== 'available' || version_expired(version)){
        return null
    }
    try {
        return await getDownloadURL(storage_ref(firebase_storage, version.pdf_path))
    } catch (error){
        // Object already lifecycle-deleted despite pdf_expires (clock skew/manual deletion) is
        // expected and silent; anything else (transient network/Storage fault) degrades to "no
        // preview" too rather than throwing — callers await this unguarded inside a Vue watcher,
        // where an uncaught rejection would surface as an unhandled critical error report
        if (!expected_url_failure(error)){
            report_error('silent', error, {context: {version_id: version.id, stage: 'get_pdf_url'}})
        }
        return null
    }
}


export async function get_cover_pdf_url(version:Version):Promise<string|null>{
    // Resolve a download URL for the version's separate cover PDF (path derived from the id,
    // never read from the doc — same rule as the server's pdf_path convention). Null when the
    // version has no cover file, the cover render failed (cover_status), the version isn't
    // available, or the PDF expired (covers share doc.pdf's lifecycle — both under the same
    // versions/ prefix)
    if (!has_cover_file(version) || version.cover_status === 'failed'
            || version.cover_status === 'pending'
            || version.status !== 'available' || version_expired(version)){
        return null
    }
    try {
        return await getDownloadURL(
            storage_ref(firebase_storage, `versions/${version.id}/cover.pdf`))
    } catch (error){
        // Same silent-degrade rule as get_pdf_url above, and for the same reason (an unguarded
        // await in DisplayDesignVersion.vue's watcher)
        if (!expected_url_failure(error)){
            report_error('silent', error,
                {context: {version_id: version.id, stage: 'get_cover_pdf_url'}})
        }
        return null
    }
}


export function version_pdf_link(version:Version, which:'interior'|'cover'):string|undefined {
    // A link to one of the version's PDFs, for a plain `<a target=_blank>` rather than a tab
    // opened from script: in-app browsers (Facebook's, Instagram's) block or ignore
    // `window.open()`, but follow a real link. Built from the path with no getDownloadURL()
    // round-trip, since Storage rules allow anyone to `get` both PDFs. Undefined when there's
    // nothing to open (pending/failed/expired, or no cover), the same cases get_pdf_url and
    // get_cover_pdf_url return null for
    if (version.status !== 'available' || version_expired(version)){
        return undefined
    }
    if (which === 'interior'){
        return storage_public_url(version.pdf_path)
    }
    if (!has_cover_file(version) || version.cover_status === 'failed'
            || version.cover_status === 'pending'){
        return undefined
    }
    return storage_public_url(`versions/${version.id}/cover.pdf`)
}


export async function download_version_pdf(version:Version, which:'interior'|'cover')
        :Promise<void>{
    // Save one of the version's PDFs to disk. The stored objects have contentDisposition 'inline'
    // (so the preview iframe renders them) and live on a different origin, so the <a download>
    // attribute alone is ignored — fetch the bytes and hand the browser a same-origin blob URL
    const url = which === 'cover' ? await get_cover_pdf_url(version) : await get_pdf_url(version)
    if (!url){
        return
    }
    const blob = await (await fetch(url)).blob()
    const blob_url = URL.createObjectURL(blob)
    // Build a readable filename from the version title
    const base = (version.title || 'bible').replace(/[/\\?%*:|"<>]/g, '-').trim() || 'bible'
    const name = which === 'cover' ? `${base} (cover).pdf` : `${base}.pdf`
    // Trigger the download via a transient anchor, then release the blob URL
    const anchor = document.createElement('a')
    anchor.href = blob_url
    anchor.download = name
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    // Give the browser a beat to start the download before releasing the blob
    setTimeout(() => URL.revokeObjectURL(blob_url), 10000)
}


export async function delete_version(version:Version):Promise<void>{
    // Delete a version: its doc, its PDFs, and any frozen snapshot no sibling version still
    // needs. Server-mediated — clients can't delete Storage objects, and the parent design's
    // denormalized summary has to be repointed in the same breath so the /designs row never
    // describes a version that's gone (see handle_delete_version)
    await api<{ok:boolean}>('/api/delete_version', {version_id: version.id})
}


// --- Sharing --------------------------------------------------------------------------------


export async function fetch_shared_version(id:string):Promise<Version>{
    // Look up someone else's shared version directly — versions are publicly readable by id
    // (see firestore.rules), so the link itself is the whole capability, no token needed. Never
    // attempts to read the parent design doc, which stays gated to editors only
    const snap = await getDoc(doc(firestore, 'versions', id))
    if (!snap.exists()){
        throw new Error('not_found')
    }
    return version_from_doc(snap.id, snap.data())
}


export async function copy_version_to_new_design(id:string)
        :Promise<{design_id:string, version_id:string}>{
    // "Keep own copy": duplicate a shared version's design + PDF under the current user,
    // returning the new design and version ids once the new design is in the user's own list
    const result = await api<{design_id:string, version_id:string}>('/api/copy_version',
        {version_id: id})
    await until_listed(result.design_id)
    return result
}


export async function record_viewed(design_id:string, version_id:string, title:string)
        :Promise<void>{
    // Track that the user viewed someone else's design via a public version link, for the
    // /designs "Read access" section (they can copy it, not edit it)
    const uid = (await signed_in_user()).uid
    await setDoc(doc(firestore, 'users', uid, 'viewed', design_id), {
        design_id, title, last_version_id: version_id, last_viewed: serverTimestamp(),
    }, {merge: true})
}


export async function has_viewed_design(design_id:string):Promise<boolean>{
    // Whether the user has already viewed this design before — a direct targeted read rather
    // than relying on the reactive `viewed_designs` list (designs.ts), which may not have
    // synced yet this early (DialogViewedDesign.vue uses this to only show the "Someone shared
    // this document with you" prompt the first time, not on every repeat visit)
    // NOTE Auth can briefly have no user (e.g. in-app browsers dropping a persisted one), so
    //      wait for one rather than assuming `user` is set (see signed_in_user)
    const uid = (await signed_in_user()).uid
    const snap = await getDoc(doc(firestore, 'users', uid, 'viewed', design_id))
    return snap.exists()
}


export async function share_version(design_id:string, version_id:string)
        :Promise<'shared'|'copied'|'manual'>{
    // Share a version's public link, preferring the OS share sheet then the clipboard, only
    // falling back to a 'manual' result (caller shows a dialog to copy by hand) if neither
    // is available
    const url = `${location.origin}/designs/${design_id}/${version_id}`
    if (navigator.share){
        try {
            await navigator.share({url})
            return 'shared'
        } catch (error){
            // User cancelled -- they already saw the native share sheet, so nothing else to do
            if ((error as {name?:string}).name === 'AbortError'){
                return 'shared'
            }
        }
    }
    if (navigator.clipboard){
        try {
            await navigator.clipboard.writeText(url)
            return 'copied'
        } catch {
            // Fall through to manual dialog
        }
    }
    return 'manual'
}
