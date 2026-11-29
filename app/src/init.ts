
// MUST come first
import '@/services/errors.sss'
import '@/services/errors'

// Polyfills
import 'core-js/actual/array/at'  // Used by Vuetify
import 'core-js/actual/object/has-own'  // Used by Vuetify?
import 'core-js/actual/array/to-sorted'  // Used by Vuetify's list filtering (Safari < 16)

// Embed global styles
import '@fontsource-variable/roboto'  // Vuetify's UI font (see --v-font-body in styles.sss)
import './styles.sss'
import 'vuetify/styles'

import {createApp, defineAsyncComponent, watch} from 'vue'
import {createVuetify} from 'vuetify'
import {FetchNetworkError} from '@gracious.tech/fetch-client'
import {md3} from 'vuetify/blueprints'
import CheckboxBlank from '@material-symbols/svg-400/rounded/check_box_outline_blank.svg'
import Checkbox from '@material-symbols/svg-400/rounded/check_box.svg'
import RadioChecked from '@material-symbols/svg-400/rounded/radio_button_checked.svg'
import RadioUnchecked from '@material-symbols/svg-400/rounded/radio_button_unchecked.svg'
import ExpandMore from '@material-symbols/svg-400/rounded/expand_more.svg'
import Check from '@material-symbols/svg-400/rounded/check.svg'
import Warning from '@material-symbols/svg-400/rounded/warning-fill.svg'
import Info from '@material-symbols/svg-400/rounded/info-fill.svg'
import ErrorIcon from '@material-symbols/svg-400/rounded/error-fill.svg'
import CheckCircle from '@material-symbols/svg-400/rounded/check_circle-fill.svg'
import Close from '@material-symbols/svg-400/rounded/close.svg'

import AppIcon from './comp/global/AppIcon.vue'
import AppColor from './comp/global/AppColor.vue'
import AppFontSelect from './comp/global/AppFontSelect.vue'
import AppOptionToggle from './comp/global/AppOptionToggle.vue'
import AppSentence from './comp/global/AppSentence.vue'
import AppRoot from './comp/AppRoot.vue'
import {i18n, load_locale, translate, initial_locale, locale, locale_dir, vuetify_messages, LOCALES,
    SOURCE_LOCALE} from '@/services/i18n'
import {show_toast, report_failure, health} from '@/services/state'
import {firebase_auth} from '@/services/firebase'
import {router} from '@/services/router'
import {ensure_signed_in, is_email_link, stored_email_for_link, complete_email_link}
    from '@/services/auth'
import {finish_email_link} from '@/services/account'
import {retry_startup} from '@/services/network_retry'
import {init_designs, start_design_sync, start_viewed_sync, flush_changes}
    from '@/services/designs'
import {listen_for_stale_build} from '@/services/stale_build'
import {content, bible_content, load_fonts} from '@/services/content'
import {typst_generator, TypstWorkerClient, ASSETS_PREFIX, is_fetch_failure} from '@/services/typst'
import {custom_fonts} from '@/services/custom_fonts'
import {start_watchers} from '@/services/watchers'
import {check_crashed_compile, switch_to_server, use_server_this_session}
    from '@/services/compile_mode'
import {report_error, vue_error_handler, set_error_translator} from '@/services/errors'
import {listen_for_install} from '@/services/install'
import {take_hide_god_link} from '@/services/images_of_god'


// Catch the browser's offer to install the app however early it comes, ahead of the slow boot
// below (see install.ts)
listen_for_install(window)

// A shared paper.bible#2c link turns on hiding images of God for a new visitor (see
// images_of_god.ts, and init_designs for the deciding)
take_hide_god_link(location, url => history.replaceState(null, '', url))

// A tab still running a build a deploy has since replaced can't load the old build's lazy chunks,
// so reload onto the new one when that happens, saving the open design's pending edits first
// (a failed save is reported but doesn't block the reload, which only that build can recover from)
listen_for_stale_build(window, () => {
    void flush_changes()
        .catch((error:unknown) => {
            report_error('silent', error, {context: {stage: 'stale_build_flush'}})
        })
        .finally(() => {location.reload()})
})


// Create app
const app = createApp(AppRoot)
app.config.errorHandler = vue_error_handler
app.component('AppIcon', AppIcon)
// Async: AppProse is the tiptap rich-text editor, ~100KB gzipped of ProseMirror that only the
// custom-page and picture-story editors ever mount. Warmed in the background after boot (see
// the prefetch below) so opening one of those doesn't wait on the network
app.component('AppProse', defineAsyncComponent(() => import('./comp/global/AppProse.vue')))
app.component('AppColor', AppColor)
app.component('AppFontSelect', AppFontSelect)
app.component('AppOptionToggle', AppOptionToggle)
app.component('AppSentence', AppSentence)


// Register i18n — eng is bundled as the fallback, the user's locale is fetched during boot (see
// below) so the first paint is already in their language
app.use(i18n)
set_error_translator(translate)
const app_locale = initial_locale()
const locale_ready = app_locale === SOURCE_LOCALE ? Promise.resolve() : load_locale(app_locale)
    .catch((error:unknown) => {
        // Non-essential — the app stays usable in English
        report_error('silent', error, {context: {stage: 'load_locale', locale: app_locale}})
    })


// Add Vuetify
const vuetify = createVuetify({
    blueprint: md3,
    // Vuetify's own strings come from our catalogs (see vuetify_messages), and its RTL layout
    // follows each locale's declared direction
    locale: {
        locale: SOURCE_LOCALE,
        fallback: SOURCE_LOCALE,
        messages: {[SOURCE_LOCALE]: vuetify_messages(SOURCE_LOCALE)},
        rtl: Object.fromEntries(
            Object.keys(LOCALES).map(code => [code, locale_dir(code) === 'rtl'])),
    },
    theme: {
        defaultTheme: 'custom',
        themes: {
            custom: {
                dark: false,
                colors: {
                    primary: '#642b4c',  // 325deg
                    secondary: '#638cff',
                    // Pale tint of primary — used for toggle-button active state on dark surfaces
                    'primary-light': '#e3d3de',
                    // Reads as "all good" against the plum header — the signed-in account icon
                    'success-light': '#a5d6a7',
                },
            },
        },
        variations: {
            colors: ['primary', 'secondary', 'error', 'warning'],
            lighten: 2,
            darken: 2,
        },
    },
    defaults: {
        // 'auto' collapses the details row when a field has nothing to show (plain hints are
        // now rendered via the .hint class instead), but still reserves it for error-messages
        global: {
            hideDetails: 'auto',
        },
        VChip: {
            rounded: 'pill',
        },
        VCheckbox: {
            color: 'primary',
        },
        VRadioGroup: {
            color: 'primary',
        },
        VSlider: {
            color: 'primary',
        },
        VBtnToggle: {
            color: 'primary',
        },
    },
    icons: {
        aliases: {
            checkboxOn: Checkbox,
            checkboxOff: CheckboxBlank,
            radioOn: RadioChecked,
            radioOff: RadioUnchecked,
            dropdown: ExpandMore,
            complete: Check,
            warning: Warning,
            info: Info,
            error: ErrorIcon,
            success: CheckCircle,
            // Closable alerts and clearable fields (blank without these)
            close: Close,
            clear: Close,
        },
    },
})
app.use(vuetify)


// Everything outside our own catalogs that also has to follow the active locale: the page's
// lang/dir (screen readers, hyphenation, RTL layout), Vuetify's strings, and the language of
// the emails Firebase Auth sends (sign-in links)
watch(locale, code => {
    document.documentElement.lang = code
    document.documentElement.dir = locale_dir(code)
    vuetify.locale.messages.value[code] = vuetify_messages(code)
    vuetify.locale.current.value = code
    firebase_auth.languageCode = code
}, {immediate: true})


// Wait for critical services before mounting. Anything that fails here leaves the app unable to
// start, so it shows the failure splash (nothing else would replace the loading screen)
void (async () => {

    // Sign in (anonymously if no persisted user) and init the Bible-content layer in parallel
    // (auth must resolve before any Firestore/Storage access below), with the UI catalog
    // alongside them since it costs nothing extra there and avoids an English first paint.
    // NOTE The content layer can't be deferred past the mount: the designs layer reads
    // `content.collection`/`content.translations` throughout (clean_blueprint and
    // get_default_blueprint in blueprints.ts, content_summary via meta_from_doc), so nothing
    // below this line can run without it
    await Promise.all([ensure_signed_in(),
        retry_startup(() => bible_content.init(), content_unreachable),
        locale_ready])

    // A phone whose last session died mid-compile compiles on the server from now on (signed in
    // first, so the switch is recorded against the user)
    check_crashed_compile()

    // If arriving via a passwordless email sign-in link, take the URL now and clean it — the
    // code is single-use, so if the address stayed sign-in-shaped every later refresh would
    // retry a spent code. Captured before the router is installed below, which would otherwise
    // normalise the query away
    const sign_in_link = is_email_link(location.href) ? location.href : null
    if (sign_in_link){
        history.replaceState(null, '', location.pathname)
    }

    // Complete it before loading any user data (it may switch to an existing account and merge
    // the guest's data into it) — but only when this browser is the one that requested the
    // link and so knows the address. Opened on another device, the address can only be asked
    // for, and a dialog needs the app mounted, so that case is deferred to after the mount
    const link_email = sign_in_link ? stored_email_for_link() : null
    const email_link = sign_in_link && link_email
        ? await complete_email_link(sign_in_link, link_email).catch((error:unknown) => {
            report_failure(error, translate('app.sign_in_failed'))
            return null
        })
        : null

    // A spent or stale link is a normal outcome, so say so rather than leaving the user wondering
    // why clicking it did nothing (the toast waits in state until the app mounts below)
    if (email_link === 'expired'){
        show_toast(translate('app.sign_in_link_expired'))
    }
    content.collection = bible_content.collection
    content.translations = content.collection.get_resources({object: true})
    content.languages = content.collection.get_languages({object: true})

    // Initialise the in-browser Typst compiler in a Web Worker (non-blocking — preview waits
    // on it, and compilation runs off the main thread so it never lags the UI).
    // Fonts live under `${ASSETS_PREFIX}fonts/` — the shared assets tree published by the
    // bookcover repo (its dev server in dev, the CORS-enabled bucket in production)
    const typst_client = new TypstWorkerClient()
    void typst_client.init(ASSETS_PREFIX).then(async () => {
        typst_generator.value = typst_client
        // The worker holds a snapshot of uploaded fonts — custom_fonts.ts re-sends after each
        // upload, and this covers any uploads that happened before the worker was ready
        await typst_client.set_custom_fonts(custom_fonts)
    }).catch((error:unknown) => {
        // Without the engine nothing can be previewed or generated here, so the device compiles
        // on the server instead (unless it started and only re-sending the uploaded fonts
        // failed): from now on, unless only the connection kept the engine from downloading.
        // The user is only told if the server can't do it either (see AppRoot.vue)
        if (!typst_generator.value){
            health.engine_failed = true
            if (is_fetch_failure(error)){
                use_server_this_session()
            } else {
                switch_to_server('engine')
            }
        }
        report_error('silent', error, {critical: true, context: {stage: 'typst_init'}})
    })

    // Load the curated font manifest for the style picker (see OptionsStyle.vue). Failing only
    // leaves the picker short of fonts, so it's reported but not shown
    void load_fonts(`${ASSETS_PREFIX}fonts/`)
        .catch((error:unknown) => {
            report_error('silent', error, {context: {stage: 'load_fonts'}})
        })

    // Load the user's designs and open whichever one the boot URL names (if any and if
    // accessible), else the most recent one, else create their first. A bare regex match is
    // enough here — it's just a hint to avoid opening then immediately re-opening a different
    // design; ViewDesign.vue independently opens whatever the resolved route names once mounted
    const boot_match = location.pathname.match(/^\/designs\/([^/]+)/)
    await init_designs(boot_match ? boot_match[1]! : null)
    start_design_sync()

    // Keep the version-viewing history mirrored from Firestore ("Read access" on /designs)
    await start_viewed_sync()

    // Start watchers (don't start earlier or will trigger during initially loading some things)
    start_watchers()

    // Start the router (resolves the current location automatically), then mount once it has.
    // AppRoot.vue picks the splash or the app by route, so mounting on the unresolved start
    // location would mount (and side-effect) the app only to swap it straight out for the splash
    app.use(router)
    await router.isReady()
    // The router's history read the address when router.ts was imported, before the sign-in code
    // was stripped above, so its first navigation puts the code back — strip it again here
    if (sign_in_link){
        await router.replace({...router.currentRoute.value, query: {}})
    }
    app.mount('#app')

    // Fade out the loading screen now the app is beneath it, then remove it (on a timer rather
    // than transitionend, which never fires in a background tab or when the fade is skipped)
    const boot_loader = document.getElementById('boot_loader')
    boot_loader?.classList.add('done')
    setTimeout(() => boot_loader?.remove(), 400)

    // Deferred from above: a sign-in link opened on a device that never requested it. Now the
    // app can render a dialog, ask which address it was sent to and finish the sign-in. Also
    // when the remembered address wasn't the one the link went to (e.g. links requested for two
    // addresses), as the link is still unspent then
    if (sign_in_link && (!link_email || email_link === 'wrong_email')){
        void finish_email_link(sign_in_link)
    }

    // Warm the async chunks that a user is likely to reach but that no first paint needs, once
    // the browser is otherwise idle. Splitting them out keeps them off the critical path; this
    // keeps that from turning into a wait the first time one is opened. Failures are ignored —
    // the same import is retried for real when the component actually mounts
    const prefetch = () => {
        void import('./comp/global/AppProse.vue').catch(() => undefined)
    }
    if ('requestIdleCallback' in window){
        requestIdleCallback(prefetch, {timeout: 10000})
    } else {
        setTimeout(prefetch, 3000)
    }
})().catch((error:unknown) => {
    // fetch.bible failing at the network level (no response at all) means something between the
    // user and it is blocking it, which only they can get around
    const message = content_unreachable(error)
        ? translate('app.error_content_unreachable') : undefined
    report_error('splash', error, {context: boot_failure_context(error), message})
})


function content_unreachable(error:unknown):boolean{
    // Whether fetch.bible failed at the network level: no response at all (fetch-client's
    // FetchNetworkError), or a response whose body was cut off as it was read, which fetch-client
    // passes on as the browser's own TypeError (Safari: "Load failed" thrown by text())
    return error instanceof FetchNetworkError
        || (error instanceof TypeError && is_fetch_failure(error))
}


function boot_failure_context(error:unknown):Record<string, string|number>{
    // What a failed boot's message can't say on its own: whether the browser believes it's online
    // or is automated, and for a Firebase network failure the underlying fetch() error it wraps
    // (the SDK keeps that in customData, not its message) — which tells a Google endpoint blocked
    // or unreachable from the user's network apart from a fault of ours
    const context:Record<string, string|number> = {
        online: String(navigator.onLine),
        webdriver: String(navigator.webdriver),
    }
    const custom_data = (error as {customData?:{message?:unknown}}|null)?.customData
    if (typeof custom_data?.message === 'string'){
        context['cause'] = custom_data.message.slice(0, 300)
    }
    return context
}
