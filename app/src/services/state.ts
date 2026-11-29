
import {reactive, ref, computed} from 'vue'

import {doc_has_copyright} from 'paper-bible-typst'

import {content} from '@/services/content'
import {collect_passage_books} from '@/services/blueprints'
import {translate} from '@/services/i18n'
import {report_error} from '@/services/errors'
import {read_stored, write_stored} from '@/services/stored'
import {ApiOfflineError, ApiSessionError} from '@/services/api'

import type {PmDoc} from 'paper-bible-typst'
import type {Blueprint, TextDir, Version} from '@/services/types'
import type {WizardStep} from '@/services/new_design'


// General state
export const state = reactive({
    // Whether to welcome the visitor with the splash — set by init_designs() for a brand new
    // visitor (no designs and never welcomed), cleared by DisplaySplash.vue's "Get Started" button.
    // AppRoot.vue only shows it on the designs list, so a linked page is read first
    splash: false,
    advanced: false,
    editor: null as null|{component:string, props:Record<string, unknown>},
    // A version link the user arrived on for a design they can't edit (shows the read-only
    // "Someone shared this document with you" prompt until confirmed) — set by ViewDesign.vue
    // when a deep-linked design id isn't in the local `designs` list
    viewed_version: null as null|{design_id:string, version_id:string},
    // Whether the user confirmed past the viewed_version prompt (DialogViewedDesign's "View"
    // button) — reveals the regular (read-only) version view; reset whenever viewed_version
    // changes (see DialogViewedDesign.vue)
    viewed_confirmed: false,
    // An edit invite the user followed a link for, awaiting Accept/Ignore before becoming an
    // editor (DialogAcceptInvite handles the prompt) — set by ViewDesignInvite.vue, cleared once
    // resolved either way
    design_invite: null as null|{design_id:string, token:string},
    // Set when the user explicitly chose to keep editing a design that already matches its
    // latest rendered version (the "Edit" button/action) — read by both ViewDesign.vue (which
    // component to show) and AppRoot.vue (which sidebar preview to show), reset whenever the
    // open design changes
    forced_editor: false,
    // Whether the embedded cover editor (bookcover widget iframe) is open as a full-window
    // overlay — set by OptionsCover, rendered by DialogCoverEditor (mounted in AppRoot)
    cover_editor: false,
    // Whether the new-design wizard dialog is open — set by AppNavbar's "New" button (and the
    // examples list), rendered by DialogNewDesign (mounted in AppRoot)
    new_design: false,
    // Whether the "reduce the page count" suggestions dialog is open — set by any page-limit
    // warning (OptionsPaper's binding estimate box, DesignVersionsList's post-compile binding /
    // booklet-sheet alerts), rendered by DialogPageSuggestions (mounted in AppRoot)
    page_suggestions: false,
    // Whether the account dialog is open — set by the header's account button and by any flow
    // that needs a guest to sign in first (e.g. inviting an editor), rendered by DialogAccount
    account: false,
    // Whether the settings dialog is open — set by the header's menu, rendered by DialogSettings
    // (mounted in AppRoot)
    settings: false,
    // Whether the language picker is open — set by the settings dialog, rendered by
    // DialogLanguage (mounted in AppRoot)
    language: false,
    // The version whose "How to print" guidance is being shown (null = hidden) — set by the
    // "How to print" buttons in the version preview toolbar (DisplayDesignVersion) and the
    // mobile action row (DesignVersionsList), rendered by DialogHowToPrint (in AppRoot).
    // Carries the whole version (not just a flag) so the guidance can match its printing
    // service and its walkthrough can offer interior/cover PDF downloads
    how_to_print: null as null|Version,
    // The version whose Lulu printing cost is being estimated (null = hidden) — set by the
    // "Estimate cost" buttons that sit beside "How to print" whenever the version is bound for
    // Lulu, rendered by DialogEstimateCost (in AppRoot). Carries the whole version since the
    // quote needs both its blueprint (which Lulu product it is) and its page count
    estimate_cost: null as null|Version,
    // Reopens DialogNewDesign in "edit" mode, seeded from the open design's wizard_draft and
    // landing on the given step — set by ViewDesignSimple's Type row (the one wizard step whose
    // change can invalidate another step, so it needs the full stepper's cross-step validation
    // rather than the single-step EditorWizardStep sidebar editor)
    wizard_edit: null as null|{step:WizardStep},
    // Whether a phone's full-screen preview of the open design is showing (see
    // DialogPhonePreview.vue) — opened by BtnGenerate in place of building straight away
    phone_preview: false,
    // Message for a brief snackbar toast (e.g. link copied confirmation), null when hidden
    toast: null as string|null,
    // Pending confirm-dialog request, rendered by DialogConfirm — null hides it (see confirm_dialog())
    confirm: null as null|{message:string, resolve:(confirmed:boolean) => void},
    // Pending prompt-dialog request, rendered by DialogPrompt — null hides it (see prompt_dialog()).
    // `confirm_label` renames the confirm button (null = "OK") and `confirm_color` recolours it
    // (null = "primary"); `require` is an exact answer the user must type before that button
    // enables, for a destructive action that wants more than a click (null = anything, including
    // nothing, is accepted)
    prompt: null as null|{message:string, value:string, confirm_label:string|null,
        confirm_color:string|null, require:string|null,
        resolve:(value:string|null) => void},
    // Pending alert-dialog request, rendered by DialogAlert — null hides it (see alert_dialog()).
    // `action` is an optional extra button label (e.g. "Try again"), resolve(true) when it's
    // clicked and resolve(false) on plain dismissal; `contact_url` optionally adds a "Contact
    // us" link button
    alert: null as null|{message:string, action:string|null, contact_url:string|null,
        info:boolean, resolve:(did_action:boolean) => void},
    // Pending "review before printing" warning, rendered by DialogPrintServiceWarning — null
    // hides it (see print_service_warning_dialog()). Unlike the other dialogs above this one
    // has no cancel path: it's persistent and only resolves once the required checkbox is
    // ticked. BtnGenerate.vue shows it once the account's first version has a PDF to review
    print_service_warning: null as null|{resolve:() => void},
})


// Problems that stop the app doing its core job until they're fixed, shown as a persistent
// banner in AppRoot. Errors are otherwise never shown as such: one the user caused is told to
// them where they acted (report_failure()), and the rest are only reported, since whether an
// error affected anyone can't be told from the error itself
export const health = reactive({
    // Edits to the open design aren't reaching Firestore: 'offline' while a write has gone
    // unacknowledged for a while (Firestore keeps it queued and lands it on reconnect, but only
    // while this tab stays open), 'failed' once a write was refused or the design's listener
    // died (see designs.ts)
    saving: null as null|'offline'|'failed',
    // The in-browser Typst engine couldn't start, so nothing can be previewed or generated in this
    // browser — a problem only while the device isn't compiling on the server instead
    engine_failed: false,
})


// Show a brief snackbar toast with the given message (auto-dismissed by AppRoot's v-snackbar)
export function show_toast(message:string):void{
    state.toast = message
}


// Tell the user something they just did didn't happen, and report why. Reported as critical,
// since unlike an uncaught error this one is known to have reached the user. Losing the
// connection gets its own message (and isn't critical), as that's the one cause the user can do
// something about: an API call that never reached the server, or a Storage transfer the SDK gave
// up on after retrying it for minutes
export function report_failure(error:unknown, message:string):void{
    const offline = error instanceof ApiOfflineError
        || (error as {code?:unknown}|null)?.code === 'storage/retry-limit-exceeded'
    report_error('silent', error, {critical: !offline})
    show_toast(offline ? translate('common.offline') : message)
}


// localStorage key recording that the welcome splash has been shown in this browser
// NOTE Deliberately per-browser rather than per-account: the splash introduces the app to a
// person, and signing out mints a new uid, so account-scoped storage could never stop it
// reappearing for someone who has been using the app for months
const WELCOME_SEEN_KEY = 'welcome_seen'


// Whether this browser has already been shown the welcome splash
export function welcome_seen():boolean{
    return read_stored(WELCOME_SEEN_KEY) === 'true'
}


// Remember the welcome splash has been shown, so it doesn't reappear on the next load
export function set_welcome_seen():void{
    write_stored(WELCOME_SEEN_KEY, 'true')
}


// Ask the user to confirm an action via a Vuetify dialog (replaces the browser's native confirm())
export function confirm_dialog(message:string):Promise<boolean>{
    return new Promise(resolve => {
        state.confirm = {message, resolve}
    })
}


// Ask the user for text input via a Vuetify dialog (replaces the browser's native prompt()).
// `confirm_label` renames the confirm button to name the action it performs and `confirm_color`
// recolours it (e.g. 'error' for a destructive one); `require` makes the user type an exact answer
// (compared trimmed and case-insensitively) before it enables, so a destructive action can't be
// reached by a mis-tap — the dialog resolves with a value only when that answer matched, so
// callers never see a half-confirmed one
export function prompt_dialog(message:string, initial='',
        {confirm_label, confirm_color, require}:
            {confirm_label?:string, confirm_color?:string, require?:string} = {})
        :Promise<string|null>{
    return new Promise(resolve => {
        state.prompt = {message, value: initial, confirm_label: confirm_label ?? null,
            confirm_color: confirm_color ?? null, require: require ?? null, resolve}
    })
}


// Show the user a dismissable message via a Vuetify dialog (replaces the browser's native alert()).
// `action` adds a second button (e.g. "Try again") — resolves true when it's clicked, false when
// the dialog is merely dismissed; `contact_url` adds a "Contact us" link button. Alerts are
// warnings (red) unless `info`, for news that's nothing to worry about
export function alert_dialog(message:string, {action, contact_url, info}:
        {action?:string, contact_url?:string, info?:boolean} = {}):Promise<boolean>{
    return new Promise(resolve => {
        state.alert = {message, action: action ?? null, contact_url: contact_url ?? null,
            info: info ?? false, resolve}
    })
}


// Run a server-mediated action (delete, duplicate, ...), offering a retry if it fails and
// returning whether it eventually succeeded. These can't be done optimistically — clients have no
// delete permission on any prefix, so the work only exists once the server says so — which means
// a failure has to be told to the user rather than leaving the UI looking like it happened.
// A failure the user gives up on is still reported, silently, since it may be a real bug
export async function run_with_retry(action:() => Promise<unknown>, failure_msg:string)
        :Promise<boolean>{
    for (;;){
        try {
            await action()
            return true
        } catch (error){
            // A dead session can't be retried — the stored credentials are gone, so the page has
            // to be reloaded to sign in again (anonymously, for a guest)
            if (error instanceof ApiSessionError){
                report_error('silent', error)
                if (await alert_dialog(translate('common.session_expired'),
                        {action: translate('common.reload')})){
                    self.location.reload()
                }
                return false
            }
            // Losing the connection isn't a fault worth showing the generic failure for
            const message = error instanceof ApiOfflineError ? translate('common.offline')
                : failure_msg
            if (!await alert_dialog(message, {action: translate('common.try_again')})){
                report_error('silent', error)
                return false
            }
        }
    }
}


// Show the one-time "review before printing" warning via a Vuetify dialog — resolves once the
// user ticks the required checkbox and dismisses (no cancel path)
export function print_service_warning_dialog():Promise<void>{
    return new Promise(resolve => {
        state.print_service_warning = {resolve}
    })
}


// Open design's blueprint
// NOTE This will actually get init'd once content.collection is available
export const blue = reactive({} as unknown as Blueprint)


// Estimated page count of the full document, refreshed by DisplayPreview after every preview
// compile (exact when the preview wasn't truncated). Page count is a property of the compiled
// interior, never a user setting — versions use the actual count at creation time, while
// anything needed sooner (preview cover spine, binding validity) works from this guess
export const estimated_pages = ref<number|null>(null)


// A plausible book size, for when there's nothing better to guess a page count from
export const DEFAULT_PAGE_GUESS = 300


// The current page-count guess, falling back to a plausible book size before the first
// preview compile has produced an estimate
export function page_count_guess():number{
    return estimated_pages.value ?? DEFAULT_PAGE_GUESS
}


// Whether an interior custom page carries a copyright statement
export const has_interior_copyright = computed(() => {
    return blue.content.some(
        item => item.type === 'custom' && doc_has_copyright(item.doc))
})


// Whether the design carries a copyright statement anywhere — an interior custom page or the
// cover's rear blurb (new covers seed the AUTO-COPYRIGHT marker there by default)
export const has_copyright = computed(() => {
    if (doc_has_copyright(blue.cover?.form['blurb'] as PmDoc | undefined)){
        return true
    }
    return has_interior_copyright.value
})


// Whether current content options require attribution
export const requires_copyright = computed(() => {
    if (blue.notes){
        return true  // TODO Parse restrictions from collection (might have PD ones in future)
    }
    return collect_passage_books(blue.content).length > 0
        && blue.bibles.some(item =>
            !content.translations[item]?.licenses.find(l => !l.restrictions.forbid_attributionless))
})


// The open design's text direction: its primary translation's, as fetch.bible declares it — what
// custom text inherits when it has no letters of its own to go by (see resolve_prose_dir)
export const doc_dir = computed(():TextDir => {
    return content.translations[blue.bibles[0] ?? '']?.direction ?? 'ltr'
})


// Whether any selected translation supports words-of-Jesus markup (red letters)
export const supports_wj = computed(() => {
    return blue.bibles.some(bible => content.wj_markup[bible])
})
