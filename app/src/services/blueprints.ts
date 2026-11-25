
import {PassageReference, books_ordered} from '@gracious.tech/fetch-client'
import {cloneDeep} from 'lodash-es'
import {make_blueprint_schema, prose_to_text, get_cover_title_from_form, COVER_TITLE_KEY,
    books_title, doc_language} from 'paper-bible-typst'
import {get_service, get_common_sizes} from 'printing-services'

import {content} from '@/services/content'
import {blue} from '@/services/state'
import {generate_token} from '@/services/utils'

import {count_phrase, translate, locale, locale_was_picked} from '@/services/i18n'
import {read_stored, write_stored} from '@/services/stored'

import type {Blueprint, ContentItem, ContentCustom, ContentPassage, ContentPictureStory,
    ContentTitle, ContentToc, MeasureUnit} from '@/services/types'
import type {Translate} from '@/services/i18n'


// The primary translation of the user's most recently edited design of their own, kept current
// from the designs list by init_designs() — null until that loads, and for a user with none
let last_used_bible:string|null = null


// Record the translation the user's latest design is read in (see last_used_bible)
export function set_last_used_bible(id:string|null):void{
    last_used_bible = id
}


// The translation a new design starts in: the one the user last used, so a Bible they switched
// to carries over to their next design, else the recommended one for their language. That's the
// app's language when they picked it by hand, else the browser's own preference order (which
// fetch-client reads itself when given none) — not the app's language regardless, since a
// browser language the app has no UI catalog for falls back to English, but still has Bibles
export function default_bible():string{
    if (last_used_bible && last_used_bible in content.translations){
        return last_used_bible
    }
    const languages = locale_was_picked() ? [locale.value, ...navigator.languages] : []
    return content.collection.get_preferred_resource(languages).id
}


// Default blueprint for 1st use, reset, and base for saved old blueprint versions
export function get_default_blueprint():Blueprint{

    return {

        // Blank is normal — the displayed name falls back to the cover title, then to the
        // design's derived name_auto (see resolve_design_name)
        name: '',

        // Cover (null = no cover)
        cover: null,

        // Printing
        service_id: 'home',
        size_id: 'a4',
        binding_type: 'paperback',
        ink_type: 'bw',
        paper_type: 'white',
        custom_unit: 'mm',
        custom_trim_width: 152,
        custom_trim_height: 229,
        custom_bleed: 0,
        custom_spine: 0,
        booklet: true,
        booklet_portrait: false,
        cover_split: false,

        // Content
        content: [],
        last_item_at_end: false,
        bibles: [default_bible()],
        bibles_layout: 'columns',
        bibles_align: 'paragraph',

        // Features
        show_headings: true,
        show_headings_bold: true,
        show_headings_italic: false,
        show_headings_size: 0.9,
        show_headings_color: null,
        show_headings_align: 'start',
        standard_headings: false,
        show_chapters: true,
        show_chapters_style: 'inline',
        show_chapters_first: true,
        show_verses: true,
        running_pages: true,
        running_headings: true,
        running_position: 'header',
        running_align: 'outer',
        show_footnotes: true,
        show_wj: false,
        show_wj_color: '#cc0000',
        show_wj_bold: false,
        show_wj_italic: false,
        show_markings: true,
        lines: 'medium',
        notes: null,
        half_blank: null,
        passage_title: 'heading',

        // Style. Body-font default: Source Serif 4 — a transitional serif (Adobe, after
        // P.S. Fournier's 18th-century types). Picked as a deliberate middle ground: crisper
        // and more even than an old-style face like Crimson Pro, but softer and rounder than
        // something rigid like Times. Chosen mainly for space efficiency — its x-height
        // (0.475 em) is mid-range, so it reads comfortably at font_size 10 / line_height 1.35
        // with no per-font compensation, and at matched apparent size it sets ~10-13% fewer
        // pages than Crimson Pro (measured: Gospels+Acts and the whole NT). Crimson Pro
        // (x-height 0.420) and EB Garamond (0.400) are shorter: to read at the same size they
        // need ~+13% point size and a tighter line_height, which this one global default
        // can't express — and Crimson Pro has almost no Greek/Cyrillic anyway. The wizard
        // swaps in Noto Serif when a translation's language isn't one Source Serif 4 covers
        // — see font_default_for_bibles()
        font_text: 'Source Serif 4',
        font_text2: null,
        font_headings: null,

        font_size: 10,
        font_size2: 1,  // 2nd translation size as a multiple of font_size (1 = match)
        // Footnote/study-note size as a multiple of font_size (Typst's own built-in ratio is 0.85)
        footnote_size: 0.8,
        line_height: 1.35,
        line_height2: 1,  // 2nd translation's own leading as a multiple of line_height (1 = match)
        spacing: 'normal',

        justify: null,
        hyphenate: true,
        poetry_outdent: true,
        text_color: null,
        columns: null,
        story_emphasis: true,
        story_emphasis_color: '#4862ad',
        story_layout: 'single',
        story_alternate: false,
        story_text2: 'equal',

        // Title pages
        titlepage_frame: 'subtle',
        titlepage_color_text: null,
        titlepage_color_icon: null,
        titlepage_color_frame: null,
        titlepage_font: null,
        titlepage_text_size: 1,
        titlepage_icon_size: 1,
        titlepage_always: 'right',
        titlepage_blank_back: false,

        // Images
        image_style: 'padded',
        image_crop: true,

        // Spacing. Top/bottom margins are deeper than the sides: the foot needs thumb room to
        // hold the book (more even than the fore-edge), and the head has to fit the running
        // heading, which sits at the top by default (running_position).
        margin_unit: 'mm',
        margin_top: 20,
        margin_bottom: 20,
        margin_inner: 15,
        margin_outer: 15,
        margin_gutter_auto: true,
        column_gap: 6,

        // Legal
        public_domain: true,
        app_link: true,
        design_link: true,
    }
}


// ISO 639-3 codes of the common languages Source Serif 4 can set — everything Latin-script in
// mainstream use plus its Greek and Cyrillic coverage. Not exhaustive (Source Serif 4 has far
// more Latin-script coverage than this); a translation whose language isn't listed just gets
// Noto Serif instead, which is a fine fallback, and the compile pipeline still routes any
// non-Latin script to the right per-script Noto family regardless.
const SOURCE_SERIF_LANGS = new Set([
    // European (Latin)
    'eng', 'spa', 'por', 'fra', 'deu', 'ita', 'nld', 'dan', 'swe', 'nob', 'nno', 'nor', 'isl',
    'fin', 'est', 'lav', 'lit', 'pol', 'ces', 'slk', 'slv', 'hrv', 'bos', 'ron', 'hun', 'sqi',
    'cat', 'glg', 'eus', 'cym', 'gle', 'gla', 'bre', 'ltz', 'mlt', 'fao',
    // Greek and Cyrillic
    'ell', 'gre', 'grc', 'rus', 'ukr', 'bel', 'bul', 'mkd', 'srp', 'kaz', 'kir', 'tgk', 'mon',
    'tat', 'bak', 'chv',
    // Africa (Latin)
    'swa', 'swh', 'hau', 'yor', 'ibo', 'zul', 'xho', 'afr', 'sna', 'nya', 'sot', 'nso', 'tsn',
    'tso', 'ssw', 'nbl', 'ven', 'kin', 'run', 'lug', 'luo', 'kik', 'lin', 'kon', 'lua', 'umb',
    'kmb', 'mlg', 'som', 'wol', 'bam', 'ewe', 'aka', 'twi', 'fon', 'ful', 'orm',
    // Asia and Pacific (Latin)
    'ind', 'msa', 'zsm', 'jav', 'sun', 'tgl', 'fil', 'ceb', 'hil', 'ilo', 'war', 'vie', 'tur',
    'aze', 'tuk', 'uzb', 'tpi', 'hmo', 'bis', 'fij', 'smo', 'ton', 'mri', 'haw',
    // Americas (Latin)
    'hat', 'que', 'quz', 'quy', 'aym', 'ayr', 'grn', 'nhe',
])


// ISO 639-3 codes of the common languages Playpen Sans can set. Its Latin coverage is broad
// (Vietnamese, African letters like ɛ ɔ ŋ ɓ ɗ ƙ), plus monotonic Greek and Cyrillic, so it covers
// every language Source Serif 4's list does except polytonic Ancient Greek
const PLAYPEN_SANS_LANGS = new Set([...SOURCE_SERIF_LANGS].filter(lang => lang !== 'grc'))


// Whether every translation's language is in the given set (a translation that isn't loaded is
// guessed from its id, which is prefixed with its language code)
function bibles_in_langs(bibles:readonly string[], langs:ReadonlySet<string>):boolean{
    return bibles.every(bible => {
        return langs.has(content.translations?.[bible]?.language ?? bible.slice(0, 3))
    })
}


// The body-font default for a set of translations: "Source Serif 4" when every translation's
// language is one it commonly covers (see SOURCE_SERIF_LANGS), else "Noto Serif".
export function font_default_for_bibles(bibles:readonly string[]):string{
    return bibles_in_langs(bibles, SOURCE_SERIF_LANGS) ? 'Source Serif 4' : 'Noto Serif'
}


// The cover-font default for a picture story's translations: the playful "Playpen Sans" when
// every translation's language is one it covers (see PLAYPEN_SANS_LANGS), else "Noto Sans"
export function picture_story_cover_font(bibles:readonly string[]):string{
    return bibles_in_langs(bibles, PLAYPEN_SANS_LANGS) ? 'Playpen Sans' : 'Noto Sans'
}


// The stand-in for a translation fetch.bible no longer offers: the preferred one still offered in
// the same language (ids are prefixed with their ISO 639-3 code), or null if none is
function replacement_bible(id:string):string|null{
    const lang = id.slice(0, 3)
    const preferred = content.collection.get_preferred_resource([lang])?.id
    if (preferred && content.translations[preferred]?.language === lang){
        return preferred
    }
    return Object.values(content.translations).find(trans => trans.language === lang)?.id ?? null
}


// Swap each translation fetch.bible no longer offers for another in its language, dropping it if
// the language is gone too. A stand-in is skipped if the list already has it, but the list is
// otherwise kept as given. Shared by clean_blueprint() and clean_wizard_draft(), so a wizard draft
// and the blueprint rebuilt from it always agree on what replaced a withdrawn translation
export function replace_missing_bibles(bibles:readonly string[]):string[]{
    const result:string[] = []
    for (const id of bibles){
        if (id in content.translations){
            result.push(id)
            continue
        }
        const replacement = replacement_bible(id)
        if (replacement && !result.includes(replacement) && !bibles.includes(replacement)){
            result.push(replacement)
        }
    }
    return result
}


// Take untrusted input (e.g. Firestore doc data written by co-editors) and ensure a valid
// blueprint is returned — invalid/missing fields fall back to defaults, invalid content items
// are dropped (see the shared schema in paper-bible-typst). Cloned so the result never shares
// references with the input (ProseMirror docs pass through the schema by reference)
export function clean_blueprint(blueprint:unknown):Blueprint{
    const valid = cloneDeep(make_blueprint_schema(get_default_blueprint()).parse(blueprint))

    // Ensure bibles still exist
    valid.bibles = replace_missing_bibles(valid.bibles) as [string, ...string[]]
    if (!valid.bibles.length){
        valid.bibles.push(default_bible())
    }

    // Booklet (fold in half) only makes sense for self-managed printing (home/custom) —
    // real print services always expect false
    if (valid.service_id !== 'home' && valid.service_id !== 'custom'){
        valid.booklet = false
    }

    return valid
}


// Collect the distinct book codes referenced by all scripture in the content — both standalone
// passage items and the passage slides of picture stories — so book content can be preloaded and
// availability/attribution checks cover every passage the document shows
export function collect_passage_books(items:ContentItem[]):string[]{
    const books = new Set<string>()
    for (const item of items){
        if (item.type === 'passage'){
            books.add(item.book)
        } else if (item.type === 'picture_story'){
            for (const slide of item.slides){
                if (slide.mode === 'passage' && slide.book){
                    books.add(slide.book)
                }
            }
        }
    }
    return [...books]
}


// Whether a translation has zero available books in the given testament (common for NT-only/
// OT-only translations, or ones still being digitized)
function testament_unavailable(bible:string, testament:'ot'|'nt'):boolean{
    const books = content.books[bible]
    if (!books){
        return false
    }
    return !Object.values(books).some(book => book[testament] && book.available)
}


// One warning per translation missing at least one of the given books, naming exactly what's
// missing — a whole missing testament collapses to a single "Old/New Testament" label instead of
// listing every book, since translations are commonly NT-only, OT-only, or partly digitized.
// `t` is the caller's own useI18n() translator, since these strings mix translated labels with
// untranslated book/translation names
export function missing_book_warnings(
    book_ids:string[], bibles:readonly string[], t:Translate,
):string[]{
    const warnings:string[] = []
    for (const bible of bibles){
        const bible_books = content.books[bible]
        if (!bible_books){
            continue  // Not loaded yet
        }
        const missing = book_ids.filter(id => !bible_books[id]?.available)
        if (!missing.length){
            continue
        }

        // Collapse whichever testaments are entirely unavailable into a single label each
        const covered = new Set<string>()
        const labels:string[] = []
        for (const testament of ['ot', 'nt'] as const){
            const testament_missing = missing.filter(id => bible_books[id]?.[testament])
            if (testament_missing.length && testament_unavailable(bible, testament)){
                labels.push(testament === 'ot' ? t("common.old_testament") : t("common.new_testament"))
                for (const id of testament_missing){
                    covered.add(id)
                }
            }
        }
        for (const id of missing){
            if (!covered.has(id)){
                labels.push(bible_books[id]!.name)
            }
        }

        const trans = content.translations[bible]
        const name = trans?.name_local || trans?.name_english || bible
        warnings.push(t("svc.blueprint.missing_books", {bible: name, books: labels.join(', ')}))
    }
    return warnings
}


// Cheap boolean version of missing_book_warnings(), for disabling actions without building the
// full warning text
export function has_missing_books(book_ids:string[], bibles:readonly string[]):boolean{
    return bibles.some(bible => {
        const bible_books = content.books[bible]
        if (!bible_books){
            return false  // Not loaded yet
        }
        return book_ids.some(id => !bible_books[id]?.available)
    })
}


// How much of an unnamed custom page's text to use as its label before cutting it short
const CUSTOM_LABEL_MAX = 40


// Label for a custom page the user hasn't named: its opening words, so a content list of several
// unnamed pages still tells them apart. Cut at a word boundary so it doesn't end mid-word
function custom_label(item:ContentCustom):string{
    const text = prose_to_text(item.doc)
    if (!text){
        return translate('common.empty')
    }
    if (text.length <= CUSTOM_LABEL_MAX){
        return text
    }
    const cut = text.slice(0, CUSTOM_LABEL_MAX)
    const space = cut.lastIndexOf(' ')
    return `${space > 0 ? cut.slice(0, space) : cut}…`
}


// A new contents page, listing passages and stories by title (unless `passages` is false, when
// only title pages are listed until any are ticked in)
export function new_toc_item(passages = true):ContentToc{
    return {type: 'toc', id: generate_token(), title: null, label: 'title', passages, include: {},
        group: {}}
}


// Whether a new design of passages or picture stories opens with a contents page: when it holds
// several stories, or several passages printed professionally (at home, where every page costs
// paper, a text design has none)
export function wants_toc(items:ContentItem[], service_id:string):boolean{
    const count = (type:ContentItem['type']) => items.filter(item => item.type === type).length
    return count('picture_story') > 1 || (service_id !== 'home' && count('passage') > 1)
}


// Generate name for content item. `bible` defaults to the currently-open design's first bible
// (for use while editing `blue`) but callers summarising a *different* design (e.g. a list row)
// should pass that design's own bible instead. `abbreviate` shortens passage references (e.g.
// "Gen 1-3"), for compact previews
export function gen_content_name(item:ContentItem, bible=blue.bibles[0], abbreviate=false):string{
    if (item.type === 'passage'){
        return content.collection.reference_to_string(new PassageReference(item), bible, abbreviate)
    } else if (item.type === 'custom'){
        return item.name || custom_label(item)
    } else if (item.type === 'title'){
        return item.title
    } else if (item.type === 'picture_story'){
        return item.title || translate('options.content.picture_story')
    } else if (item.type === 'toc'){
        return item.title || translate('options.content.contents_page')
    }
    return translate('svc.blueprint.nameless')
}


// A picture story's reference, spanning its first to last passage-mode slide, or null if it has
// no passage-mode slides at all (a fully custom-text story has nothing to derive one from).
// Shared by content_preview() below and the picture-story editor's title placeholder
export function picture_story_reference(
    item:ContentPictureStory, bible=blue.bibles[0], abbreviate=false,
):string|null{
    const passages = item.slides.filter(slide => slide.mode === 'passage' && slide.book)
    if (!passages.length){
        return null
    }
    const range = PassageReference.from_refs(
        new PassageReference(passages[0]!), new PassageReference(passages.at(-1)!))
    return content.collection.reference_to_string(range, bible, abbreviate)
}


// Whether a content item is a passage selecting an entire book (all 4 range fields null) — the
// convention the new-design wizard's book picker uses (see new_design.ts) for "whole book"
function is_whole_book(item:ContentItem):item is ContentPassage{
    return item.type === 'passage' && item.start_chapter === null && item.start_verse === null
        && item.end_chapter === null && item.end_verse === null
}


// Abbreviated passage-only preview of a design's content, for a compact list-row subtitle —
// custom/title items (copyright notices, section titles, etc.) are deliberately omitted, since
// they're not what a user scans for when picking a design. Picture stories collapse to a single
// reference spanning their first to last referenced passage, or "Custom text" if they reference
// none at all. Whole-book passages that together cover an entire testament (or the whole canon)
// collapse further into a single "OT"/"NT"/"Whole bible" label rather than listing every book.
// `max` caps how many references are listed, ending with "… (+N)" for the rest
export function content_preview(items:ContentItem[], bible=blue.bibles[0], max=Infinity):string{
    const whole_books = new Set(items.filter(is_whole_book).map(item => item.book))
    const ot_ids = books_ordered.slice(0, 39)
    const nt_ids = books_ordered.slice(39)
    if (books_ordered.every(id => whole_books.has(id))){
        return translate('svc.blueprint.whole_bible')
    }
    const whole_ot = ot_ids.every(id => whole_books.has(id))
    const whole_nt = nt_ids.every(id => whole_books.has(id))
    const covered = new Set([...(whole_ot ? ot_ids : []), ...(whole_nt ? nt_ids : [])])

    // Items still needing their own reference label after any OT/NT collapsing above —
    // abbreviating (e.g. "Gen" instead of "Genesis") only earns its keep once several
    // references have to be packed onto one line, so skip it when there's just one
    const remaining = items.filter(item => {
        if (item.type === 'passage'){
            return !(is_whole_book(item) && covered.has(item.book))
        }
        return item.type === 'picture_story'
    })
    const abbreviate = (whole_ot ? 1 : 0) + (whole_nt ? 1 : 0) + remaining.length > 1

    const parts:string[] = []
    if (whole_ot){
        parts.push(translate('svc.blueprint.ot'))
    }
    if (whole_nt){
        parts.push(translate('svc.blueprint.nt'))
    }
    for (const item of remaining){
        if (item.type === 'passage'){
            parts.push(gen_content_name(item, bible, abbreviate))
        } else if (item.type === 'picture_story'){
            parts.push(picture_story_reference(item, bible, abbreviate)
                ?? translate('svc.blueprint.custom_text'))
        }
    }
    if (parts.length > max){
        return `${parts.slice(0, max).join(', ')}, … (+${parts.length - max})`
    }
    return parts.join(', ')
}


// Short label for a measurement unit as shown to the user — printing-services spells inches
// "inch", which is too long to sit beside a number in a chip or a hint
export function unit_label(unit:MeasureUnit):string{
    return unit === 'mm' ? 'mm' : 'in'
}


// Format a size's dimensions for display, e.g. "152 × 229 mm" or "6 × 9 in"
export function format_dims(width:number, height:number, unit:MeasureUnit):string{
    const fmt = (v:number) => unit === 'mm' ? String(Math.round(v)) : String(v)
    return `${fmt(width)} × ${fmt(height)} ${unit_label(unit)}`
}


// Resolve a blueprint's trim size (named or custom) to a display label, e.g. "A4 (210 × 297 mm)".
// `short` drops the dimensions when a named size is found (e.g. just "A4"), for compact chips —
// custom sizes have no name to fall back to, so they always show dimensions regardless
export function format_paper_size(
        blueprint:Pick<Blueprint, 'service_id'|'size_id'|'custom_unit'|'custom_trim_width'
            |'custom_trim_height'>, short=false):string{
    if (blueprint.size_id === ''){
        return format_dims(blueprint.custom_trim_width, blueprint.custom_trim_height,
            blueprint.custom_unit)
    }
    const use_common = blueprint.service_id === 'custom' || blueprint.service_id === 'home'
    const sizes = use_common
        ? get_common_sizes({numbers: 'number'})
        : get_service(blueprint.service_id as Parameters<typeof get_service>[0])
            .get_sizes({numbers: 'number', all: true})
    const size = sizes.find(s => s.id === blueprint.size_id)
    if (!size){
        return format_dims(blueprint.custom_trim_width, blueprint.custom_trim_height,
            blueprint.custom_unit)
    }
    if (short){
        return size.name
    }
    return `${size.name} (${format_dims(size.width, size.height, size.unit)})`
}


// localStorage key remembering the home paper size the user last chose, so the wizard and
// example designs default to it instead of re-guessing every time (mirrors guess_country/
// remember_country in print_cost.ts)
const PAPER_SIZE_KEY = 'home_paper_size'


// Countries where Letter (not A4) is the standard printer paper size — North America and most
// of Spanish-speaking Latin America, per ISO 216 adoption. Everywhere else defaults to A4
const LETTER_COUNTRIES = new Set([
    'US', 'CA', 'MX', 'CO', 'VE', 'CL', 'CR', 'GT', 'DO', 'PA', 'PH', 'PR',
])


// The image border a new design starts with: borderless when printed professionally, where the
// page bleeds and is trimmed (see resolve_interior_bleed); at home, where nothing bleeds,
// painted edges for a picture design (a picture per verse or per section), else padded
export function default_image_style(service_id:string, pictured:boolean):Blueprint['image_style']{
    if (service_id !== 'home'){
        return 'borderless'
    }
    return pictured ? 'painted' : 'padded'
}


// Best guess at the user's home printer paper size: the size they last chose, then the region
// their browser language names, then A4 (the world default)
export function guess_paper_size():'a4'|'us_letter'{
    const remembered = read_stored(PAPER_SIZE_KEY)
    if (remembered === 'a4' || remembered === 'us_letter'){
        return remembered
    }
    const tags = navigator.languages?.length ? navigator.languages : [navigator.language]
    for (const tag of tags){
        const region = tag.split('-')[1]?.toUpperCase()
        if (region){
            return LETTER_COUNTRIES.has(region) ? 'us_letter' : 'a4'
        }
    }
    return 'a4'
}


// Remember the home paper size for next time (see guess_paper_size)
export function remember_paper_size(size:'a4'|'us_letter'):void{
    write_stored(PAPER_SIZE_KEY, size)
}


// The passage content items in a blueprint, for summarising what's included
export function get_passages(blueprint:Blueprint):ContentPassage[]{
    return blueprint.content.filter((item):item is ContentPassage => item.type === 'passage')
}


// The printed title a design starts out with: its name, falling back to its first passage's
// reference ("Titus" etc) or first picture story's own title (a predefined story's section
// heading), whichever comes first — but passages from several books are titled for those books
// together (a part of the Bible's name, "Ruth and Esther", "Scripture", see books_title). Seeded,
// not owned — the cover that displays it keeps its own copy from then on
export function default_title(blueprint:Blueprint):string{
    const name = blueprint.name.trim()
    const first_index = blueprint.content.findIndex(item => {
        return item.type === 'passage' || item.type === 'picture_story'
    })
    const first = blueprint.content[first_index] as ContentPassage|ContentPictureStory|undefined
    if (name || !first){
        return name
    }
    if (first.type === 'picture_story'){
        return first.title ?? ''
    }
    const books = new Set(get_passages(blueprint).map(passage => passage.book))
    if (books.size > 1){
        return books_title(books, doc_language(blueprint, content.translations),
            book => content.collection.reference_to_string(new PassageReference({book}),
                blueprint.bibles[0]))
    }
    // Several passages of one book are titled by the book (an illustrated Bible's sections, the
    // first only the section's reference and a lone book's opening on its first chapter's page)
    const [book] = books
    if (book && get_passages(blueprint).length > 1){
        return content.collection.reference_to_string(new PassageReference({book}),
            blueprint.bibles[0])
    }
    // The first title page before a lone passage names it (an illustrated Bible's book of a
    // single section opens on one)
    const heading = blueprint.content.slice(0, first_index)
        .find((item):item is ContentTitle => item.type === 'title' && !!item.title.trim())
    if (heading){
        return heading.title.trim()
    }
    // A passage the user has titled is named by that title, as gen_name_auto() names the design
    if (first.title?.trim()){
        return first.title.trim()
    }
    return content.collection.reference_to_string(
        new PassageReference(first), blueprint.bibles[0])
}


// Languages (ISO 639-3) whose cover titles keep their case rather than being put in capitals.
// Georgian's capitals (Mtavruli) aren't used for book titles and many fonts lack them. Scripts
// with no case need no entry, since capitalising leaves them unchanged
const TITLE_CASE_KEPT_LANGS = new Set(['kat'])


// A cover title in capitals, by the rules of the book's language (Turkish i → İ, Greek drops
// its accents), or unchanged for a language whose titles keep their case
export function title_capitals(text:string, bible:string|undefined):string{
    // Translation ids are prefixed with their ISO 639-3 language code
    const lang = bible?.slice(0, 3) || 'eng'
    if (TITLE_CASE_KEPT_LANGS.has(lang)){
        return text
    }
    // A language code Intl rejects still gets the default capitalisation
    try {
        return text.toLocaleUpperCase(lang)
    } catch {
        return text.toUpperCase()
    }
}


// The title a cover takes when it follows a rename of its design: the new name, in capitals
// if the title it replaces was (as the wizard's styles set an automatic one), so a rename keeps
// the cover's look
export function followed_cover_title(name:string, current:string, bible:string|undefined)
        :string{
    // Capitals means letters that have case, none of them lower case
    const capitals = current !== current.toLowerCase() && current === current.toUpperCase()
    return capitals ? title_capitals(name, bible) : name
}


// The size a cover's title is seeded at when it's one line: bigger than bookcover's default
// (title1_size multiplies a base size proportional to the trim height, and the template shrinks
// an over-wide line to fit the front, so raising it can't overflow)
export const COVER_TITLE_SIZE = 1.4


// The cover form fields a rename of its design writes when the title follows it: the new name
// as the first title line (see followed_cover_title), and a picture story's title laid out over
// several lines (see story_titles.ts) back on that one line at the one-line size, since its
// breaks were made for the story's heading, not the new name
export function followed_cover_fields(form:Record<string, unknown>, name:string,
        bible:string|undefined):Record<string, unknown>{
    const fields:Record<string, unknown> = {
        [COVER_TITLE_KEY]: followed_cover_title(name, get_cover_title_from_form(form), bible),
    }
    if (form['title2'] || form['title3']){
        Object.assign(fields, {title2: '', title3: '', title1_size: COVER_TITLE_SIZE})
    }
    return fields
}


// The printed subtitle a design starts out with: its translations' own names, a line each (the
// cover's subtitle takes two lines at most, as does a design's translations)
export function default_subtitle(bibles:readonly string[]):string{
    return bibles.filter(id => id).map(id => {
        const trans = content.translations[id]
        return trans?.name_local || trans?.name_english || id
    }).join('\n')
}


// Printing service pill label, e.g. a real service's name, or "Booklet (fold at home)"/"Home"/
// "Custom…" for the service-less modes. `t` is the caller's own useI18n() translator (see
// missing_book_warnings() above for why these helpers take it rather than importing useI18n).
// `short` drops the explanatory parenthetical/ellipsis, for compact chips
export function format_service_label(blueprint:Pick<Blueprint, 'service_id'|'booklet'>,
        t:Translate, short=false):string{
    const {service_id, booklet} = blueprint
    if (service_id === 'home'){
        if (booklet){
            return short ? t("common.booklet") : t("common.booklet_home")
        }
        return t("svc.blueprint.service_home")
    }
    if (service_id === 'custom'){
        return short ? t("common.custom") : t("common.custom_menu")
    }
    return get_service(service_id as Parameters<typeof get_service>[0]).name
}


// Page-count pill label, only once a version has finished rendering (null pages = not yet
// rendered). Booklets store the imposed sheet-side count (2 content pages per side), so double
// it back to the number of pages the reader actually sees once printed/folded, with the physical
// sheet count alongside
export function format_pages_label(pages:number|null, booklet:boolean,
        t:Translate):string|null{
    if (pages == null){
        return null
    }
    if (!booklet){
        return count_phrase(t, 'svc.blueprint.pages', pages)
    }
    const content_pages = pages * 2
    const sheets = Math.ceil(pages / 2)
    return t("svc.blueprint.pages_with_sheets", {
        pages: count_phrase(t, 'svc.blueprint.pages', content_pages),
        sheets: count_phrase(t, 'svc.blueprint.sheets', sheets),
    })
}
