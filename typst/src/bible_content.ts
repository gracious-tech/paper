
// Stateful Bible-content layer: owns a single fetch-client + collection + a cache of fetched
// Typst books, and resolves a user Blueprint into a fully-resolved TypstRequest. The same
// instance backs both the in-browser app (which also reads `collection` for its UI) and the
// server (Node) pipeline, so a Blueprint "just works" in either place with no extra fetch code.

import {FetchClient, PassageReference} from '@gracious.tech/fetch-client'

import {LruCache, estimate_bytes, escape_typst, emphasize_sentences} from './helpers.js'
import {resolve_page_config, typst_unit, usable_length, cover_in_interior} from './trim.js'
import {prose_to_typst, replace_copyright_marker} from './prose.js'
import {gen_copyright_typst} from './copyright.js'
import {resolve_icon} from './icon_cache.js'
import {prefetch_images, resolve_passage_image} from './image_cache.js'
import {content_images, framed_image_crops, framed_image_variants, is_frame_style}
    from './framed_images.js'
import {with_large_images} from './image_copies.js'
import {is_border_id} from 'bookcover-core'
import {BORDERS_TYPST_FILE, BORDERS_TYPST_BYTES} from './content_title.js'
import {inject_study_notes} from './content_notes.js'
import {max_chapter_in_content} from './content_passage.js'
import {detect_font_fallbacks} from './fonts_detect.js'
import {resolve_lang} from './lang.js'
import {resolve_design_name, get_cover_title} from './blueprint_doc.js'
import {doc_translator, doc_language} from './doc_strings.js'
import {SPACING_SCALE} from './consts.js'
import {toc_candidates, story_reference} from './toc.js'
import {slide_splits, split_slide_text} from './verse_split.js'
import {SectionHeadingsSource, passage_with_section_headings} from './section_headings.js'
import {chapter_parts, continues} from './chapter_parts.js'
import {cover_bound_in} from './cover.js'

import type {CjkVariant, FontStyle} from 'typst-fonts'
import type {QuoteState} from './helpers.js'
import type {SlideSplits} from './verse_split.js'
import type {BibleCollection, BibleBookTypst, BibleBookTxt, DistDescription, GetResourcesItem,
    } from '@gracious.tech/fetch-client'
import type {Blueprint, ContentPassage, ContentCustom, ContentPictureStory, PictureStorySlide,
    TypstRequest, TypstContentItem, TypstPassage, TypstTitlePage, TypstCustomPage,
    TypstPictureStory, TypstPictureStorySlide, BiblePassageData, TypstNotesFile,
    ProgressFn, TitlepageConfig, TextDir, ContentPassageImage, TypstPassageImage} from './types.js'
import type {FrameImageFn, FrameStyle, FramedCrop} from './framed_images.js'


// Default Bible content API endpoint (production fetch.bible)
const DEFAULT_ENDPOINT = 'https://v1.fetch.bible/'

// Footnotes/study notes can never resolve smaller than this, however low a user sets
// Blueprint.footnote_size or font_size — below this print type stops being reliably legible
const MIN_FOOTNOTE_SIZE_PT = 6


// Options for constructing a BibleContent instance
export interface BibleContentOptions {
    // Bible content API endpoint (ignored if `collection` is supplied)
    endpoint?:string
    // Reuse an already-loaded collection (e.g. the app shares its own) instead of fetching one
    collection?:BibleCollection
    // Coarse progress reporting (which book is being fetched)
    on_progress?:ProgressFn
    // Byte cap for the fetched books/notes caches (LRU eviction); omitted = unbounded, which
    // suits the browser (one session, few translations) — long-lived servers should set a cap
    cache_max_bytes?:number
    // Re-fetch a book/notes file when its cache entry is older than this many ms; omitted = keep
    // until LRU-evicted. Book content is effectively static, so this mainly bounds how long a
    // long-lived server can serve a book after it's corrected/removed upstream
    cache_ttl_ms?:number
    // Re-fetch the collection manifest (list of available translations) when older than this many
    // ms; omitted = fetch once, keep forever. Ignored when a collection was injected via
    // `collection`
    manifest_ttl_ms?:number
    // Told of fetch.bible data that fails validation (it's fetch.bible's to fix), which is
    // otherwise done without, as if it weren't published
    on_malformed?:(error:Error) => void
}


// Resolve a translation's declared CJK region variant from its fetch.bible manifest metadata
// (script:'Hans'|'Hant' + optional region:'HK', both ISO 15924/3166-1), when the manifest
// states it unambiguously — undefined falls through to sampled-text detection in
// detect_font_fallbacks. Japanese/Korean are resolved from the language code alone (kana/hangul
// already make them unambiguous to detect from text, so there's nothing for script/region to
// disambiguate); Hong Kong vs Taiwan Traditional Chinese share the same characters and so can
// never be told apart from sampled text alone — 'Hant' without a declared 'HK' region defaults
// to 'TC', matching resolve_fallback_chain's own default when no manifest tag exists at all.
export function resolve_declared_cjk_variant(
    resource:GetResourcesItem|undefined,
):CjkVariant|undefined {
    if (!resource) {
        return undefined
    }
    if (resource.language === 'jpn') {
        return 'JP'
    }
    if (resource.language === 'kor') {
        return 'KR'
    }
    if (resource.script === 'Hans') {
        return 'SC'
    }
    if (resource.script === 'Hant') {
        return resource.region === 'HK' ? 'HK' : 'TC'
    }
    return undefined
}


// A translation's own text direction, as fetch.bible declares it (see TypographyConfig.dir)
function own_dir(resources:Record<string, GetResourcesItem>, bible:string):TextDir {
    return resources[bible]?.direction ?? 'ltr'
}


// The document's text direction: the translations' own when they agree, else LTR, so adding a
// translation never flips the book around (see TypographyConfig.dir)
function document_dir(blue:Blueprint, resources:Record<string, GetResourcesItem>):TextDir {
    const dirs = blue.bibles.slice(0, 2).map(bible => own_dir(resources, bible))
    return dirs.length && dirs.every(dir => dir === 'rtl') ? 'rtl' : 'ltr'
}


// A picture-story slide's clean prose (no verse numbers, headings or notes) in one translation.
// Where the slide cuts a verse (see slide_splits), it's assembled verse by verse so that verse can
// be cut; the verses' strings join exactly as the passage form joins them
export function story_passage_text(instance:BibleBookTxt, ref:PassageReference, lang:string,
        splits:SlideSplits):string {
    if (!splits.start && !splits.end && !splits.drop_first) {
        return instance.get_passage_from_ref(ref,
            {attribute: false, verse_nums: false, headings: false, notes: false})
    }
    const verses = instance.get_list_from_ref(ref).map(verse => ({
        chapter: verse.chapter,
        verse: verse.verse,
        text: verse.content.filter(part => typeof part === 'string').join(''),
    }))
    return split_slide_text(verses, lang, splits)
}


// Fill in language names fetch.bible's manifest promises but has shipped without (`tig` had no
// `local` in 2026-10), since fetch-client sorts by them unguarded and one bad entry then breaks
// the whole language list. Falls back to the other name, else the language code
// TODO Temporary workaround: remove (with its constructor hook and test) once fetch.bible's
//     manifest is fixed upstream to always include both names
export function repair_manifest(text:string):string {
    const manifest = JSON.parse(text) as {languages?:Record<string, Record<string, unknown>>}
    for (const [code, lang] of Object.entries(manifest.languages ?? {})) {
        const local = typeof lang['local'] === 'string' && lang['local'] ? lang['local'] : null
        const english = typeof lang['english'] === 'string' && lang['english']
            ? lang['english'] : null
        lang['local'] = local ?? english ?? code
        lang['english'] = english ?? local ?? code
    }
    return JSON.stringify(manifest)
}


// fetch-client parses a book's JSON itself, so a body that arrives cut short (reported once from
// Safari, which usually rejects a truncated read rather than resolving with it) surfaces as a bare
// SyntaxError naming no file. Name the file, so further reports tell one broken upstream file
// (always the same URL) apart from connections dropped mid-download (any URL)
export function describe_parse_failure(error:unknown, collection:BibleCollection, bible:string,
        book:string, format:'typst'|'txt'):unknown {
    if (!(error instanceof SyntaxError)) {
        return error
    }
    const url = collection.get_book_url(bible, book, format)
    return new SyntaxError(`Unparseable Bible book ${url}: ${error.message}`)
}


// Whether a fetch-client failure means fetch.bible doesn't have the file. Its bucket answers a
// missing path with an HTML page and a 200, which fetch-client then fails to parse as JSON,
// while its dev server gives a 404
export function is_missing_file(error:unknown):boolean {
    return error instanceof SyntaxError
        || (error instanceof Error && error.message.startsWith('404 '))
}


// Resolves user Blueprints into TypstRequests, fetching + caching Bible content as needed
// How one resolve frames its painted/torn images: the frame function, the style, and each image's
// crop and variant number (see framed_images.ts)
interface Framing {
    frame:FrameImageFn
    style:FrameStyle
    crops:(FramedCrop|null)[]
    variants:Map<object, number>
}


// How one resolve lays out its images: the shape they take beside text when the design crops
// them (see book_image_shape; null to keep each image's own), and how they're framed
interface ImageResolve {
    shape:number|null
    framing:Framing|null
}


// The shapes some collections' images are cropped to when a design crops images to fit, by
// collection id (see ImageCredit), in place of their own
const COLLECTION_SHAPES:Record<string, number> = {
    // Its pictures are 16:9 video stills; trimmed at the sides for more height, which keeps the
    // figures near their edges (that 3:2 would cut into)
    wildbible: 16 / 10,
}


// The shape every image beside text takes when the design crops images to fit
// (Blueprint.image_crop), so no two differ: its first image's, as its collection shapes it
// (COLLECTION_SHAPES) or else its own. Null when the design doesn't crop, or has no image to go by
async function book_image_shape(blue:Blueprint):Promise<number|null> {
    const first = content_images(blue)[0]
    if (!blue.image_crop || !first) {
        return null
    }
    const collection = first.credit?.collection
    if (collection && collection in COLLECTION_SHAPES) {
        return COLLECTION_SHAPES[collection]!
    }
    try {
        return (await resolve_passage_image(first, 'shape'))?.shape ?? null
    } catch {
        // Its own resolve reports the failed download; the rest are shown whole meanwhile
        return null
    }
}


// An image's bytes for embedding, framed when `images.framing` says so, and the shape it's laid
// out at. An image carrying its `original` is already a processed copy (the browser framed it,
// e.g. for a version built before the server framed builds), so it's never framed twice
async function resolve_framed_image(image:ContentPassageImage, id:string, images:ImageResolve)
        :Promise<TypstPassageImage|null> {
    const resolved = await resolve_passage_image(image, id)
    if (!resolved) {
        return null
    }
    const shape = images.shape ?? resolved.shape
    const {framing} = images
    const variant = framing?.variants.get(image)
    if (!framing || variant === undefined || image.original) {
        return {...resolved, shape}
    }
    const bytes = await framing.frame(resolved.bytes, framing.style, variant,
        framing.crops[variant] ?? null)
    return {filename: resolved.filename.replace(/\.\w+$/, '.jpg'), bytes, shape}
}


export class BibleContent {

    private client:FetchClient|null
    private _collection:BibleCollection|null
    private endpoint:string
    private on_progress?:ProgressFn
    private manifest_ttl_ms:number|null
    // When the collection was last fetched (0 = never), for manifest_ttl_ms staleness checks
    private manifest_fetched = 0
    // Cache of fetched Typst books, keyed `${bible}_${book}` (LRU, shared budget with notes —
    // notes files are small in practice so books dominate the cap)
    private books_typst:LruCache<BibleBookTypst>
    // Cache of fetched plain-text books, keyed `${bible}_${book}` (used by picture stories, which
    // want clean prose with no verse numbers/headings/footnotes — the txt format has none)
    private books_txt:LruCache<BibleBookTxt>
    // Cache of fetched study notes files, keyed `${resource}_${book}` (null = none available)
    private notes_cache:LruCache<TypstNotesFile|null>
    // Study-notes resources' metadata (language, direction), fetched with the collection — empty
    // when the collection was injected, leaving resolve_notes_locale to fall back on the id
    private notes_resources:Record<string, GetResourcesItem> = {}

    // Frames a painted/torn image once its bytes are fetched (see FrameImageFn): a canvas version
    // in the browser, sharp on the server. Left null, images are embedded as they are
    frame_image:FrameImageFn|null = null

    // fetch.bible's shared section headings, for Blueprint.standard_headings and the app's own
    // titling of sections and stories
    readonly section_headings:SectionHeadingsSource

    constructor(opts:BibleContentOptions = {}) {
        this._collection = opts.collection ?? null
        this.endpoint = opts.endpoint ?? DEFAULT_ENDPOINT
        this.section_headings = new SectionHeadingsSource(this.endpoint,
            opts.cache_ttl_ms ?? null, opts.on_malformed)
        // remember_fetches disabled — books_typst/notes_cache already cache (and bound) the
        // parsed content, so fetch-client's own raw-text cache would just grow unbounded on
        // top of it for no benefit while entries are live, and defeat cache_max_bytes once
        // they're evicted
        this.client = this._collection
            ? null
            : new FetchClient({endpoints: [this.endpoint], remember_fetches: false})
        if (this.client) {
            // Repair the manifest before fetch-client parses it (see repair_manifest)
            // TODO Temporary: remove once fetch.bible's manifest is fixed upstream
            const requester = this.client.requester
            const request = requester.request.bind(requester)
            requester.request = async (url:string) => {
                const text = await request(url)
                return url.endsWith('manifest.json') ? repair_manifest(text) : text
            }
        }
        this.on_progress = opts.on_progress
        this.manifest_ttl_ms = opts.manifest_ttl_ms ?? null
        const cache_ttl_ms = opts.cache_ttl_ms ?? null
        this.books_typst = new LruCache(opts.cache_max_bytes ?? null, cache_ttl_ms)
        this.books_txt = new LruCache(opts.cache_max_bytes ?? null, cache_ttl_ms)
        this.notes_cache = new LruCache(opts.cache_max_bytes ?? null, cache_ttl_ms)
    }

    // Fetch the Bible collection. Must be awaited before use, and is cheap to re-await: it
    // no-ops unless the collection is missing or older than manifest_ttl_ms (long-lived
    // servers re-init per compile to pick up newly published translations eventually)
    async init():Promise<void> {
        if (!this.client) {
            // Collection was injected by the caller — nothing to fetch or refresh
            return
        }
        const stale = this.manifest_ttl_ms !== null
            && Date.now() - this.manifest_fetched > this.manifest_ttl_ms
        if (!this._collection || stale) {
            const fetched = await this.client.fetch_collection()
            this._collection = fetched.bibles
            this.notes_resources = fetched.notes.get_resources({object: true})
            this.manifest_fetched = Date.now()
        }
    }

    // The underlying collection, exposed so the app can drive its UI from the same instance
    get collection():BibleCollection {
        if (!this._collection) {
            throw new Error('BibleContent.init() must be awaited before use')
        }
        return this._collection
    }

    // Load a translation's extras (local book names, words-of-Jesus support)
    async load_translation(bible:string):Promise<{wj_markup:boolean}> {
        const extra = await this.collection.fetch_translation_extras(bible)
        return {wj_markup: extra.wj_markup}
    }

    // Fetch fetch.bible's short descriptions of a language's translations, keyed by translation
    // id (every part optional, and a translation not listed has none). Empty for a language
    // without any, as most are, and when the collection was injected, as there's no client to
    // fetch with
    async fetch_bible_descriptions(language:string):Promise<Record<string, DistDescription>> {
        if (!this.client){
            return {}
        }
        try {
            return await this.client.fetch_bible_descriptions(language)
        } catch (error) {
            if (is_missing_file(error)){
                return {}
            }
            throw error
        }
    }

    // Fetch (and cache) the Typst content for one book of one translation, or null if the book
    // is unavailable in that translation. on_fetch, if given, is called (with the book's display
    // name) instead of the instance's own on_progress, letting resolve() report i/total context
    // that this method alone doesn't have
    async fetch_book(
        bible:string, book:string, on_fetch?:(label:string) => void,
    ):Promise<BibleBookTypst|null> {
        const key = `${bible}_${book}`
        const cached = this.books_typst.get(key)
        if (cached) {
            return cached
        }
        const meta = this.collection.get_books(bible, {object: true})[book]
        if (!meta?.available) {
            return null
        }
        if (on_fetch) {
            on_fetch(meta.name)
        } else {
            this.on_progress?.({stage: 'fetch', label: meta.name})
        }
        const instance = await this.collection.fetch_book(bible, book, 'typst')
            .catch((error:unknown) => {
                throw describe_parse_failure(error, this.collection, bible, book, 'typst')
            })
        this.books_typst.set(key, instance, estimate_bytes(instance))
        return instance
    }

    // Fetch (and cache) the plain-text content for one book, or null if unavailable. Used by
    // picture stories, which render clean prose rather than the marked-up Typst format
    async fetch_book_txt(
        bible:string, book:string, on_fetch?:(label:string) => void,
    ):Promise<BibleBookTxt|null> {
        const key = `${bible}_${book}`
        const cached = this.books_txt.get(key)
        if (cached) {
            return cached
        }
        const meta = this.collection.get_books(bible, {object: true})[book]
        if (!meta?.available) {
            return null
        }
        if (on_fetch) {
            on_fetch(meta.name)
        } else {
            this.on_progress?.({stage: 'fetch', label: meta.name})
        }
        const instance = await this.collection.fetch_book(bible, book, 'txt')
            .catch((error:unknown) => {
                throw describe_parse_failure(error, this.collection, bible, book, 'txt')
            })
        this.books_txt.set(key, instance, estimate_bytes(instance))
        return instance
    }

    // Fetch (and cache) a book's study notes file for the given resource (e.g. 'eng_tyndale'),
    // or null if unavailable. Never throws — a missing/unreachable notes file just means no
    // notes for that book, not a broken PDF
    async fetch_notes(resource:string, book:string):Promise<TypstNotesFile|null> {
        const key = `${resource}_${book}`
        if (this.notes_cache.has(key)) {
            return this.notes_cache.get(key)!
        }
        let result:TypstNotesFile|null = null
        try {
            const res = await fetch(`${this.endpoint}notes/${resource}/typst/${book}.json`)
            if (res.ok) {
                result = await res.json() as TypstNotesFile
            }
        } catch {
            // Network/parse failure — degrade gracefully (no notes) but don't cache the miss,
            // so a later resolve on a long-lived instance can retry
            return null
        }
        this.notes_cache.set(key, result, estimate_bytes(result))
        return result
    }

    // Pre-fetch every Typst book the blueprint's passages need (keeps the live preview snappy)
    async prefetch(blue:Blueprint):Promise<void> {
        const books = [...new Set(blue.content
            .filter((i):i is ContentPassage => i.type === 'passage')
            .map(i => i.book))]
        const jobs:Promise<unknown>[] = []
        for (const bible of blue.bibles) {
            for (const book of books) {
                jobs.push(this.fetch_book(bible, book))
            }
        }
        await Promise.all(jobs)
    }

    // Resolve a Blueprint into a fully-resolved TypstRequest, fetching any missing content.
    // custom_font_styles is a family -> style lookup for the caller's custom (user-uploaded)
    // fonts, which aren't in the curated typst-fonts manifest so their style can't otherwise be
    // detected — only blue.font_text's entry (if any) is actually used, since font_fallbacks
    // detection is keyed off the body font's style. on_progress overrides the instance's own (set
    // via the constructor), letting a single shared BibleContent report progress per-call rather
    // than only for whichever callback it was constructed with. share_url is this document's
    // production design/version URL, woven into any auto-copyright block as a link + QR code when
    // the blueprint opts in (blue.design_link). page_count is the caller's best current estimate
    // of the finished document length, used only when blue.margin_gutter_auto is on to size the
    // binding gutter added to the inner margin (a thicker book needs a deeper gutter); it falls
    // back to a mid-range guess when the caller has nothing better (e.g. the server fallback)
    async resolve(
        blue:Blueprint, custom_font_styles?:Record<string, FontStyle>, on_progress?:ProgressFn,
        share_url?:string, page_count?:number, doc_name?:string,
    ):Promise<TypstRequest> {
        const progress = on_progress ?? this.on_progress
        progress?.({stage: 'start'})

        // Before anything reads the images, as framing and downloads go by each image and its url
        blue = with_large_images(blue)

        // Each translation's own book names, which titles, running heads and the contents name
        // books by. The app loads them as a translation is picked, but a server compile or
        // preview starts cold and would otherwise name every book in English. Cached by the
        // collection's requester, so only the first compile of a translation fetches. Best-effort:
        // one that can't be fetched keeps English names rather than failing the document
        await Promise.all(blue.bibles.filter(bible => bible).map(async bible => {
            try {
                await this.collection.fetch_translation_extras(bible)
            } catch {
                // English names it is
            }
        }))

        // License metadata for the copyright statement (computed once, shared by custom pages)
        const resources = this.collection.get_resources({object: true})

        // Distinct downloads the content needs, so fetch progress can report "downloading N of M"
        // rather than just a bare book name. Passages take a book in the Typst format and story
        // slides in plain text, each a download (and a cache) of its own
        const typst_books = new Map<string, [string, string]>()
        const txt_books = new Map<string, [string, string]>()
        for (const item of blue.content) {
            if (item.type === 'passage') {
                for (const bible of blue.bibles) {
                    typst_books.set(`${bible}_${item.book}`, [bible, item.book])
                }
            } else if (item.type === 'picture_story') {
                // Each passage slide fetches its book from the primary translation, plus the
                // second one (when selected) for the stacked second-translation body
                for (const slide of item.slides) {
                    if (slide.mode === 'passage' && slide.book) {
                        for (const bible of blue.bibles.slice(0, 2)) {
                            txt_books.set(`${bible}_${slide.book}`, [bible, slide.book])
                        }
                    }
                }
            }
        }
        // Only what will actually download: not cached, and a book the translation has
        const downloads = (books:Map<string, [string, string]>, cache:LruCache<unknown>) =>
            [...books].filter(([key, [bible, book]]) => !cache.has(key)
                && this.collection.get_books(bible, {object: true})[book]?.available).length
        const fetch_total = downloads(typst_books, this.books_typst)
            + downloads(txt_books, this.books_txt)
        let fetch_i = 0
        const report_fetch = (label:string) => {
            fetch_i += 1
            progress?.({stage: 'fetch', i: fetch_i, total: fetch_total, label})
        }

        // Resolve the global title-page style config once, and the icon color it needs (icon
        // recoloring happens once per icon below, ahead of the request-level config)
        const titlepage_color_icon = blue.titlepage_color_icon ?? '#000000'

        // The images' shape beside text, and how painted/torn images are framed as they're
        // resolved, when this instance frames them
        const shape = await book_image_shape(blue)
        const images:ImageResolve = {shape, framing: this.frame_image
            && is_frame_style(blue.image_style)
            ? {frame: this.frame_image, style: blue.image_style,
                crops: framed_image_crops(blue, shape, page_count),
                variants: framed_image_variants(blue)}
            : null}

        // The contents page's lines (see toc_candidates), from the first one only. Each item it
        // lists tags its first page with a toc_id (its own id) for the assembler to number
        const toc_item = blue.content.find(item => item.type === 'toc')
        const toc_lines = toc_item
            ? toc_candidates(blue.content, toc_item,
                ref => this.collection.reference_to_string(ref, blue.bibles[0]))
                .filter(line => line.listed)
            : []
        const targets = new Set(toc_lines.map(line => line.id))

        // Every image downloads ahead, several at once, while the items below resolve in order
        void prefetch_images(blue.content.flatMap(item => item.type === 'passage'
            ? [item.image?.url]
            : item.type === 'picture_story' ? item.slides.map(slide => slide.image?.url) : [])
            .filter((url):url is string => !!url))

        // Chapters opening on title pages of their own (see chapter_parts), as "Chapter N" in the
        // document's language
        const chapter_pages = blue.show_chapters && blue.show_chapters_style === 'titlepage'
        const translate = doc_translator(doc_language(blue, resources))
        const chapter_title = (chapter:number) => translate('doc.chapter', {n: chapter})

        // Map supported content items (study notes/crossrefs are not yet supported, skipped)
        const items:TypstContentItem[] = []
        // The last passage, which the next may carry straight on from. Only a story between them
        // breaks the run, not a title or custom page
        let previous:ContentPassage|null = null
        for (const item of blue.content) {
            const first_index = items.length
            if (item.type === 'passage' || item.type === 'picture_story') {
                // A passage's/story's own title, auto-shown as a full title page immediately
                // before it when the document-wide passage_title setting is set to 'titlepage'.
                // A null title falls back to the item's own reference (e.g. "Genesis"); '' stays
                // explicitly suppressed (see effective_passage_title)
                const own_title = item.type === 'passage'
                    ? this.effective_passage_title(blue, item)
                    : this.effective_picture_story_title(blue, item)
                if (blue.passage_title === 'titlepage' && own_title.trim()) {
                    items.push(await this.gen_title_page(
                        {title: own_title, title_subtitle: item.title_subtitle,
                            title_icon: item.title_icon},
                        titlepage_color_icon))
                }
                // A passage continuing the one before isn't where the reading starts, so its
                // opening chapter is marked like any other
                const carries_on = item.type === 'passage' && !!previous
                    && continues(previous, item)
                previous = item.type === 'passage' ? item : null
                if (item.type === 'picture_story') {
                    items.push(await this.gen_picture_story_item(
                        blue, item, resources, images, report_fetch))
                } else if (chapter_pages) {
                    // Each chapter as a passage of its own after its title page, the first
                    // keeping the title the whole passage resolves to (not its first chapter's
                    // reference)
                    const parts = chapter_parts(item, blue.show_chapters_first || carries_on)
                    for (const [i, part] of parts.entries()) {
                        if (part.chapter !== null) {
                            items.push(await this.gen_title_page(
                                {title: chapter_title(part.chapter), title_subtitle: '',
                                    title_icon: null},
                                titlepage_color_icon))
                        }
                        items.push(await this.gen_passage_item(blue,
                            i ? part.passage : {...part.passage, title: own_title}, resources,
                            images, carries_on || i > 0, report_fetch))
                    }
                } else {
                    items.push(await this.gen_passage_item(
                        blue, item, resources, images, carries_on, report_fetch))
                }
            } else if (item.type === 'title') {
                items.push(await this.gen_title_page(item, titlepage_color_icon))
            } else if (item.type === 'custom') {
                items.push(this.gen_custom_item(blue, item, resources, share_url))
            } else if (item === toc_item) {
                const title = item.title
                    ?? doc_translator(doc_language(blue, resources))('doc.contents')
                items.push({type: 'toc', title, entries: toc_lines.map(line =>
                    ({text: line.text, group: line.group, target: line.id}))})
            }
            const first = items[first_index]
            if (first && targets.has(item.id) && first.type !== 'toc' && first.type !== 'lines') {
                first.toc_id = item.id
            }
        }

        const font_text2 = blue.font_text2 ?? blue.font_text
        // font_size2 is a multiple of the primary text size (1 = match)
        const font_size2 = blue.font_size * blue.font_size2
        // footnote_size is also a multiple of the primary text size, floored so a small
        // font_size combined with a low ratio can't compound into illegible notes
        const footnote_size = Math.max(MIN_FOOTNOTE_SIZE_PT, blue.font_size * blue.footnote_size)

        // Document language comes from the primary translation; the second translation only
        // carries its own where the two actually differ (see resolve_lang)
        const lang = resolve_lang(resources[blue.bibles[0]]?.language)
        const second_lang = blue.bibles[1]
            ? resolve_lang(resources[blue.bibles[1]]?.language)
            : null
        const lang2 = second_lang === lang ? null : second_lang
        // Direction likewise, but taken from what fetch.bible declares rather than derived from
        // the language code, and the document's own may differ from either translation's (see
        // TypographyConfig.dir)
        const dir = document_dir(blue, resources)
        const first_dir = own_dir(resources, blue.bibles[0])
        const dir1 = blue.bibles[1] && first_dir !== dir ? first_dir : null
        const second_dir = blue.bibles[1] ? own_dir(resources, blue.bibles[1]) : null
        const dir2 = second_dir === dir ? null : second_dir
        const notes = blue.notes ? this.resolve_notes_locale(blue.notes) : null

        const titlepage = this.gen_titlepage_config(blue)

        // Collect every resolved passage image's bytes into one asset map, keyed by the virtual
        // filename generated Typst source references (see gen_passage_image in content_passage.ts)
        const assets:Record<string, Uint8Array> = {}
        // The frames' Typst module, which every title page imports when they have a frame
        if (titlepage.frame) {
            assets[BORDERS_TYPST_FILE] = BORDERS_TYPST_BYTES
        }
        for (const item of items) {
            if (item.type === 'passage' && item.image) {
                assets[item.image.filename] = item.image.bytes
            } else if (item.type === 'picture_story') {
                for (const slide of item.slides) {
                    if (slide.image) {
                        assets[slide.image.filename] = slide.image.bytes
                    }
                }
            }
        }

        return {
            // PDF metadata + download filename. Callers compiling a version pass its frozen
            // display name (which already resolved the content-derived fallback); without one
            // we can still resolve the two halves the blueprint carries itself
            title: doc_name?.trim()
                || resolve_design_name(blue.name, get_cover_title(blue.cover), ''),
            page: resolve_page_config(blue, page_count),
            typography: {
                font_text: blue.font_text,
                font_text2,
                font_headings: blue.font_headings ?? blue.font_text,
                font_headings2: blue.font_headings ?? font_text2,
                font_fallbacks: detect_font_fallbacks(
                    items, blue.font_text, custom_font_styles?.[blue.font_text], 0,
                    resolve_declared_cjk_variant(resources[blue.bibles[0]])),
                font_fallbacks2: detect_font_fallbacks(
                    items, font_text2, custom_font_styles?.[font_text2], 1,
                    blue.bibles[1] ? resolve_declared_cjk_variant(resources[blue.bibles[1]])
                        : undefined),
                font_size: `${blue.font_size}pt`,
                font_size2: `${font_size2}pt`,
                footnote_size: `${footnote_size}pt`,
                lang,
                lang2,
                dir,
                dir1,
                dir2,
                notes_lang: notes && notes.lang !== lang ? notes.lang : null,
                notes_dir: notes && notes.dir !== dir ? notes.dir : null,
                line_height: blue.line_height,
                line_height2: blue.line_height2,
                spacing: SPACING_SCALE[blue.spacing],
                justify: blue.justify,
                hyphenate: blue.hyphenate,
                poetry_outdent: blue.poetry_outdent,
                text_color: blue.text_color,
            },
            titlepage,
            features: {
                show_chapters: blue.show_chapters,
                show_chapters_style: blue.show_chapters_style,
                show_chapters_first: blue.show_chapters_first,
                chapter_label: doc_translator(doc_language(blue, resources))('doc.chapter'),
                show_verses: blue.show_verses,
                show_wj: blue.show_wj,
                show_wj_color: blue.show_wj_color,
                show_wj_bold: blue.show_wj_bold,
                show_wj_italic: blue.show_wj_italic,
                show_markings: blue.show_markings,
            },
            content: items,
            max_chapter: max_chapter_in_content(items),
            arrangement: blue.booklet ? 'booklet' : 'book',
            last_item_at_end: blue.last_item_at_end,
            sheet_bound: cover_in_interior(blue),
            cover_bound: cover_bound_in(blue),
            running_pages: blue.running_pages,
            running_headings: blue.running_headings,
            running_position: blue.running_position,
            running_align: blue.running_align,
            booklet_portrait: blue.booklet_portrait,
            image_style: blue.image_style,
            image_crop: blue.image_crop,
            story_layout: blue.story_layout,
            story_alternate: blue.story_alternate,
            story_text2: blue.story_text2,
            assets,
        }
    }

    // Build the resolved Typst content for each translation of a passage
    private async gen_passage_bibles(
        blue:Blueprint, passage:ContentPassage, resources:Record<string, GetResourcesItem>,
        report_fetch?:(label:string) => void,
    ):Promise<BiblePassageData[]> {
        const ref = new PassageReference(passage)
        const bibles:BiblePassageData[] = []
        const doc_dir = document_dir(blue, resources)

        // Collect content for each selected translation that has this book available
        for (const bible of blue.bibles) {
            const instance = await this.fetch_book(bible, passage.book, report_fetch)
            if (!instance) {
                continue
            }
            const dir = own_dir(resources, bible)
            // Each translation headed in its own language's shared headings where that book has
            // them, else its own. Hidden headings aren't spliced in at all, since their cuts would
            // break paragraphs that the shared breakdown starts a section within
            const sections = blue.standard_headings && blue.show_headings
                ? (await this.section_headings.fetch(doc_language({bibles: [bible]}, resources)))
                    ?.get_sections(passage.book)
                : []
            bibles.push({
                content: sections?.length
                    ? passage_with_section_headings(instance, ref, sections)
                    : instance.get_passage_from_ref(ref, {attribute: false}),
                dir: dir === doc_dir ? null : dir,
            })
        }

        // Guarantee at least one entry so the renderer always has content to work with
        if (!bibles.length) {
            bibles.push({content: ''})
        }

        // Splice study notes into the primary translation only — footnotes render once per page
        // regardless of column/alternate layout, so injecting into a second translation too
        // would duplicate every note
        if (blue.notes) {
            const notes_file = await this.fetch_notes(blue.notes, passage.book)
            if (notes_file) {
                bibles[0]!.content = inject_study_notes(bibles[0]!.content, notes_file, ref)
            }
        }

        return bibles
    }

    // Convert a passage content item to its Typst equivalent
    private async gen_passage_item(
        blue:Blueprint, passage:ContentPassage, resources:Record<string, GetResourcesItem>,
        images:ImageResolve, carries_on:boolean, report_fetch?:(label:string) => void,
    ):Promise<TypstPassage> {
        // Computed once regardless of passage_title mode, since progress_label always needs it
        const reference = this.passage_reference(blue, passage)
        // A null title falls back to the reference itself; '' stays explicitly suppressed
        const effective_title = passage.title ?? reference
        // Inline heading mode only — 'titlepage' mode is handled by injecting a separate
        // synthetic TypstTitlePage item before this one (see resolve())
        const show_heading = blue.passage_title === 'heading' && effective_title.trim() !== ''
        const image = passage.image
            ? await resolve_framed_image(passage.image, passage.id, images)
            : null

        // Heading-mode icon — 'titlepage' mode renders its own via the synthetic title page, so
        // this is only for the inline heading. Recolored with the same icon color as title pages;
        // a failed fetch just drops the icon rather than breaking the whole document
        let passage_icon:string|null = null
        if (show_heading && passage.title_icon) {
            try {
                passage_icon = await resolve_icon(
                    passage.title_icon, blue.titlepage_color_icon ?? '#000000')
            } catch {
                passage_icon = null
            }
        }
        return {
            type: 'passage',
            bibles: await this.gen_passage_bibles(blue, passage, resources, report_fetch),
            image,
            multi_layout: blue.bibles_layout,
            multi_align: blue.bibles_align,
            half_blank: blue.half_blank,
            show_headings: blue.show_headings,
            headings_font: blue.font_headings ?? blue.font_text,
            headings_bold: blue.show_headings_bold,
            headings_italic: blue.show_headings_italic,
            headings_size: blue.show_headings_size,
            headings_color: blue.show_headings_color,
            headings_align: blue.show_headings_align,
            spacing: SPACING_SCALE[blue.spacing],
            // Regular translator footnotes are disabled while study notes are on
            show_footnotes: blue.notes ? false : blue.show_footnotes,
            lines: blue.lines,
            // null = auto-detect by book, true = 2 columns, false = single column
            columns: blue.columns === null ? 'auto' : (blue.columns ? 2 : 1),
            column_gap: `${usable_length(blue.column_gap)}${typst_unit(blue.margin_unit)}`,
            book: passage.book,
            book_name: this.book_name(blue.bibles[0], passage.book),
            book_name2: blue.bibles[1] ? this.book_name(blue.bibles[1], passage.book) : null,
            start_chapter: passage.start_chapter ?? 1,
            continues: carries_on,
            passage_title: show_heading ? effective_title : null,
            passage_subtitle: show_heading && passage.title_subtitle ? passage.title_subtitle : null,
            passage_icon,
            progress_label: reference,
        }
    }

    // A book's display name in the given translation, falling back to its code
    private book_name(bible:string|undefined, book:string):string {
        return this.collection.get_books(bible, {object: true})[book]?.name ?? book
    }

    // A passage's reference string in the primary translation (e.g. "Genesis 1:1-5") — the
    // basis for progress_label always, and for the title fallback below when title is null
    private passage_reference(blue:Blueprint, passage:ContentPassage):string {
        return this.collection.reference_to_string(new PassageReference(passage), blue.bibles[0])
    }

    // A passage's title, resolving a null ("auto") title to its own reference. '' is left as
    // '' — that's the explicit "no heading" state, distinct from null
    private effective_passage_title(blue:Blueprint, passage:ContentPassage):string {
        return passage.title ?? this.passage_reference(blue, passage)
    }

    // A picture story's reference (see story_reference), or null with no passage-mode slides
    private picture_story_reference(blue:Blueprint, story:ContentPictureStory):string|null {
        return story_reference(story.slides,
            ref => this.collection.reference_to_string(ref, blue.bibles[0]))
    }

    // A picture story's title, resolving a null ("auto") title to its own reference, or '' (no
    // heading) if it has no passage-mode slides to derive one from
    private effective_picture_story_title(blue:Blueprint, story:ContentPictureStory):string {
        if (story.title !== null) {
            return story.title
        }
        return this.picture_story_reference(blue, story) ?? ''
    }

    // Convert a picture-story content item to its Typst equivalent. A passage slide renders clean
    // prose from the plain-text format (no verse numbers/headings/footnotes); when a second bible
    // is selected, the same passage in that translation is also resolved (body2), stacked below
    // the first (see gen_picture_story). A text slide is prose-converted from its rich-text doc
    // and never has a second body (it's free text, not tied to a translation). When
    // blue.story_emphasis is on, passage prose auto-italicizes questions and emboldens
    // exclamations (enlarged + colored per blue.story_emphasis_color), except a second
    // translation shown as a reference (blue.story_text2), which stays plain. Layout
    // (single/grid), image-side alternation and the reference's size are decided at generate
    // time, not here — see gen_picture_story in content_picture_story.ts
    private async gen_picture_story_item(
        blue:Blueprint, story:ContentPictureStory, resources:Record<string, GetResourcesItem>,
        images:ImageResolve, report_fetch?:(label:string) => void,
    ):Promise<TypstPictureStory> {
        const doc_dir = document_dir(blue, resources)
        const first_dir = own_dir(resources, blue.bibles[0])
        // Each translation's language, for finding sentence boundaries in a verse two slides share
        const lang = resolve_lang(resources[blue.bibles[0]]?.language)
        const lang2 = blue.bibles[1] ? resolve_lang(resources[blue.bibles[1]]?.language) : lang
        const slides:TypstPictureStorySlide[] = []
        // Carried across slides (one array per translation, mutated in place by
        // emphasize_sentences) so dialogue split across slides — e.g. one slide per verse — is
        // still recognized as a quote once it resumes on a later slide that never itself opens one
        const quote_state:QuoteState = []
        const quote_state2:QuoteState = []
        for (const [i, slide] of story.slides.entries()) {
            // Image bytes, keyed per slide so virtual filenames never collide
            const image = slide.image
                ? await resolve_framed_image(slide.image, `${story.id}_${i}`, images)
                : null

            let body:string|null = null
            let body2:string|null = null
            if (slide.mode === 'passage' && slide.book) {
                const ref = new PassageReference(slide)
                const splits = slide_splits(story.slides, i)
                // Clean prose from the primary translation's plain-text format
                const instance = await this.fetch_book_txt(blue.bibles[0], slide.book, report_fetch)
                const text = instance ? story_passage_text(instance, ref, lang, splits) : ''
                body = blue.story_emphasis
                    ? emphasize_sentences(text, blue.story_emphasis_color, quote_state)
                    : escape_typst(text)
                // The primary translation's own direction where the document runs the other way
                // (a set rule has to enclose the whole paragraph, hence the scope). Not when the
                // translation lacks the book: an empty body is what leaves the slide image-only
                if (body && first_dir !== doc_dir) {
                    body = `#[#set text(dir: ${first_dir})\n${body}\n]`
                }

                // Second translation (when selected), same passage, rendered below the first
                if (blue.bibles[1]) {
                    const instance2 =
                        await this.fetch_book_txt(blue.bibles[1], slide.book, report_fetch)
                    const text2 = instance2 ? story_passage_text(instance2, ref, lang2, splits) : ''
                    body2 = blue.story_emphasis && blue.story_text2 === 'equal'
                        ? emphasize_sentences(text2, blue.story_emphasis_color, quote_state2)
                        : escape_typst(text2)
                }
            } else if (slide.mode === 'text') {
                body = prose_to_typst(slide.doc, false, doc_dir)
            }

            slides.push({image, body, body2})
        }
        return {type: 'picture_story', slides}
    }

    // Resolve the document-wide title-page style config (shared by every title page: standalone
    // ContentTitle items and passages auto-showing a title page alike)
    private gen_titlepage_config(blue:Blueprint):TitlepageConfig {
        return {
            font: blue.titlepage_font ?? blue.font_text,
            // A frame id this version doesn't know is drawn as no frame rather than failing
            frame: blue.titlepage_frame && is_border_id(blue.titlepage_frame)
                ? blue.titlepage_frame : null,
            color_text: blue.titlepage_color_text ?? '#000000',
            color_frame: blue.titlepage_color_frame ?? '#000000',
            text_size: blue.titlepage_text_size,
            icon_size: blue.titlepage_icon_size,
            always: blue.titlepage_always,
            blank_back: blue.titlepage_blank_back,
        }
    }

    // Build a TypstTitlePage from anything with title/title_subtitle/title_icon — used both for
    // standalone ContentTitle items and the synthetic title page auto-inserted before a passage
    // when blue.passage_title === 'titlepage' (see resolve())
    private async gen_title_page(
        source:{title:string, title_subtitle:string, title_icon:string|null},
        color_icon:string,
    ):Promise<TypstTitlePage> {
        // Resolve the Iconify ID (or raw SVG) to a recolored SVG; ignore a failed fetch so a bad
        // icon ID never breaks the whole document (the title just renders without an icon)
        let icon:string|null = null
        if (source.title_icon) {
            try {
                icon = await resolve_icon(source.title_icon, color_icon)
            } catch {
                icon = null
            }
        }

        return {
            type: 'title',
            title: source.title,
            subtitle: source.title_subtitle,
            icon,
        }
    }

    // A study-notes resource's Typst language and direction, from its fetch.bible metadata. An
    // unlisted resource (an injected collection, or one since withdrawn) falls back on the
    // language its id is prefixed with (`eng_tyndale`), read as LTR
    private resolve_notes_locale(notes:string):{lang:string, dir:TextDir} {
        const resource = this.notes_resources[notes]
        return {
            lang: resolve_lang(resource?.language ?? notes.split('_')[0]),
            dir: resource?.direction ?? 'ltr',
        }
    }

    // Convert a custom (rich text) content item to its Typst equivalent
    private gen_custom_item(
        blue:Blueprint, custom:ContentCustom, resources:Record<string, GetResourcesItem>,
        share_url?:string,
    ):TypstCustomPage {
        // Blank lines are kept here (unlike a story slide) — a custom page lays out as written
        let markup = prose_to_typst(custom.doc, true, document_dir(blue, resources))

        // Replace the AUTO-COPYRIGHT marker with the generated copyright block
        markup = replace_copyright_marker(markup, gen_copyright_typst(blue, resources, share_url))

        // Position is applied by the renderer (top/middle/bottom of the page)
        return {
            type: 'custom',
            content: markup,
            position: custom.position,
        }
    }
}
