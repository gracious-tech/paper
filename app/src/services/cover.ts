
// Book-cover support: constants for the embedded cover editor (the bookcover widget), a worker
// client that renders covers via the bookcover-web WASM package, a single-entry render cache
// (book-only edits reuse the previous cover render), bg-image Storage handling, and the
// freeze-time snapshot planning for versions.

import {cloneDeep} from 'lodash-es'
import {toRaw, shallowRef} from 'vue'
import {ref as storage_ref, uploadBytes, getBytes} from 'firebase/storage'
// bookcover-core ships `sideEffects: false` and only exposes its barrel (plus a few subpaths)
// via package.json `exports`, so Rollup tree-shakes the unused vector-background data,
// bwip-js and chroma-js out of this main-thread bundle — the cover worker owns all of that
import {make_blank_form_values, asset_path, BACKGROUNDS_DIR, BG_PREVIEW_DIR,
    font_families_in_form, find_vector_background, load_vector_background_svg,
    recolor_vector_svg, generate_palette, hex_override_to_hsl, hex_to_hsl, VECTOR_BG_AUTO_COLOR,
    BORDER_PATTERN_PREFIX, TRACKING_OPTIONS} from 'bookcover-core'
import {cover_bg_key, cover_form_for_render, cover_render_key, doc_has_copyright,
    cover_typst_substitutions, COPYRIGHT_MARKER, resolve_reading_trim, convert_unit,
    COVER_TITLE_KEY, design_assets_prefix, to_version_asset, to_design_asset, asset_basename,
    sniff_image_mime, cover_prints_split, book_group, canonical_books} from 'paper-bible-typst'

import {firebase_storage} from '@/services/firebase'
import {ASSETS_PREFIX} from '@/services/typst'
import {track_browser_compile} from '@/services/compile_mode'
import {page_count_guess} from '@/services/state'
import {content} from '@/services/content'
import {custom_fonts} from '@/services/custom_fonts'
import {default_cover_icon} from '@/services/icons'
import {PICTURE_TEXT_AT_BOTTOM} from '@/services/picture_text'
import {cover_prints_to_edge} from '@/services/printing_services'
import {get_passages, default_title, picture_story_cover_font, followed_cover_fields,
    COVER_TITLE_SIZE} from '@/services/blueprints'

import type {BorderId, EmbedFormState} from 'bookcover-core'
import type {BookGroupId} from 'paper-bible-typst'
import type {CustomFont} from 'typst-fonts'
import type {PmDoc} from 'paper-bible-typst'
import type {AssetCopy} from '@/services/design_assets'
import type {StoryTitleLine} from '@/services/story_titles'
import type {Blueprint, CoverBgImage, CoverConfig} from '@/services/types'
import type {CoverWorkerRequest, CoverWorkerResponse, CoverRenderResult, DistributiveOmit}
    from './cover_worker'


// The cover styles the new-design wizard seeds: a regular design's ('minimal' is offered for home
// printing only, and for a picture story or illustrated Bible is its picture painted in on white),
// and a picture story's or illustrated Bible's own, which show its picture
export type CoverPreset = RegularPreset|PicturePreset
export type RegularPreset = 'photo'|'pattern'|'icon'|'minimal'
export type PicturePreset = 'full_front'|'two_thirds'|'painted'


// The embedded cover editor (the bookcover widget) — a separate deployment/origin. Not
// cover.paper.bible: that's the public site, which wraps this same widget in its own iframe and
// doesn't relay postMessage, so the embed protocol would never reach the widget through it
export const COVER_EDITOR_URL = import.meta.env.USE_PROD_SERVICES
    ? 'https://cover-widget.paper.bible/'
    : 'http://localhost:5301/'
export const COVER_EDITOR_ORIGIN = new URL(COVER_EDITOR_URL).origin


// Background image types the cover editor accepts, and their Storage path extensions
const BG_MIME_EXT:Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
}
const BG_EXT_MIME = Object.fromEntries(
    Object.entries(BG_MIME_EXT).map(([mime, ext]) => [ext, mime]))


// Which copy of a background a render uses: the full image for a version's printable cover.pdf,
// or a smaller one for on-screen previews (bookcover's preview-sized copy for a builtin, and a
// capped image resolution for any background)
export type CoverQuality = 'final'|'preview'

// The resolution cap for preview renders — the same value the widget uses for its own preview
// (its PREVIEW_DPI), so a cover previews identically in both apps. It only ever shrinks, so
// bookcover's preview-sized copies (~200dpi on a 6x9 cover) pass nearly untouched; it mostly
// matters for large uploads
const PREVIEW_MAX_DPI = 192

// Bookcover's 800px copies of the builtin backgrounds — plenty for the wizard's small
// front-panel cards (bookcover exports no constant for this one, only BG_PREVIEW_DIR)
const BG_PREVIEW_800_DIR = 'previews_800'


function bg_mime_for(name:string):string {
    // The content type a background's filename or Storage path implies — needed wherever bytes
    // are handled as a raw buffer rather than a Blob that carries its own type
    return BG_EXT_MIME[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? 'image/jpeg'
}


function bg_mime_of(bytes:Uint8Array, label:string):string {
    // The content type a background's bytes really are, falling back to what its label (a
    // browser-supplied type, or a type implied by a path) claims for anything unrecognised.
    // Applied on load as well as upload, so a mislabelled object already in Storage (a WebP
    // under a `.jpg` name) still renders
    const sniffed = sniff_image_mime(bytes)
    return sniffed && sniffed in BG_MIME_EXT ? sniffed : label
}


// The wizard's "minimal" preset: its one ink colour, and the paper a picture story's or
// illustrated Bible's own picture sits on
const MINIMAL_INK = '#000000'
const MINIMAL_PAPER = '#ffffff'

// The wizard's "icon" and "minimal" presets: the frame round their front
const ICON_FRAME:BorderId = 'fret'

// The wizard's "pattern" preset: a single line round its front
const PATTERN_FRAME:BorderId = 'line'

// The wizard's styles set their title and subtitle in this font (but a picture story's, see
// picture_story_cover_font). Scripts it lacks fall back to Noto Sans in bookcover
const PRESET_FONT = 'Raleway'

// The photo style's space above the title, as a percent of the face's height: less than the
// other styles' (see default_cover_preset), since its pictures keep their top clear
const PHOTO_TITLE_MARGIN_TOP = 3

// A picture story's title above its own picture on the two thirds and painted styles, which
// start the picture a third of the way down: higher than the other styles' (a percent of the
// face's height)
const STORY_BAND_TITLE_MARGIN_TOP = 1.5

// A picture story's reference under its title on the two thirds style: close under it and well
// clear of the picture (percents of the face's height). bookcover shrinks a title too tall for
// the band so that the reference keeps this gap above the picture
const STORY_BAND_SUBTITLE_MARGINS = {subtitle_margin_top: 2, subtitle_margin_bottom: 5}

// An illustrated Bible's space above the title on the two thirds style: a book's name over its
// translation is a short block, which at the other styles' space sits low in the band above the
// picture, the translation close to the picture's edge
const ILLUSTRATED_BAND_TITLE_MARGIN_TOP = 3

// A picture story's title laid out in lines (see story_titles.ts): the size of its big lines,
// and of its small ones relative to them. bookcover shrinks them together to fit
const STORY_TITLE_BIG = 1.6
const STORY_TITLE_SMALL = 0.6

// A picture story's two thirds and painted styles: the pattern over their background colour,
// wherever the picture leaves it showing (bookcover's heropattern id)
const STORY_BG_PATTERN = 'diagonal-lines'

// A picture story's two thirds style: its picture's top edge a wave with two lines along it.
// The wave is deepest on the left, so the text above it is aligned there to sit in the room it
// leaves, as the cover editor aligns it when a wave is picked (aligning it right mirrors the wave)
const STORY_TWO_THIRDS_EDGE = {bg_image_edge: 'wave', bg_image_edge_lines: true}
const STORY_WAVE_SIDE = 'left'

// The gap under each line of a laid-out title, per unit of that line's size (bookcover's one
// title_spacing serves every gap, so it's the widest any line needs): room for descenders under
// a line that has them, less under one that hasn't, and never less than the minimum per unit of
// the big lines' size
const STORY_TITLE_GAP_DESCENDERS = 2.6
const STORY_TITLE_GAP_PLAIN = 1.8
const STORY_TITLE_GAP_MIN = 1.4
const DESCENDERS = /[gjpqy,;Q]/

// Where each picture style places a picture story's or illustrated Bible's own picture: over the
// whole front, over the front's lower two thirds (the title on a plain band above), or inset
// with painted edges
const PICTURE_COVERAGE:Record<PicturePreset, string> = {
    full_front: 'front',
    two_thirds: 'front_partial',
    painted: 'painted',
}

// The regular style each picture style is drawn as until there's a picture to show (before a
// story or picture style is chosen), the one it stands in place of among the wizard's cards
export const PICTURE_PRESET_STAND_IN:Record<PicturePreset, Exclude<RegularPreset, 'minimal'>> = {
    full_front: 'photo',
    two_thirds: 'pattern',
    painted: 'icon',
}


// A collection picture's `{collection}/{image id}`, from its URL (`.../{collection}/{image
// id}/<file>`), or null for any other background
export function picture_key(photo:CoverBgImage):string|null{
    if (photo.kind !== 'url'){
        return null
    }
    try {
        const [collection, image_id] = new URL(photo.url).pathname.split('/').slice(-3, -1)
        return collection && image_id ? `${collection}/${image_id}` : null
    } catch {
        return null
    }
}


// Whether a cover style is one of the picture styles
export function is_picture_preset(kind:CoverPreset):kind is PicturePreset{
    return kind in PICTURE_COVERAGE
}

// A coloured background's title is a dark shade of that colour: its hue at this lightness, with
// saturation capped so the pastels' full saturation doesn't turn garish once dark
const TITLE_SHADE_LIGHTNESS = 25
const TITLE_SHADE_MAX_SATURATION = 60

// HSL hues whose dark shade reads as olive rather than yellow (yellow only looks yellow when
// light), and the hues the title takes instead: amber below the split, green above it. The same
// idea as bookcover's avoid_olive() for the colours it derives
const TITLE_SHADE_OLIVE_HUES:[number, number] = [33, 95]
const TITLE_SHADE_OLIVE_SPLIT = 70
const TITLE_SHADE_WARM_HUE = 28
const TITLE_SHADE_COOL_HUE = 120


// Fallback background for the wizard's "photo" preset when the design's book has no thematic
// default, or its passages span several books (or there's no passage yet) — a fixed choice
// rather than a random stock photo
const DEFAULT_BG_PHOTO = 'cross_sun.jpg'

// Each named part of the Bible's own cover design, for a design of exactly its books (see
// book_group): the photo preset's background, the pattern preset's vector and the icon and
// minimal presets' icon. The pattern and icon presets' tint is the part's first book's (see
// BOOK_COLOR_GROUPS), but for the whole Bible's and the testaments' own
export const GROUP_THEMES:Record<BookGroupId, {photo:string, vector:string, icon:string, color?:string}>
        = {
    bible: {photo: 'bible.jpg', vector: 'cross-v3', icon: 'game-icons:white-book',
        color: '#bbdefb'},  // Blue
    ot: {photo: 'israel.jpg', vector: 'constellation-v2', icon: 'game-icons:scroll-unfurled',
        color: '#ffecb3'},  // Abraham's stars; yellow-orange
    nt: {photo: 'opening.jpg', vector: 'calvary-hill-v2', icon: 'builtin:cross',
        color: '#bbdefb'},  // The empty tomb; blue
    pentateuch: {photo: 'mountains.jpg', vector: 'mountain-ridge-v2',
        icon: 'game-icons:wax-tablet'},  // Sinai, the tablets of the Law
    history: {photo: 'crown.jpg', vector: 'pebble-stack-v2', icon: 'game-icons:crown'},
        // The kings, the stones of remembrance
    wisdom: {photo: 'lake_tree.jpg', vector: 'falling-leaves', icon: 'game-icons:harp'},
        // A tree planted by streams of water (Psalm 1)
    prophets: {photo: 'wilderness.jpg', vector: 'lighthouse', icon: 'game-icons:watchtower'},
        // A voice in the wilderness, the watchman
    major_prophets: {photo: 'israel_lake.jpg', vector: 'shining-stars',
        icon: 'game-icons:throne-king'},  // Isaiah's vision of the throne
    minor_prophets: {photo: 'desert.jpg', vector: 'mountain-valley-v2',
        icon: 'game-icons:stump-regrowth'},  // The faithful remnant
    gospels: {photo: 'cross_sun.jpg', vector: 'bethlehem-star-v2', icon: 'game-icons:dove'},
    gospels_acts: {photo: 'awe.jpg', vector: 'church-v2', icon: 'game-icons:fishing-net'},
        // Fishers of men, the early church
    paul: {photo: 'growing.jpg', vector: 'doorway', icon: 'game-icons:scroll-quill'},
        // "I planted, Apollos watered", a door opened for the word
    general_letters: {photo: 'sheep.jpg', vector: 'crown-of-thorns-v2',
        icon: 'game-icons:tied-scroll'},  // Shepherd the flock, suffering
    letters: {photo: 'hills.jpg', vector: 'cross-v3', icon: 'game-icons:envelope'},
}

// The icon and minimal presets' icon for a design whose passages span several books (a single
// book's is its own, see default_cover_icon)
const MULTI_BOOK_ICON = 'mdi:cross'


// Thematic default background per Bible book (fetch.bible book id -> backgrounds/ filename),
// used to seed the wizard's "photo" preset with an image matching a design of that one book
// rather than the default background
const BOOK_BG_PHOTO:Record<string, string> = {
    'gen': 'earth_whole.jpg',
    'exo': 'israel.jpg',
    'lev': 'stars.jpg',
    'num': 'wilderness.jpg',
    'deu': 'lost_sheep.jpg',
    'jos': 'sword.jpg',
    'jdg': 'wasteland.jpg',
    'rut': 'crops.jpg',
    '1sa': 'crown.jpg',
    '2sa': 'crown.jpg',
    '1ki': 'crown.jpg',
    '2ki': 'crown.jpg',
    '1ch': 'crown.jpg',
    '2ch': 'crown.jpg',
    'ezr': 'growing.jpg',
    'neh': 'growing.jpg',
    'est': 'sunset.jpg',
    'job': 'wasteland.jpg',
    'psa': 'lake.jpg',
    'pro': 'hills_trees.jpg',
    'ecc': 'mist.jpg',
    'sng': 'flowers.jpg',
    'isa': 'israel_lake.jpg',
    'jer': 'israel_lake.jpg',
    'lam': 'wasteland.jpg',
    'ezk': 'israel_lake.jpg',
    'dan': 'lion.jpg',
    'hos': 'desert.jpg',
    'jol': 'crops.jpg',
    'amo': 'israel.jpg',
    'oba': 'israel.jpg',
    'jon': 'sea.jpg',
    'mic': 'israel.jpg',
    'nam': 'israel.jpg',
    'hab': 'israel.jpg',
    'zep': 'israel.jpg',
    'hag': 'israel.jpg',
    'zec': 'israel.jpg',
    'mal': 'israel.jpg',
    'mat': 'cross_sun.jpg',
    'mrk': 'cross_sun.jpg',
    'luk': 'cross_sun.jpg',
    'jhn': 'cross_sun.jpg',
    'act': 'church.jpg',
    'rom': 'opening.jpg',
    '1co': 'growing.jpg',
    '2co': 'growing.jpg',
    'gal': 'tomb.jpg',
    'eph': 'tomb.jpg',
    'php': 'tomb.jpg',
    'col': 'tomb.jpg',
    '1th': 'tomb.jpg',
    '2th': 'tomb.jpg',
    '1ti': 'church.jpg',
    '2ti': 'church.jpg',
    'tit': 'church.jpg',
    'phm': 'awe.jpg',
    'heb': 'hills.jpg',
    'jas': 'grass.jpg',
    '1pe': 'sheep.jpg',
    '2pe': 'burning.jpg',
    '1jn': 'green.jpg',
    '2jn': 'green.jpg',
    '3jn': 'green.jpg',
    'jud': 'cross.jpg',
    'rev': 'earth_whole.jpg',
}

// Default photos whose subject is off the front when the photo spans the whole spread, so they
// cover the front only
const FRONT_ONLY_BG_PHOTOS = new Set(['earth_whole.jpg', 'sword.jpg', 'crown.jpg', 'church.jpg',
    'tomb.jpg'])

// Default photos whose subject fills the top of the front, so the title and subtitle sit at the
// bottom instead
const BOTTOM_TITLE_BG_PHOTOS = new Set(['sword.jpg'])

// Light background tint per Bible book grouping, used to tint the wizard's "pattern" preset
// (Material Design's "100" pastel shades — light but distinct enough to tell groups apart)
const BOOK_COLOR_GROUPS:{books:string[], color:string}[] = [
    {books: ['gen', 'exo', 'lev', 'num', 'deu'], color: '#c8e6c9'}, // Gen-Deu: light green
    {books: ['jos', 'jdg', 'rut', '1sa', '2sa', '1ki', '2ki', '1ch', '2ch', 'ezr', 'neh', 'est'],
        color: '#ffcdd2'}, // Josh-Esther: light red
    {books: ['job', 'psa', 'pro', 'ecc', 'sng'], color: '#e1bee7'}, // Job-Song: light purple
    {books: ['isa', 'jer', 'lam', 'ezk', 'dan'], color: '#ffe0b2'}, // Isa-Dan: light orange
    {books: ['hos', 'jol', 'amo', 'oba', 'jon', 'mic', 'nam', 'hab', 'zep', 'hag', 'zec', 'mal'],
        color: '#fff9c4'}, // Hosea-Malachi: light yellow
    {books: ['mat', 'mrk', 'luk', 'jhn'], color: '#bbdefb'}, // Matt-John: light blue
    {books: ['act'], color: '#d7ccc8'}, // Acts: warm grey, the one neutral, kept to one book
    {books: ['rom', '1co', '2co', 'gal', 'eph', 'php', 'col', '1th', '2th', '1ti', '2ti', 'tit',
        'phm'], color: '#b2dfdb'}, // Rom-Philemon: light teal
    {books: ['heb', 'jas', '1pe', '2pe', '1jn', '2jn', '3jn', 'jud', 'rev'],
        color: '#f8bbd0'}, // Heb-Rev: light pink
]
const BOOK_BG_COLOR:Record<string, string> = Object.fromEntries(
    BOOK_COLOR_GROUPS.flatMap(group => group.books.map(book => [book, group.color])))


// The wizard's "pattern" preset's vector background for a book without one of its own in
// BOOK_BG_VECTOR, and for a design whose passages span more than one book (see single_book)
const DEFAULT_BG_VECTOR = 'cross-v3'

// Vector background per Bible book for the wizard's "pattern" preset, only where the connection
// is plain to see (the book's setting, its best-known scene or its emphasis); every other book
// keeps DEFAULT_BG_VECTOR
export const BOOK_BG_VECTOR:Record<string, string> = {
    'gen': 'big-leaves',  // The Garden of Eden
    'exo': 'mountain-ridge-v2',  // Mount Sinai
    'jos': 'mountain-valley-v2',  // Entering the Promised Land
    'psa': 'mountain-valley-v2',  // Psalm 23's pastures and valley, nature throughout
    'ecc': 'falling-leaves',  // Everything passes away
    'sng': 'big-leaves',  // Its garden imagery
    'jon': 'fish',  // The great fish
    'mat': 'bethlehem-star-v2',  // The nativity in Bethlehem
    'mrk': 'crown-of-thorns-v2',  // Its focus on the passion
    'luk': 'fish',  // The miraculous catch of fish when Jesus calls Simon
    'jhn': 'boat',  // The miraculous catch on the Sea of Galilee
    'act': 'church-v2',  // The early church
    '1co': 'church-v2',  // Church life and its problems
    'gal': 'calvary-hill-v2',  // Crucified with Christ, boasting only in the cross
    'eph': 'church-v2',  // The church as Christ's body and bride
    '1ti': 'church-v2',  // Leading and ordering a church
    '2ti': 'church-v2',
    'tit': 'church-v2',
    'heb': 'calvary-hill-v2',  // Christ's once-for-all sacrifice outside the city gate
    'jas': 'money',  // Rich and poor
    '1pe': 'crown-of-thorns-v2',  // Suffering, following Christ's example
    '1jn': 'lighthouse',  // God is light
    'rev': 'cloud-drift-v2',  // Coming with the clouds
}


// Client for the cover Web Worker (cover_worker.ts): a minimal id-tagged request/response
// relay. Unlike the book's TypstWorkerClient there's no recycle logic — covers are single
// pages, and the worker is only spawned at all for designs that actually have one. A worker that
// crashed or never started is replaced on the next render instead (see get_cover_generator)
class CoverWorkerClient {

    // Set once the worker script itself has failed, after which nothing will ever answer it
    crashed = false
    // What the crash said, for anything sent to this worker after it
    private crash_message = ''
    private worker:Worker
    private next_id = 0
    // When this client (and its worker's serial call queue, see cover_worker.ts) was created —
    // stamped onto every failure report so a long-lived-worker theory (e.g. an ever-growing
    // promise chain) can be confirmed or ruled out from the report alone, without needing the
    // user to describe their editing session
    private created_ms = Date.now()
    private pending = new Map<number,
        {action:string, resolve:(result:CoverRenderResult|null)=>void,
            reject:(error:Error)=>void}>()

    constructor(){
        this.worker = new Worker(new URL('./cover_worker.ts', import.meta.url), {type: 'module'})

        // Resolve/reject the matching call for each result
        this.worker.onmessage = (event:MessageEvent<CoverWorkerResponse>) => {
            const response = event.data
            const handlers = this.pending.get(response.id)
            if (!handlers){
                return
            }
            this.pending.delete(response.id)
            if (response.ok){
                handlers.resolve(response.result)
            } else {
                handlers.reject(this.diagnostic_error(response.id, handlers.action,
                    response.error, response.stack))
            }
        }

        // A crash of the worker script itself fails all in-flight calls, since no response
        // will ever arrive for them
        this.worker.onerror = event => {
            // Handled here, so the browser doesn't also pass it on to this page as an uncaught
            // error (see TypstWorkerClient)
            event.preventDefault()
            this.crashed = true
            this.crash_message = event.message || 'Cover worker failed'
            const error = this.diagnostic_error(this.next_id - 1, 'worker crash',
                this.crash_message)
            for (const handlers of this.pending.values()){
                handlers.reject(error)
            }
            this.pending.clear()
        }
    }

    // Build an Error carrying both the worker's real throw site (its stack, when forwarded —
    // see cover_worker.ts) and this call's position/age in the worker's lifetime, since this
    // worker (unlike the book's TypstWorkerClient) is never recycled — a growing call count
    // alongside a long worker age is the signature of an issue tied to session length rather
    // than any single render
    private diagnostic_error(call_id:number, action:string, message:string, stack?:string):Error{
        const age_s = Math.round((Date.now() - this.created_ms) / 1000)
        const error = new Error(
            `${message} (cover worker: action=${action}, call=#${call_id}, age=${age_s}s)`)
        if (stack){
            error.stack = `${error.stack}\n\nWorker stack:\n${stack}`
        }
        return error
    }

    // Stop the worker for good (it's being replaced)
    terminate():void {
        this.worker.terminate()
    }

    // Post one request to the worker and await its matching result, marked as a compile in
    // progress meanwhile (a cover's Typst compile can run a phone out of memory like a book's)
    send(action:DistributiveOmit<CoverWorkerRequest, 'id'>):Promise<CoverRenderResult|null> {
        const id = this.next_id++
        // A render can reach here after the worker crashed while it awaited the worker's start
        // or its background's download, and a crashed worker would never answer
        if (this.crashed){
            return Promise.reject(this.diagnostic_error(id, action.action, this.crash_message))
        }
        return track_browser_compile(new Promise((resolve, reject) => {
            this.pending.set(id, {action: action.action, resolve, reject})
            this.worker.postMessage({...action, id})
        }))
    }
}


// Lazy worker singleton — only spawned (and its ~28MB WASM fetched) once a cover render is
// actually needed, since most designs have no cover
let generator:CoverWorkerClient|null = null
let generator_ready:Promise<unknown>|null = null

// Key of the font set last posted to the worker, to skip re-cloning font bytes when unchanged
let sent_fonts_key:string|null = null


// A stable number for each font file's bytes, so a key can tell apart two fonts that merely
// share a family name (the same family uploaded to two designs, or a version's snapshot next to
// the live library's copy). Weak, so bytes nothing else holds any more can still be collected
const font_file_ids = new WeakMap<Uint8Array, number>()
let next_font_file_id = 0

function custom_fonts_key(fonts:CustomFont[]):string {
    // Identify a set of custom fonts by the identity of their bytes, not just their names
    return fonts.map(font => font.family + ':' + font.files.map(file => {
        let id = font_file_ids.get(file)
        if (id === undefined){
            id = next_font_file_id++
            font_file_ids.set(file, id)
        }
        return id
    }).join('+')).join(',')
}

function get_cover_generator():CoverWorkerClient {
    // The cover worker, started on first use. One that crashed, or failed to start, is replaced
    // by a fresh one here rather than kept: otherwise one bad start (the script or the WASM
    // failing to load) failed every cover render for the rest of the session
    if (generator?.crashed){
        drop_cover_generator(generator)
    }
    if (!generator){
        const client = new CoverWorkerClient()
        generator = client
        // Same shared assets tree the book compiler uses — bookcover's docs/frames/backgrounds
        // now live at its top level alongside fonts/ and the typst/ WASM dirs
        generator_ready = client.send({action: 'init', assets_prefix: ASSETS_PREFIX})
            .catch((error:unknown) => {
                drop_cover_generator(client)
                throw error
            })
    }
    return generator
}


function drop_cover_generator(client:CoverWorkerClient):void{
    // Forget a cover worker (if it's still the current one), so the next render starts afresh.
    // The fonts it was sent go with it
    if (generator === client){
        client.terminate()
        generator = null
        generator_ready = null
        sent_fonts_key = null
    }
}


// The custom font families a cover form references. bookcover reports every family the form
// names (its own fields, its own naming convention); intersecting with the user's uploaded
// library is this app's part — a family bookcover bundles needs no snapshot, only an uploaded
// one does
export function cover_font_families(form:Record<string, unknown>):string[] {
    const library = new Set(toRaw(custom_fonts).map(font => font.family))
    return font_families_in_form(form as unknown as EmbedFormState)
        .filter(family => library.has(family))
        .sort()
}


// Download a cover's bg image bytes — from the public assets bucket for a builtin (keyed by
// quality + filename: the original for final output, bookcover's preview-sized copy otherwise),
// from the user's Storage library for a custom upload (keyed by content hash, one copy for
// both). All share one memoisation map: the builtin keys carry a prefix and 64-char hex hashes
// can't realistically collide with them
const bg_cache = new Map<string, Promise<Uint8Array>>()

// Fetch a public url's bytes, failing on an error status rather than handing a 403/404 body on
// as if it were the image
async function fetch_bytes_from(url:string):Promise<Uint8Array> {
    const res = await fetch(url)
    if (!res.ok){
        throw new Error(`Failed to fetch ${url}: ${res.status}`)
    }
    return new Uint8Array(await res.arrayBuffer())
}

export async function load_cover_bg(cover:CoverConfig, quality:CoverQuality)
        :Promise<{data:Uint8Array, type:string}|null> {
    const bg = cover.bg_image
    if (!bg){
        return null
    }
    // A collection image previews from its smaller copy when it has one, like a builtin
    const url_for_quality = bg.kind === 'url' && quality === 'preview'
        ? bg.preview_url ?? bg.url : bg.kind === 'url' ? bg.url : ''
    const [key, name, fetch_bytes]:[string, string, () => Promise<Uint8Array>] =
        bg.kind === 'builtin'
            ? [`${quality}:${bg.id}`, bg.id,
                () => fetch_bytes_from(quality === 'preview'
                    ? asset_path(ASSETS_PREFIX, BG_PREVIEW_DIR + bg.id)
                    : asset_path(ASSETS_PREFIX, BACKGROUNDS_DIR, bg.id))]
            : bg.kind === 'url'
            ? [`url:${url_for_quality}`, url_for_quality, () => fetch_bytes_from(url_for_quality)]
            : [bg.hash, bg.path,
                () => getBytes(storage_ref(firebase_storage, bg.path))
                    .then(buf => new Uint8Array(buf))]
    let bytes = bg_cache.get(key)
    if (!bytes){
        bytes = fetch_bytes()
        bg_cache.set(key, bytes)
        // Don't cache failures — a later call should retry the download
        bytes.catch(() => bg_cache.delete(key))
    }
    const data = await bytes
    return {data, type: bg_mime_of(data, bg_mime_for(name))}
}


export async function load_bg_suggestion(path:string):Promise<File> {
    // Fetch a suggested background's bytes for the cover editor, as the File the widget's own
    // upload path expects. Named by its content-addressed basename: the widget hands the File
    // straight back byte-for-byte (a guarantee of the embed protocol, which handle_finished's
    // hash check depends on), so the name is display and extension sugar only
    const bytes = new Uint8Array(await getBytes(storage_ref(firebase_storage, path)))
    return new File([bytes], asset_basename(path), {type: bg_mime_of(bytes, bg_mime_for(path))})
}


// SHA-256 hex of some bytes (bg image identity for cache keys and upload dedup)
export async function hash_bytes(bytes:Uint8Array):Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}


// Upload a cover bg image into the design's own asset prefix, content-addressed so re-saving a
// design with an unchanged image is idempotent. Returns the Storage path + hash for the blueprint
export async function upload_cover_bg(design_id:string, bytes:Uint8Array, label:string)
        :Promise<{path:string, hash:string}> {
    const hash = await hash_bytes(bytes)
    const mime = bg_mime_of(bytes, label)
    const ext = BG_MIME_EXT[mime] ?? 'jpg'
    const path = `${design_assets_prefix(design_id)}${hash}.${ext}`
    await uploadBytes(storage_ref(firebase_storage, path), bytes, {contentType: mime})
    // Pre-warm the download cache — the bytes are already in hand
    bg_cache.set(hash, Promise.resolve(bytes))
    return {path, hash}
}


// Bring a cover background that lives in a version's snapshot prefix back into a live design —
// the inverse of plan_version_cover() below, for when a frozen blueprint becomes an editable
// design again (see version_assets.ts). A pure path swap; the returned copy job moves the bytes
export function plan_cover_bg_into_design(path:string, design_id:string)
        :{path:string, copy:AssetCopy} {
    const moved = to_design_asset(path, design_id)
    return {path: moved, copy: {from: path, to: moved, content_type: bg_mime_for(moved)}}
}


// Render a blueprint's cover via the worker, with a small bounded cache keyed by everything
// that affects the output (resolved form incl. size fields, bg image, font set, output format)
// — so book-only edits reuse a previous render untouched. It holds several entries because the
// wizard keeps its preview variants (photo/pattern/icon) warm simultaneously alongside the one
// real active cover, and bounds them because each is a full render. The worker always splits the
// wraparound render into its individual panels too (cheap post-process, not a second compile),
// so one render serves both the full cover (the preview and stored versions) and the front-only
// panel (the wizard's cover-selection previews).
// `page_count` drives the spine width for real printing services — the interior PDF's actual
// count at version creation, the shared estimate during preview (see state.ts).
// `fonts` supplies the exact custom fonts a version renders with (see compile_and_upload in
// version_compile.ts) — the open design's library is used otherwise, for previews.
// `opts.quality` picks which copy of the background is rendered (see CoverQuality) — 'final'
// unless a caller only wants something to look at on screen.
// `opts.format`/`opts.image_override` exist only for the wizard's live preview cards (SVG
// output, and bookcover's 800px copy of a builtin, which is smaller still than the preview one)
const RENDER_CACHE_SIZE = 6
const render_cache:{key:string, result:CoverRenderResult}[] = []

async function render_cover(blueprint:Blueprint, page_count:number, fonts?:CustomFont[],
        opts?:{format?:'pdf'|'svg', quality?:CoverQuality,
            image_override?:{data:Uint8Array, type:string}, share_url?:string})
        :Promise<CoverRenderResult> {
    const cover = blueprint.cover
    if (!cover){
        throw new Error('render_cover called without a cover configured')
    }
    const format = opts?.format ?? 'pdf'
    const quality = opts?.quality ?? 'final'
    const cover_fonts = (fonts ?? custom_fonts)
        .filter(font => cover.font_families.includes(font.family))
        .map(font => toRaw(font))
    const fonts_key = custom_fonts_key(cover_fonts)

    // The default cover blurb carries the AUTO-COPYRIGHT marker (see default_cover_preset) —
    // resolve it to the design's full attribution statement here, where the blueprint and
    // translation licensing metadata live, for bookcover to put in place of the marker (the
    // cover-side counterpart to bible_content's interior handling). Covers whose blurb has no
    // marker send nothing extra
    const typst_substitutions = doc_has_copyright(cover.form['blurb'] as PmDoc | undefined)
        ? cover_typst_substitutions(blueprint, content.translations, opts?.share_url)
        : undefined

    // Whether a PDF comes back as separate front and back pages (see cover_prints_split)
    const split_pages = format === 'pdf' && cover_prints_split(blueprint)

    const key = cover_render_key(cover, blueprint, page_count) + '|' + fonts_key + '|' + format
        + '|' + quality + (opts?.image_override ? '|override' : '')
        + (split_pages ? '|split' : '')
        + (typst_substitutions ? '|subs:' + JSON.stringify(typst_substitutions) : '')
    const cached = render_cache.find(entry => entry.key === key)
    if (cached){
        return cached.result
    }

    const client = get_cover_generator()
    await generator_ready

    const image = opts?.image_override ?? await load_cover_bg(cover, quality)
    // A builtin is always named by its id, whichever copy of it is being rendered — bookcover
    // takes its auto text/spine/blurb colours from its baked table by that id, so a preview's
    // colours match the final output's (and no live pixel decode is needed)
    const image_builtin = cover.bg_image?.kind === 'builtin' ? cover.bg_image.id : undefined
    // A stable identity for exactly these bytes (see image.key in cover_worker.ts)
    const image_key = (opts?.image_override ? 'override' : quality) + ':' + cover_bg_key(cover)
    // Deep-clone: `cover.form` is Vue-reactive, and a shallow spread (cover_form_for_render)
    // leaves nested values (e.g. the blurb doc) wrapped in Proxies — postMessage's structured
    // clone rejects Proxy objects outright, so the worker call must get plain data only.
    // The font bytes ride along only when the set differs from the last one posted (they're
    // expensive to structured-clone, and the worker keeps them so identities stay stable for its
    // cache). Checked and recorded with no await before the post, so two concurrent renders can
    // never both assume the other one sent them
    const send_fonts = fonts_key !== sent_fonts_key
    sent_fonts_key = fonts_key
    const result = await client.send({
        action: 'generate',
        fonts_key,
        ...send_fonts && {fonts: cover_fonts},
        form: cloneDeep(cover_form_for_render(cover, blueprint, page_count)),
        image: image && {data: image.data, type: image.type, key: image_key},
        ...image_builtin !== undefined && {image_builtin},
        ...quality === 'preview' && {image_max_dpi: PREVIEW_MAX_DPI},
        ...typst_substitutions !== undefined && {typst_substitutions},
        format,
        ...split_pages && {split_pages},
    }) as CoverRenderResult
    render_cache.push({key, result})
    if (render_cache.length > RENDER_CACHE_SIZE){
        render_cache.shift()
    }
    return result
}


// The printable cover PDF: the full wraparound (front + spine + back as one page), or the front
// and back as two pages for a cover printed that way (see cover_prints_split) — 'preview'
// quality for the on-screen preview, 'final' for the stored version's printable cover.pdf
export async function render_cover_pdf(blueprint:Blueprint, page_count:number,
        quality:CoverQuality, fonts?:CustomFont[], share_url?:string):Promise<Uint8Array> {
    return (await render_cover(blueprint, page_count, fonts,
        {quality, ...share_url !== undefined && {share_url}})).data as Uint8Array
}


// The cover as SVG text — the whole wraparound and its individual panels — for a preview's cover
// and for building a 3D picture of the book (see app/tools/example_images/). Goes through the
// same render_cover() as every other cover, at preview quality since neither is printed.
// `share_url` is the link any auto-copyright block on the back carries
export async function render_cover_panels(blueprint:Blueprint, page_count:number,
        share_url?:string):Promise<{wraparound:string, front:string, back:string, spine?:string}> {
    const result = await render_cover(blueprint, page_count, undefined,
        {format: 'svg', quality: 'preview', ...share_url !== undefined && {share_url}})
    return {wraparound: result.data as string, front: result.front as string,
        back: result.back as string,
        ...result.spine !== undefined && {spine: result.spine as string}}
}


// The whole cover a desktop's preview last showed (one standalone SVG), with the design and cover
// config it was rendered from. Kept for the thumbnail beside the cover options, which never
// renders a cover for its own sake. Phones keep nothing: they preview only on request, and
// holding and decoding a cover beside the editor costs memory they may not have
const previewed_cover = shallowRef<{design_id:string, cover:string, svg:string}|null>(null)


export function remember_previewed_cover(design_id:string, cover_json:string, svg:string):void{
    // Keep a preview's cover, given the cover config it was rendered from as cover_json() was at
    // the start of the render (the user can edit the cover while it renders)
    previewed_cover.value = {design_id, cover: cover_json, svg}
}


export function cover_json(cover:CoverConfig|null):string{
    // A cover config's identity, for telling whether a rendered cover still shows it
    return JSON.stringify(cover)
}


export function previewed_cover_svg(design_id:string|null, cover:CoverConfig|null):string|null{
    // The last previewed cover's SVG, if it was rendered from this design's current cover
    const previewed = previewed_cover.value
    if (!previewed || !cover || previewed.design_id !== design_id
            || previewed.cover !== cover_json(cover)){
        return null
    }
    return previewed.svg
}


export function builtin_bg_800_url(id:string):string{
    // The URL of bookcover's 800px copy of a builtin background, small enough to show as is
    return asset_path(ASSETS_PREFIX, BACKGROUNDS_DIR, BG_PREVIEW_800_DIR, id)
}


export function vector_bg_color(cover:CoverConfig):string{
    // The colour a vector background is drawn over and tinted from, as a CSS colour: the cover's
    // bg_color, else bookcover's default tint for a vector
    const bg_color = cover.form['bg_color']
    return (typeof bg_color === 'string' && hex_override_to_hsl(bg_color)) || VECTOR_BG_AUTO_COLOR
}


export async function vector_bg_svg(cover:CoverConfig):Promise<string|null>{
    // A cover's builtin vector background as the whole wraparound SVG, coloured as bookcover
    // colours it (see vector_bg_color), or null when it has none. A background image takes
    // precedence over a vector, as it does in a render. Everything read from the cover is read
    // before the first await, so a reactive caller tracks all of it
    const id = cover.form['bg_vector_id']
    const design = typeof id === 'string' && !cover.bg_image ? find_vector_background(id) : null
    const base = vector_bg_color(cover)
    const svg = design && await load_vector_background_svg(design.id)
    if (!design || !svg){
        return null
    }
    return recolor_vector_svg(svg, generate_palette(base, design.color_count, design.scheme))
}


// Build the full form preset for a design's first cover: blank widget values with the book's
// title (or first passage reference), the first included Bible book's icon as the background
// design, a minimal blurb crediting paper.bible, and the blueprint's own size fields
export function default_cover_preset(blueprint:Blueprint):Record<string, unknown> {
    // make_blank_form_values returns the live FormState shape — drop the bg_image binary slot
    const {bg_image: _, ...blank} = make_blank_form_values()
    const form:Record<string, unknown> = blank

    // Title from the design's name, falling back to the first passage's reference ("Titus"
    // etc). Seeded, not owned — it keeps following the design's name until the user edits it
    // here or in the cover editor (see apply_name_to_cover)
    form[COVER_TITLE_KEY] = default_title(blueprint)

    // Rear blurb: the AUTO-COPYRIGHT marker (same one the interior "Copyright" page uses),
    // resolved to the design's full attribution statement at render time (render_cover here,
    // the server compile in compile.ts). gen_copyright_typst appends its own "Created with
    // paper.bible" line when the blueprint's app_link is set
    form['blurb'] = {type: 'doc', content: [{type: 'paragraph', content: [
        {type: 'text', text: COPYRIGHT_MARKER}]}]}

    // Home printers and some services can't reach the paper edge, so default the white-margin
    // matte on for those (the user can still turn it off in the cover widget)
    const prints_to_edge = cover_prints_to_edge(blueprint.service_id)
    form['home_print_margin'] = !prints_to_edge

    // Bookcover's own default (3% of trim height) sits the title too close to the top edge for
    // paper.bible's presets — seeded here as an explicit form value, same reasoning as
    // margin_back below
    form['title_margin_top'] = 8

    // Narrow books (interior trim under 5.5") get a tighter back-panel margin — bookcover's own
    // default (a percentage of face height) leaves too little width for the blurb on a small
    // back panel. Seeded once here at creation as an explicit form value, so it's independent
    // of whatever bookcover's default happens to be; it's a normal form field afterwards (the
    // user can change it in the cover editor, and it doesn't follow later page-size changes)
    const trim = resolve_reading_trim(blueprint)
    if (convert_unit(trim.width, trim.unit, 'inch') < 5.5){
        form['margin_back'] = 3
    }

    // The white matte eats into the cover, so widen the front/back panel margins too — takes
    // precedence over the narrow-trim margin_back above
    if (!prints_to_edge){
        form['margin_front'] = 10
        form['margin_back'] = 7
    }

    // Size fields always mirror the blueprint (the widget's size UI is hidden when embedded),
    // with the current page-count guess standing in for the not-yet-compiled interior
    return cover_form_for_render(
        {form, bg_image: null, font_families: [], title_custom: false}, blueprint,
        page_count_guess())
}


// A dark shade of a hex colour for text on it: the same hue (unless that would be olive, see
// TITLE_SHADE_OLIVE_HUES), saturation capped, lightness fixed (see TITLE_SHADE_LIGHTNESS). Done
// here rather than with bookcover-core's chroma-based helpers, which would bring chroma-js into
// the main-thread bundle
export function dark_shade(hex:string):string {
    const [own_hue, sat] = hex_to_hsl(hex)
    const olive = own_hue > TITLE_SHADE_OLIVE_HUES[0] && own_hue < TITLE_SHADE_OLIVE_HUES[1]
    const hue = !olive ? own_hue
        : own_hue < TITLE_SHADE_OLIVE_SPLIT ? TITLE_SHADE_WARM_HUE : TITLE_SHADE_COOL_HUE
    const s = Math.min(sat, TITLE_SHADE_MAX_SATURATION) / 100
    const l = TITLE_SHADE_LIGHTNESS / 100
    // Standard HSL to RGB, one channel at a time
    const a = s * Math.min(l, 1 - l)
    const channel = (n:number) => {
        const k = (n + hue / 30) % 12
        const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
        return Math.round(value * 255).toString(16).padStart(2, '0')
    }
    return '#' + channel(0) + channel(8) + channel(4)
}


// Set a cover form's title to a picture story's heading laid out in lines (see story_titles.ts):
// big lines at one size, small ones at a fraction of it, with a gap that clears the deepest line
// above any gap, all shrunk together by bookcover to fit (title_shrink_together)
export function apply_title_lines(form:Record<string, unknown>, lines:readonly StoryTitleLine[])
        :void{
    // bookcover has three title lines; a layout never has more
    const sized = lines.slice(0, 3).map(line => ({text: line.text,
        size: line.small ? STORY_TITLE_BIG * STORY_TITLE_SMALL : STORY_TITLE_BIG}))
    for (const [i, key] of ['title1', 'title2', 'title3'].entries()){
        form[key] = sized[i]?.text ?? ''
        form[`${key}_size`] = sized[i]?.size ?? COVER_TITLE_SIZE
    }
    const biggest = Math.max(...sized.map(line => line.size))
    form['title_spacing'] = Math.max(STORY_TITLE_GAP_MIN * biggest, ...sized.slice(0, -1).map(line =>
        line.size * (DESCENDERS.test(line.text) ? STORY_TITLE_GAP_DESCENDERS : STORY_TITLE_GAP_PLAIN)))
    form['title_shrink_together'] = true
}


// Give a cover form's spine title the front title's weight, letter-spacing and colour (bookcover
// already gives it the title's font), rather than its own bold, unspaced, automatic colour. An
// automatic title colour leaves the spine automatic too, contrasted against what's behind it
export function match_spine_title(form:Record<string, unknown>):void{
    form['spine_title_weight'] = form['title1_weight']
    form['spine_title_tracking'] = form['title1_tracking']
    form['spine_title_color'] = form['title1_color'] ?? null
}


// The book every passage of a design is from, or null for passages from several books (or none):
// the presets theme a cover to a book only when it's the design's one book, so a whole Bible or a
// Gospels set gets the generic photo, pattern and icon rather than its first book's
function single_book(blueprint:Blueprint):string|null {
    const [book, ...others] = new Set(get_passages(blueprint).map(passage => passage.book))
    return book && !others.length ? book : null
}


// Build the form for the new-design wizard's Photo / Pattern / Icon / Minimal presets, plus the
// photo preset's background (see seed_cover_preset).
// No I/O: the photo preset only picks a reference here, bytes (a small copy for preview, the
// original for a real render) are fetched by the caller. `photo` (a picture story's or
// illustrated Bible's own section image) is the background of the picture styles (see
// PICTURE_COVERAGE), which without one are drawn as the regular style they stand in for; the
// photo, pattern and icon are themed to the design's book when it has just one (see
// single_book). `picture_story` sets the title,
// subtitle and author fonts to a picture story's own (see picture_story_cover_font) and the
// icon style's icon (the painted style's stand-in until there's a picture) to a picture story's
function build_cover_preset_form(kind:CoverPreset, blueprint:Blueprint,
        photo:CoverBgImage|null, picture_story:boolean)
        :{form:Record<string, unknown>, bg_image:CoverBgImage|null} {

    // A picture style's regular counterpart, which sets everything the picture doesn't replace
    const regular = is_picture_preset(kind) ? PICTURE_PRESET_STAND_IN[kind] : kind

    // Base: blank values plus the title from the first passage, its book's icon and a credit
    // blurb (icon preset uses this as-is)
    const form = default_cover_preset(blueprint)
    const passage = get_passages(blueprint)[0]
    const book = single_book(blueprint)
    // A named part of the Bible's own design (see GROUP_THEMES)
    const books = canonical_books(get_passages(blueprint).map(item => item.book))
    const group = book_group(books)
    const theme = group && GROUP_THEMES[group]

    // Common to all designs: a bigger front title than bookcover's default (see COVER_TITLE_SIZE)
    form['title1_size'] = COVER_TITLE_SIZE

    // The photo and full front styles' title sits nearer the top (see PHOTO_TITLE_MARGIN_TOP)
    if (regular === 'photo'){
        form['title_margin_top'] = PHOTO_TITLE_MARGIN_TOP
    }

    // A picture story's title, subtitle and author in its playful font where the language
    // allows (the spine follows them in bookcover), with a regular-weight subtitle rather than
    // bookcover's bold, which reads as a label at its size. The rear blurb keeps bookcover's
    // default. Text bookcover colours itself is plain black or white, whichever reads better on
    // what's behind it, rather than a tint taken from the picture
    if (picture_story){
        const font = picture_story_cover_font(blueprint.bibles)
        form['title1_font'] = font
        form['subtitle_font'] = font
        form['author_font'] = font
        form['subtitle_weight'] = 400
        form['auto_text_tint'] = false
    } else {
        // Otherwise a regular title spaced widely, over a smaller light subtitle spaced a little
        // less (the author follows the subtitle's font). bookcover drops the spacing for scripts
        // it would break apart
        form['title1_font'] = PRESET_FONT
        form['title1_weight'] = 400
        form['title1_tracking'] = TRACKING_OPTIONS.wider
        form['subtitle_font'] = PRESET_FONT
        form['subtitle_weight'] = 300
        form['subtitle_size'] = 0.85
        form['subtitle_tracking'] = TRACKING_OPTIONS.wide
    }

    // A picture story's or illustrated Bible's own picture is the background of the picture
    // styles, each placing it its own way (see PICTURE_COVERAGE), with the title set higher above
    // it where it starts a third of the way down (see STORY_BAND_TITLE_MARGIN_TOP and
    // ILLUSTRATED_BAND_TITLE_MARGIN_TOP). Over the whole front, the text of a picture whose top
    // it would hide or be lost in sits at the bottom instead (see PICTURE_TEXT_AT_BOTTOM).
    // Minimal ink places it as the painted style does, on plain white paper instead
    if (photo && (is_picture_preset(kind) || kind === 'minimal')){
        const placed = kind === 'minimal' ? 'painted' : kind
        const minimal = kind === 'minimal'
        form['bg_image_coverage'] = PICTURE_COVERAGE[placed]
        const at_bottom = placed === 'full_front'
            && PICTURE_TEXT_AT_BOTTOM[picture_key(photo) ?? '']
        // The painted inset ends a sixth from the bottom, leaving room there for the subtitle
        // (a story's reference, an illustrated Bible's translation) under the picture
        if (at_bottom || placed === 'painted'){
            form['subtitle_position'] = 'bottom'
            if (at_bottom === 'both'){
                form['title_position'] = 'bottom'
            }
        }
        // Minimal ink's paper: white, rather than bookcover's colour complementing the picture
        if (minimal){
            form['bg_color'] = MINIMAL_PAPER
        }
        // A picture story's two thirds and painted styles: the title higher above the picture,
        // on a gradient of the background colour under diagonal lines (see STORY_BG_PATTERN),
        // with the back's blurb straight on that rather than on a box of its own. Minimal ink
        // leaves the paper plain
        if (picture_story && placed !== 'full_front'){
            form['title_margin_top'] = STORY_BAND_TITLE_MARGIN_TOP
            if (!minimal){
                form['bg_color_gradient'] = true
                form['pattern_id'] = STORY_BG_PATTERN
            }
            form['blurb_bg_color'] = null
            // On two thirds, the reference under the title (see STORY_BAND_SUBTITLE_MARGINS) and a
            // wave across the picture's top with the text above it to one side (see
            // STORY_TWO_THIRDS_EDGE)
            if (placed === 'two_thirds'){
                Object.assign(form, STORY_BAND_SUBTITLE_MARGINS, STORY_TWO_THIRDS_EDGE)
                for (const field of ['title', 'subtitle', 'author']){
                    if (form[`${field}_position`] === 'top'){
                        form[`${field}_alignment`] = STORY_WAVE_SIDE
                    }
                }
            }
        } else if (placed === 'two_thirds'){
            form['title_margin_top'] = ILLUSTRATED_BAND_TITLE_MARGIN_TOP
        }
        return {form, bg_image: photo}
    }

    // The pattern and icon styles' background is tinted per the first included passage's book
    // grouping (a named part of the Bible's first book's, but for those with their own tint),
    // with the title in a dark shade of that tint
    const tint_book = group ? books[0] : passage?.book
    const bg_color = theme?.color ?? (tint_book && BOOK_BG_COLOR[tint_book])
    if (bg_color && (regular === 'pattern' || regular === 'icon')){
        form['bg_color'] = bg_color
        form['title1_color'] = dark_shade(bg_color)
    }

    if (regular === 'pattern'){
        // Full-cover vector background suited to the part of the Bible or the book (no icon
        // overlay — the background carries the motif itself) over a gradient of the background
        // colour, with a single line framing the front in the title's colour (else bookcover's
        // automatic colour)
        form['bg_vector_id'] = theme?.vector
            ?? ((book && BOOK_BG_VECTOR[book]) || DEFAULT_BG_VECTOR)
        form['bg_color_gradient'] = true
        form['pattern_id'] = BORDER_PATTERN_PREFIX + PATTERN_FRAME
        if (bg_color){
            form['pattern_color'] = form['title1_color']
        }
        return {form, bg_image: null}
    }
    if (regular === 'icon' || regular === 'minimal'){
        // The same layout for both: the icon of a picture story, a part of the Bible or the
        // book (a cross for other sets of books) at bookcover's full size, its top margin setting
        // it a little below the middle of the front (bookcover fits the icon into the space under
        // the margin, so a bigger margin also shrinks it), inside a fret frame
        form['icon_id'] = picture_story ? default_cover_icon(undefined, true)
            : theme ? theme.icon
            : passage && !book ? MULTI_BOOK_ICON
            : default_cover_icon(book ?? undefined, false)
        form['icon_size'] = 1
        form['icon_margin_top'] = 20
        form['pattern_id'] = BORDER_PATTERN_PREFIX + ICON_FRAME
        if (regular === 'icon'){
            // The frame in the title's colour (else bookcover's automatic colour), on a gradient
            // of the background colour. The icon's colour is left for bookcover to derive from
            // the background
            if (bg_color){
                form['pattern_color'] = form['title1_color']
            }
            form['bg_color_gradient'] = true
        } else {
            // Little ink for home printing: the blank white background, with the icon and frame
            // in black (as a framed title page prints by default)
            form['icon_color'] = MINIMAL_INK
            form['pattern_color'] = MINIMAL_INK
        }
        return {form, bg_image: null}
    }
    if (regular === 'photo'){
        // A background themed to the part of the Bible or the design's one book, falling back
        // to a fixed default for other sets of books or none, across the whole spread unless its subject would then miss the
        // front, with the text at the bottom where the subject fills the top
        const filename = theme?.photo ?? ((book && BOOK_BG_PHOTO[book]) || DEFAULT_BG_PHOTO)
        form['bg_image_coverage'] = FRONT_ONLY_BG_PHOTOS.has(filename) ? 'front' : 'full'
        if (BOTTOM_TITLE_BG_PHOTOS.has(filename)){
            form['title_position'] = 'bottom'
            form['subtitle_position'] = 'bottom'
        }
        return {form, bg_image: {kind: 'builtin', id: filename}}
    }
    return {form, bg_image: null}
}


// Seed a cover config for one of the new-design wizard's cover styles — a complete
// form the user refines later in the cover widget (DialogCoverEditor round-trips cover.form
// through cover_form_for_render on open, so any full form shape here reopens cleanly there).
// The photo preset references a builtin stock/thematic background directly — no fetch, no
// upload, it's already durably hosted in the public assets bucket (as is a `photo` from the image
// collection, see build_cover_preset_form)
export function seed_cover_preset(kind:CoverPreset, blueprint:Blueprint,
        photo:CoverBgImage|null = null, picture_story = false):CoverConfig{
    const {form, bg_image} = build_cover_preset_form(kind, blueprint, photo, picture_story)
    match_spine_title(form)
    return {form, bg_image, font_families: [], title_custom: false}
}


// Carry a design's name through to the cover's printed title, unless the user has set that
// title themselves, in capitals if the title was, and on one line (see followed_cover_fields).
// A blank name is skipped — it would wipe the cover's title rather than track it (what the name
// falls back to *is* the cover title, see resolve_design_name)
export function apply_name_to_cover(blueprint:Blueprint):void{
    const name = blueprint.name.trim()
    if (name && blueprint.cover && !blueprint.cover.title_custom){
        Object.assign(blueprint.cover.form,
            followed_cover_fields(blueprint.cover.form, name, blueprint.bibles[0]))
    }
}


// Render a wizard cover-selection card straight to an SVG string (front panel only, no Storage
// upload — this is a disposable preview, not a saved cover). The caller passes the design the
// wizard would create (build_new_blueprint, as Create builds it), so the card shows exactly that
// design's cover; only the image copy (bookcover's 800px one for a builtin, the smaller one of a
// collection image) and output format (svg) differ. A builtin's colours still come from
// bookcover's baked table by its id (render_cover passes it), so they match the real cover's
export async function render_wizard_cover_preview(blueprint:Blueprint):Promise<string> {
    const bg_image = blueprint.cover?.bg_image
    let image_override:{data:Uint8Array, type:string}|undefined
    if (bg_image?.kind === 'builtin'){
        image_override = {data: await fetch_bytes_from(builtin_bg_800_url(bg_image.id)),
            type: bg_mime_for(bg_image.id)}
    }
    const result = await render_cover(blueprint, page_count_guess(), undefined,
        {format: 'svg', quality: 'preview', ...image_override && {image_override}})
    return result.front as string
}


// Snapshot a blueprint's cover for an immutable version: a custom bg image is re-uploaded
// under the version's own Storage prefix (mirroring plan_version_fonts), so regeneration
// never depends on the user's mutable image library. A builtin needs no snapshot at all — it's
// an immutable, publicly-hosted asset already, referenced by id rather than any mutable path.
// Returns the CoverConfig to freeze on the version doc plus the upload to send once the doc
// exists (Storage rules require that ordering)
export function plan_version_cover(design_id:string, blueprint:Blueprint)
        :{frozen:CoverConfig|null, copies:AssetCopy[]} {
    const cover = blueprint.cover
    if (!cover){
        return {frozen: null, copies: []}
    }
    const frozen = cloneDeep(toRaw(cover))
    // A builtin or collection background is already durably hosted in public, so it's kept as
    // a reference rather than snapshotted
    if (!cover.bg_image || cover.bg_image.kind !== 'custom'){
        return {frozen, copies: []}
    }
    const path = to_version_asset(cover.bg_image.path, design_id)
    frozen.bg_image = {kind: 'custom', path, hash: cover.bg_image.hash}
    return {frozen, copies: [{from: cover.bg_image.path, to: path,
        content_type: bg_mime_for(path)}]}
}
