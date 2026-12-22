
<template lang='pug'>

//- Full-window overlay hosting the external cover editor (the bookcover widget). Deliberately
//- not a v-dialog: those teleport inside the width-capped .v-application, while this must
//- cover the whole viewport (the widget brings its own sidebar + preview)
div.cover_editor(v-if='state.cover_editor')
    //- The widget can paste a background image in, which a cross-origin frame may only do when
    //- this page delegates reading the clipboard to it
    //- Keyed by attempt, so Retry loads the widget afresh
    iframe(ref='frame' :key='attempt' :src='COVER_EDITOR_URL' :title='$t("dialog.cover.title")'
        allow='clipboard-read' @load='on_frame_load')
    //- Hides the widget until it has its init (else it shows its demo cover meanwhile), saying
    //- it's on its way, or that it failed to arrive
    div.overlay.loading(v-if='!loaded' :role='failed ? "alert" : "status"')
        template(v-if='failed')
            div {{ $t("dialog.cover.load_failed") }}
            div.actions
                v-btn(@click='state.cover_editor = false' variant='text')
                    | {{ $t("common.close") }}
                v-btn(@click='retry' color='primary' variant='flat')
                    | {{ $t("common.try_again") }}
        template(v-else)
            v-progress-circular(indeterminate color='primary')
            div {{ $t("dialog.cover.loading") }}
    //- Escape hatch for a wedged/failed iframe only — normal exits are the widget's own
    //- Finished/Cancel buttons
    v-btn.close(v-if='!loaded' @click='state.cover_editor = false' icon variant='text'
            size='small' v-tooltip:left='$t("common.close")')
        AppIcon(name='close')
    //- Covers the widget while its result is stored (uploads can take a while), so the wait
    //- reads as progress and the widget can't be used to start another save meanwhile
    div.overlay.saving(v-if='saving' role='status')
        v-progress-circular(indeterminate color='primary')
        div {{ $t("dialog.cover.saving") }}

</template>


<script lang='ts' setup>

import {ref, toRaw, watch} from 'vue'
import {useI18n} from '@/services/i18n'

import AppIcon from '@/comp/global/AppIcon.vue'
import {blue, state, page_count_guess, report_failure} from '@/services/state'
import {COVER_EDITOR_URL, COVER_EDITOR_ORIGIN, default_cover_preset, load_cover_bg,
    load_bg_suggestion, upload_cover_bg, hash_bytes, cover_font_families} from '@/services/cover'
import {custom_fonts, add_design_fonts} from '@/services/custom_fonts'
import {current_design_id} from '@/services/designs'
import {request_reconcile} from '@/services/design_assets'
import {cover_bg_suggestions} from '@/services/asset_suggestions'
import {report_error} from '@/services/errors'
import {ensure_page_estimate} from '@/services/page_estimate'
import {collection_cover_image, collection_image_id, cover_image_large, fetch_image_credits}
    from '@/services/stories'
import {IMAGE_CHOOSER_URL, collection_image_ids, design_reference, image_chooser_config}
    from '@/services/image_chooser'
import {ensure_server_estimate} from '@/services/server_preview'
import {compiles_on_server} from '@/services/compile_mode'
import {content} from '@/services/content'
import {hidden_image_tags} from '@/services/images_of_god'
import {cover_form_for_render, get_cover_title, get_cover_title_from_form,
    is_known_builtin_background, cover_typst_substitutions} from 'paper-bible-typst'

import type {EmbedFormState} from 'bookcover-core'
import type {BgCollection, InitMessage, HostMessage, WidgetMessage} from 'bookcover-web'
import type {CoverBgSuggestion} from '@/services/asset_suggestions'
import type {CoverBgImage, CoverConfig} from '@/services/types'


const {t, locale} = useI18n()


// An uncaught error inside the widget, relayed so it lands in this app's error reports (the
// iframe is cross-origin, so its errors never reach this window's own listeners). `message`
// carries the stack too; `build` is the widget's own commit, from the bookcover repo
type WidgetErrorMessage = Extract<WidgetMessage, {type:'error'}>

// What a message that carries an image can say of its largest copy (bookcover-web's BgImageLarge).
// TODO Drop once the installed bookcover-web's own message types have it
interface WithLargeCopy {
    bg_image_large?:{url:string, longest_side?:number}
}

// Longest relayed widget error kept (the server caps whole reports at 16k anyway)
const MAX_WIDGET_ERROR_CHARS = 8000


// The widget iframe (only rendered while the overlay is open)
const frame = ref<HTMLIFrameElement|null>(null)

// Whether the widget has been sent its init (hides the loading overlay and fallback close button)
const loaded = ref(false)

// Whether the widget failed to load or be initialised (the overlay offers Retry instead)
const failed = ref(false)

// Which load of the widget this is, bumped by Retry to remount the iframe and so that an init
// still underway for an earlier load can't mark a later one loaded
const attempt = ref(0)

// Whether this load's widget has said 'ready', i.e. its code is running
let ready = false

// Pending failure check for the current load, if any
let load_timer:ReturnType<typeof setTimeout>|undefined

// The widget posts 'ready' as its code starts, before its frame's load event, so a frame that
// finishes loading without it has an error page (offline, a failed deploy). A little grace
// allows for the two events arriving out of order
const READY_GRACE_MS = 3 * 1000

// Longest wait for 'ready' when the frame hasn't even finished loading (a hung connection).
// The overlay still recovers if the widget turns up later
const READY_TIMEOUT_MS = 30 * 1000

// Whether the widget's 'finished' result is being stored (closing the overlay once it is)
const saving = ref(false)

// The backgrounds this app has handed the widget as bytes, by content hash: the stored one sent
// with the init, and any picked from the image collection since. The widget returns bytes
// unchanged, so handle_finished() can recognise them and store what they are (an upload kept at
// its path rather than re-uploaded, a collection image kept as a credited reference) instead of
// uploading them as new. Only bytes need tracking — a builtin travels as its id alone
let known_bgs = new Map<string, CoverBgImage>()

// The background suggestions sent with the last init, keyed by the id the widget echoes back
// when the user picks one. Resolution is answered from this snapshot rather than the live
// computed, so the widget can only ever ask for an image it was actually offered, and a design
// list that changes while the editor is open can't retarget a request already in flight
let sent_bg_suggestions = new Map<string, CoverBgSuggestion>()

// The page-count estimate the spine width is sized from, started as the overlay opens so it
// compiles while the widget loads (on mobile, where no live preview keeps it current)
let estimate_ready:Promise<void> = Promise.resolve()

// Most the editor waits for a server's estimate before opening on the guess it has, since the
// server takes longer than the widget does to load (its estimate still lands for the next open)
const SERVER_ESTIMATE_WAIT_MS = 20 * 1000


// Answer the widget's 'ready' with the full init message: a complete form preset (stored
// cover, or first-open defaults), the bg image / custom fonts binaries beside it, and the
// embed flags (size UI hidden — the blueprint drives dimensions; Finished/Cancel mode)
const send_init = async () => {
    const frame_window = frame.value?.contentWindow
    if (!frame_window){
        return
    }
    // Only the load this init was started for may be marked loaded (or failed) by it
    const this_attempt = attempt.value
    try {
        await post_init(frame_window)
        if (attempt.value === this_attempt){
            loaded.value = true
        }
    } catch (error){
        if (attempt.value === this_attempt){
            fail_load('init', error)
        }
    }
}


// Build the init message and post it to the widget
const post_init = async (frame_window:Window):Promise<void> => {
    // Preset from the stored cover form (with the blueprint's current size fields and the
    // estimated page count overlaid) or the defaults for a brand new cover (book title, book
    // icon, credit blurb)
    await estimate_ready
    const cover = blue.cover
    const preset = cover
        ? cover_form_for_render(cover, blue, page_count_guess())
        : default_cover_preset(blue)

    // Restore the stored background beside the pure-JSON preset: a builtin by its id alone
    // (the widget loads its own copy, so nothing is downloaded here), an upload or collection
    // image as a File whose hash is remembered for handle_finished's byte-identity check, so a
    // collection image the user leaves alone stays a reference (and keeps its credit). A
    // collection image goes as its smaller copy, since the editor only previews it
    let bg_image:File|null = null
    let bg_image_large:WithLargeCopy['bg_image_large']
    let bg_image_builtin:string|null = null
    known_bgs = new Map()
    if (cover?.bg_image?.kind === 'builtin'){
        bg_image_builtin = cover.bg_image.id
    } else if (cover?.bg_image){
        const image = await load_cover_bg(cover, 'preview')
        if (image){
            bg_image = new File([image.data as BlobPart], 'background', {type: image.type})
            known_bgs.set(cover.bg_image.kind === 'custom' ? cover.bg_image.hash
                : await hash_bytes(image.data), cover.bg_image)
            bg_image_large = cover_image_large(cover.bg_image) ?? undefined
        }
    }

    // Backgrounds the user's other covers already use, offered in the widget's own picker.
    // Only the thumbnail url crosses over now — the bytes are fetched on demand, so a
    // candidate nobody clicks is never downloaded. The id is this side's Storage path, opaque
    // to the widget, which echoes it back verbatim to ask for the bytes
    const suggestions = cover_bg_suggestions.value
    sent_bg_suggestions = new Map(suggestions.map(item => [item.path, item]))

    const message:InitMessage & WithLargeCopy = {
        type: 'init',
        // JSON round-trip so no Vue reactive proxies reach structured clone
        preset: JSON.parse(JSON.stringify(preset)) as Partial<EmbedFormState>,
        bg_image,
        ...(bg_image_large ? {bg_image_large} : {}),
        bg_image_builtin,
        // The user's whole font library, so cover fonts match what the book can use
        custom_fonts: [...toRaw(custom_fonts)],
        finished_mode: true,
        hide_size_section: true,
        bg_suggestions: suggestions.map(({path, url, label}) => ({id: path, url, label})),
        // Where the widget's "Bible" tab starts, and that this app supplies its images
        bg_collection: collection_chooser_config(),
        // Our UI locale, a browser tag the widget matches against its own catalogs the way it
        // would the browser's (English for one it lacks)
        locale: locale.value,
        // The copyright statement for the widget's preview to show in place of the
        // AUTO-COPYRIGHT marker, as our own renders do (always sent, since the user can type the
        // marker in while editing). A version's link doesn't exist until it's built, so the
        // link + QR code point at the design, as in our previews (see page_estimate.ts)
        typst_substitutions: cover_typst_substitutions(toRaw(blue), content.translations,
            `https://paper.bible/designs/${current_design_id.value}`),
    }
    frame_window.postMessage(message, COVER_EDITOR_ORIGIN)
}


// Show the overlay's failure message and report why, once per load. Critical, since the user
// is told the editor couldn't open
const fail_load = (stage:'no_ready'|'timeout'|'init', error?:unknown):void => {
    clearTimeout(load_timer)
    if (failed.value){
        return
    }
    failed.value = true
    report_error('silent', error ?? new Error('Cover editor did not load'), {critical: true,
        context: {stage: `cover_load_${stage}`, online: String(navigator.onLine)}})
}


// The frame finished loading; without a 'ready' by then (give or take) it holds no widget
const on_frame_load = ():void => {
    if (!state.cover_editor || ready || loaded.value){
        return
    }
    clearTimeout(load_timer)
    load_timer = setTimeout(() => {
        if (!ready){
            fail_load('no_ready')
        }
    }, READY_GRACE_MS)
}


// Start a fresh load of the widget: reset its state and give it until the timeout to say 'ready'
const start_load = ():void => {
    clearTimeout(load_timer)
    ready = false
    loaded.value = false
    failed.value = false
    load_timer = setTimeout(() => fail_load('timeout'), READY_TIMEOUT_MS)
}


// Load the widget again after a failure, remounting its frame
const retry = ():void => {
    attempt.value += 1
    start_load()
}


// Hand over the bytes behind a background suggestion the user picked. Only ids from the list
// actually sent are resolvable, so a message from the iframe can't make the app read an
// arbitrary Storage path. A null reply means "this one failed": the widget clears the tile's
// pending state and leaves the current background alone, so every failure here can just say so
// rather than needing its own UI. The bytes are handed back unchanged at Finished and land in
// this design's own prefix like any upload — each design owns its copy
const handle_bg_suggestion = async (id:string):Promise<void> => {
    const frame_window = frame.value?.contentWindow
    if (!frame_window){
        return
    }
    let bg_image:File|null = null
    const suggestion = sent_bg_suggestions.get(id)
    if (suggestion){
        try {
            bg_image = await load_bg_suggestion(suggestion.path)
        } catch (error){
            report_error('silent', error, {context: {stage: 'bg_suggestion'}})
        }
    }
    const message:HostMessage = {type: 'bg_suggestion_resolved', id, bg_image}
    frame_window.postMessage(message, COVER_EDITOR_ORIGIN)
}


// Settings for the widget's "Bible" tab (see BgCollection): our chooser (a local one in
// development), searching the design's passage, with the stored cover's collection image
// highlighted. Sending them also has the widget ask this app for each image clicked there, so a
// chosen one keeps its credit (see handle_bg_collection)
const collection_chooser_config = ():BgCollection => {
    const stored = blue.cover?.bg_image
    const config = image_chooser_config(design_reference(blue.content),
        stored?.kind === 'url' ? collection_image_id(stored.url) : null)
    const hide_tags = hidden_image_tags()
    return {url: IMAGE_CHOOSER_URL,
        ...(config.passage ? {passage: config.passage} : {}), current: config.current ?? null,
        ...(hide_tags.length ? {hide_tags} : {})}
}


// Hand the widget an image the user clicked in its "Bible" tab, remembering its bytes' hash
// so that when the widget returns them they're stored as this credited collection image (see
// known_bgs). The ids come from the chooser through the widget, so they're checked before any
// URL is built from them. The smaller copy is sent, quick to load for trying one after another,
// with where the largest is for the widget to judge its print resolution by.
// Every request is answered, null when it failed (the widget then leaves the background alone)
const handle_bg_collection = async (collection_id:unknown, image_id:unknown):Promise<void> => {
    const frame_window = frame.value?.contentWindow
    if (!frame_window || typeof collection_id !== 'string' || typeof image_id !== 'string'){
        return
    }
    let bg_image:File|null = null
    let bg_image_large:WithLargeCopy['bg_image_large']
    const choice = collection_image_ids(collection_id, image_id)
    if (choice){
        try {
            const bg = collection_cover_image(choice.collection, choice.image_id,
                await fetch_image_credits())
            const image = await load_cover_bg({bg_image: bg} as CoverConfig, 'preview')
            if (!image){
                throw new Error('Collection image had no bytes')
            }
            known_bgs.set(await hash_bytes(image.data), bg)
            bg_image = new File([image.data as BlobPart], `${choice.image_id}.jpg`,
                {type: image.type})
            bg_image_large = cover_image_large(bg) ?? undefined
        } catch (error){
            report_error('silent', error, {context: {stage: 'cover_bg_collection'}})
        }
    }
    const message:HostMessage & WithLargeCopy = {type: 'bg_collection_resolved', collection_id,
        image_id, bg_image, ...(bg_image_large ? {bg_image_large} : {})}
    frame_window.postMessage(message, COVER_EDITOR_ORIGIN)
}


// Persist the widget's final state onto the design: merge any widget-uploaded fonts into the
// user's library, upload the bg image if its content changed, then store the cover config on
// the blueprint (designs.ts autosaves it and bumps save_token like any other edit)
const handle_finished = async (
    message:Extract<WidgetMessage, {type:'finished'}>,
):Promise<void> => {
    // Whether anything the design previously referenced was superseded here, so the server can
    // be asked to reclaim it once the new blueprint has been written
    let replaced_asset = false
    saving.value = true
    try {
        // Fonts uploaded inside the widget join the design's own font set, so the book's
        // pickers offer them too.
        // NOTE Must stay ahead of cover_font_families() below, which keeps only the families
        // the design actually has — a font added after that call would be dropped from the
        // cover it was just chosen for
        if (message.custom_fonts.length){
            await add_design_fonts(current_design_id.value!, message.custom_fonts)
        }

        // Resolve the bg image's identity. A builtin arrives as its id alone (bg_image is null)
        // and is stored as a reference, since it's already durably hosted in the public assets
        // bucket. The id is untrusted (the widget is a separate origin), so it must name a
        // background bookcover actually ships; with no bytes to fall back on, a failed check
        // keeps the cover's existing background rather than clearing it. An upload is
        // content-addressed, and re-uploading is skipped when the bytes came back unchanged, so
        // merely opening and closing the editor never mints a new Storage path
        let bg_image:CoverConfig['bg_image'] = null
        if (message.bg_image_builtin){
            if (is_known_builtin_background(message.bg_image_builtin)){
                bg_image = {kind: 'builtin', id: message.bg_image_builtin}
                replaced_asset = blue.cover?.bg_image?.kind === 'custom'
            } else {
                bg_image = blue.cover?.bg_image ?? null
                report_error('silent', new Error('Unknown builtin background from cover widget'),
                    {context: {bg_image_builtin: message.bg_image_builtin}})
            }
        } else if (message.bg_image){
            const bytes = new Uint8Array(await message.bg_image.arrayBuffer())
            const hash = await hash_bytes(bytes)
            const known = known_bgs.get(hash)
            if (known){
                bg_image = known
                replaced_asset = known !== blue.cover?.bg_image
                    && blue.cover?.bg_image?.kind === 'custom'
            } else {
                const {path, hash: new_hash} = await upload_cover_bg(
                    current_design_id.value!, bytes, message.bg_image.type)
                bg_image = {kind: 'custom', path, hash: new_hash}
                replaced_asset = !!blue.cover?.bg_image
            }
        } else {
            replaced_asset = blue.cover?.bg_image?.kind === 'custom'
        }

        const form = message.data as unknown as Record<string, unknown>
        // Editing any of the cover's title lines here makes the title the user's own, so it
        // stops following later renames of the design. An unchanged title leaves the flag as it
        // was — merely opening and saving the editor shouldn't detach it
        const title_custom = blue.cover?.title_custom
            || get_cover_title_from_form(form) !== get_cover_title(blue.cover)
        blue.cover = {form, bg_image, font_families: cover_font_families(form), title_custom}
        if (replaced_asset && current_design_id.value){
            request_reconcile(current_design_id.value)
        }
    } catch (error){
        report_failure(error, t("dialog.cover.save_failed"))
    }
    state.cover_editor = false
}


// Report an error the widget relayed. Silent like any uncaught error, and tagged so triage
// knows it belongs to the bookcover repo: its stack can't be symbolicated from this app's
// sourcemaps, nor its fix pinned to one of this repo's commits (see errors/store.ts)
const report_widget_error = (message:WidgetErrorMessage):void => {
    if (typeof message.message !== 'string'){
        return
    }
    const build = typeof message.build === 'string' && /^[A-Za-z0-9-]{1,50}$/.test(message.build)
        ? message.build : 'unknown'

    // The widget sends "<Type>: <message>\n\n<stack>[\n\n<where>]". The server fingerprints a
    // report's first three lines, so the stack paragraph gets a label line: otherwise its first
    // frame would be line 3, and its minified function names would split one bug into a new
    // fingerprint on every widget deploy
    const text = message.message.slice(0, MAX_WIDGET_ERROR_CHARS)
    const split = text.indexOf('\n\n')
    const formatted = split === -1 ? text
        : `${text.slice(0, split)}\n\nWidget stack:\n${text.slice(split + 2)}`
    report_error('silent', `Cover widget: ${formatted}`,
        {context: {source: 'cover_widget', widget_build: build}})
}


// Handle widget messages — only from the expected origin AND our own iframe (the widget
// itself doesn't validate parents, so this check is the security boundary)
const on_message = (event:MessageEvent) => {
    if (event.origin !== COVER_EDITOR_ORIGIN || !frame.value
            || event.source !== frame.value.contentWindow){
        return
    }
    const message = event.data as WidgetMessage
    if (message.type === 'ready'){
        // A widget that turns up after being given up on still gets its init
        ready = true
        clearTimeout(load_timer)
        failed.value = false
        void send_init()
    } else if (message.type === 'cancelled'){
        // The widget confirmed discarding any edits itself
        state.cover_editor = false
    } else if (message.type === 'finished'){
        void handle_finished(message)
    } else if (message.type === 'bg_suggestion_selected'){
        void handle_bg_suggestion(message.id)
    } else if (message.type === 'bg_collection_selected'){
        void handle_bg_collection(message.collection_id, message.image_id)
    } else if (message.type === 'error'){
        report_widget_error(message)
    }
    // 'data' messages are ignored — 'finished' carries the complete authoritative state
}


// Listen while the overlay is open (fresh handshake per open)
watch(() => state.cover_editor, open => {
    if (open){
        start_load()
        saving.value = false
        // A device that compiles on the server asks it, once, when the estimate is stale
        estimate_ready = compiles_on_server()
            ? ensure_server_estimate(SERVER_ESTIMATE_WAIT_MS) : ensure_page_estimate()
        window.addEventListener('message', on_message)
    } else {
        clearTimeout(load_timer)
        window.removeEventListener('message', on_message)
    }
})

</script>


<style lang='sss' scoped>

.cover_editor
    position: fixed
    inset: 0
    z-index: 3000
    background-color: #fff
    box-sizing: border-box

    // On desktop leave a gap around the iframe and blur the app behind it, so opening the
    // widget reads as a panel over the app rather than a full navigation away from it (mobile
    // has no room to spare so stays edge-to-edge)
    @media (min-width: 901px)
        padding: 24px
        background-color: rgba(0, 0, 0, 0.4)
        backdrop-filter: blur(6px)

    iframe
        display: block
        width: 100%
        height: 100%
        border: none
        @media (min-width: 901px)
            border-radius: 8px
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3)

    // Laid over the iframe exactly, with its status centred
    .overlay
        position: absolute
        inset: 0
        display: flex
        flex-direction: column
        align-items: center
        justify-content: center
        gap: 16px
        padding: 24px
        text-align: center
        font-size: 18px
        @media (min-width: 901px)
            inset: 24px
            border-radius: 8px

    // Opaque, as nothing of the widget is worth seeing until it has its init
    .loading
        background-color: #fff

        .actions
            display: flex
            gap: 8px

    // Blocks the widget at once but only fades in after a moment, so the usual near-instant
    // save doesn't flash
    .saving
        background-color: rgba(255, 255, 255, 0.8)
        animation: saving_appear 0.2s 0.3s both

    // Follows the loading overlay in the template, so it stays clickable above it
    .close
        position: absolute
        top: 12px
        right: 12px
        @media (min-width: 901px)
            top: 36px
            right: 36px

@keyframes saving_appear
    from
        opacity: 0
    to
        opacity: 1

</style>
