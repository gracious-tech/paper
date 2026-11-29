
// The example designs offered from the empty designs-list preview pane (see DisplayExamples.vue)
// and their translated labels — the data alone, with no app services behind it, so tools and
// tests can read it too. Building and creating a design from one is examples.ts's job

import {books_ordered} from '@gracious.tech/fetch-client'

import type {Blueprint} from '@/services/types'
import type {CoverPreset} from '@/services/cover'
import type {Translate} from '@/services/i18n'


// A single example — every one gets a real bookcover (never just a title page), seeded from one
// of the wizard's own style presets and then refined with `cover_overrides` (specific
// `EmbedFormState` field values collected by hand via the cover editor's console diff — see
// log_cover_diff() in DialogCoverEditor.vue). Its card shows a 3D picture of the resulting cover
// in the UI's language (see example_images.ts), which .bin/gen_example_images re-renders after
// any change here or to the titles' translations. `pages` is the book's length (from a real
// compile in English, which `.bin/gen_example_images --pages` redoes), which only sizes the spine
// in that picture
export interface ExampleDesign {
    id:string
    pages:number
    // Whole-book passages, or the books an illustrated example pictures section by section (empty
    // for a picture story); canonical order is applied at build regardless of order here
    books:string[]
    // A picture example, made as the wizard makes its picture types (see build_new_blueprint):
    // predefined picture stories with a picture for every verse, or `books` illustrated with a
    // picture for every section, in a picture style (an image collection). A picture preset
    // `cover` shows one of its pictures, a regular one is drawn as for any other design
    pictures?:{stories:string[]}|{style:string}
    // Extra translation(s) following the user's own, by fetch.bible resource id
    trans?:[string, ...string[]]
    // Lead with `trans` instead, for an original-language study edition (whose front matter
    // still prints in the user's language, since doc_language() passes classical languages over)
    trans_first?:boolean
    cover:CoverPreset
    cover_overrides?:Record<string, unknown>
    // Builtin background filename, overriding the 'photo' preset's own book-themed pick — not
    // part of `cover.form` so it can't travel through cover_overrides (see CoverConfig)
    cover_bg_image?:string
    // A picture example's cover picture from an image collection, in place of the one the wizard
    // picks from its own pictures
    cover_picture?:{collection:string, image_id:string}
    // What the cover shows instead while images of God are hidden, if `cover_picture` is one with
    // no version of its own without him (see images_of_god.ts); else the wizard's pick stays.
    // Its card then has a picture of its own too (`<id>_no_god`, see example_images.ts)
    cover_picture_no_god?:{collection:string, image_id:string}
    // Open with a generic personal message page for the user to fill in (gift editions)
    message?:boolean
    // Print the title (and the subtitle too, for 'all') in capitals, as the wizard's styles print
    // automatic ones (see title_capitals)
    capitals?:'all'|'title'
    diff:Partial<Blueprint>
}


export const EXAMPLE_DESIGNS:ExampleDesign[] = [
    {
        id: 'study', pages: 20, books: ['eph'], cover: 'icon', capitals: 'all',
        diff: {show_footnotes: false, notes: 'eng_tyndale'},
    },
    {
        id: 'greek', pages: 12, books: ['1jn'], trans: ['grc_sr'], trans_first: true,
        cover: 'pattern', capitals: 'all',
        cover_overrides: {bg_color: '#f7e7e3', bg_vector_id: 'church-v2'},
        diff: {
            font_size: 9, line_height: 1.2, show_headings: false, show_footnotes: false,
            bibles_align: 'verse', show_chapters_style: 'pill',
        },
    },
    {
        // Printed at home, so a booklet (see example_print)
        id: 'paralytic', pages: 12, books: [], cover: 'two_thirds',
        pictures: {stories: ['mrk_2:1-12']},
        // The picture cut by a wave with no lines along it, deep under the right-aligned text, on a
        // flat dusky rose
        cover_overrides: {
            bg_image_edge: 'wave', bg_image_edge_lines: false, title_alignment: 'right',
            subtitle_alignment: 'right', author_alignment: 'right', bg_color: '#b94473',
            pattern_id: null, bg_color_gradient: false,
        },
        diff: {},
    },
    {
        id: 'bilingual', pages: 89, books: ['mrk'], trans: ['cmn_bibs'],
        cover: 'photo', capitals: 'all',
        cover_overrides: {
            title_margin_top: 1, subtitle_size: 3.03, subtitle_margin_top: 1,
            blurb_bg_color: null,
        },
        cover_bg_image: 'awe.jpg',
        // Each translation on its own page of a facing pair. Chinese follows and fits a verse in
        // far less space than most languages, so it's the larger of the two, keeping the facing
        // pages roughly the same length
        diff: {
            show_footnotes: false, service_id: 'lulu', font_size2: 1.2, line_height2: 1.1,
            size_id: 'digest', passage_title: 'titlepage', bibles_layout: 'alternate',
        },
    },
    {
        id: 'large_print', pages: 300, books: ['1ki', '2ki'], cover: 'photo', capitals: 'title',
        cover_overrides: {
            title1_font: 'Merriweather', title1_size: 1.95,
            subtitle_font: 'Noto Sans', subtitle_size: 1.3, subtitle_weight: 400,
            blurb_bg_color: null,
        },
        cover_bg_image: 'lion.jpg',
        diff: {
            font_size: 15, line_height: 1.5, justify: false, service_id: 'lulu',
            size_id: 'us_trade', passage_title: 'titlepage',
        },
    },
    {
        id: 'journal', pages: 131, books: ['pro'], cover: 'photo', message: true,
        cover_overrides: {
            title1_font: 'Caveat', title1_size: 2.71, title1_weight: 400, title_margin_top: 0,
            subtitle_font: 'Caveat', subtitle_size: 1.69, subtitle_weight: 400,
            subtitle_margin_top: 0, blurb_bg_color: '#f0caad',
        },
        diff: {
            show_footnotes: false, half_blank: 'right', bibles_layout: 'columns',
            service_id: 'lulu', size_id: 'digest', binding_type: 'paperback_coil',
            columns: false, passage_title: null,
        },
    },
    {
        id: 'mark_stories', pages: 104, books: [], cover: 'full_front',
        pictures: {stories: [
            'mrk_1:1-11', 'mrk_1:16-20', 'mrk_2:1-12', 'mrk_4:35-41', 'mrk_6:30-44',
            'mrk_6:45-52', 'mrk_10:13-16', 'mrk_11:1-11', 'mrk_15:33-41', 'mrk_16:1-8',
        ]},
        // Evening as Jesus and his disciples leave the city (Mark 11:19), the text up in its sky
        // rather than over their silhouettes
        cover_picture: {collection: 'wildbible', image_id: 'mrk_11:19'},
        // Jesus is among those silhouettes, so with images of God hidden: the empty tomb
        cover_picture_no_god: {collection: 'wildbible', image_id: 'mrk_16:4'},
        cover_overrides: {title_position: 'top', subtitle_position: 'top'},
        diff: {service_id: 'lulu', size_id: 'crown_quarto', ink_type: 'color'},
    },
    {
        id: 'matthew_illustrated', pages: 275, books: ['mat'], cover: 'pattern',
        pictures: {style: 'wildbible'},
        diff: {service_id: 'lulu', size_id: 'digest', ink_type: 'color'},
    },
    {
        id: 'nt_reading', pages: 483, books: [...books_ordered.slice(39)],
        cover: 'pattern',
        cover_overrides: {
            title1_font: 'Dancing Script', title1_size: 2.23,
            subtitle_font: 'Noto Sans', subtitle_weight: 400,
            bg_color: '#f7cfff', bg_color_gradient: true, bg_vector_id: 'calvary-hill-v2',
        },
        diff: {
            columns: false, show_headings: false, show_chapters: false, show_verses: false,
            show_footnotes: false, service_id: 'lulu', size_id: 'us_trade',
            passage_title: 'titlepage',
        },
    },
]


// Whether an example is printed at home (folded as a booklet), having no printing service of its own
export function example_at_home(example:ExampleDesign):boolean{
    return (example.diff.service_id ?? 'home') === 'home'
}


// The Noto family of the same style standing in for each decorative font the examples' covers
// use, outside English: those fonts cover Latin at best (Dancing Script has no Cyrillic, and
// Vietnamese mixes faces mid-word), whereas from a Noto family bookcover falls back to the Noto
// font matching each script the text needs, in the same style
export const NOTO_STAND_INS:Record<string, string> = {
    'Caveat': 'Noto Serif',
    'Dancing Script': 'Noto Serif',
    'Merriweather': 'Noto Serif',
}


// An example's cover overrides for a UI locale, with its decorative fonts swapped for their Noto
// stand-ins in any language but English
export function example_cover_overrides(example:ExampleDesign, locale:string)
        :Record<string, unknown>{
    const overrides = {...example.cover_overrides}
    if (locale.split('-')[0] === 'en'){
        return overrides
    }
    for (const [key, value] of Object.entries(overrides)){
        if (key.endsWith('_font') && typeof value === 'string' && value in NOTO_STAND_INS){
            overrides[key] = NOTO_STAND_INS[value]
        }
    }
    return overrides
}


// An example's display text, translated. A null subtitle is the wizard's own (a picture story's
// reference, see wizard_auto_subtitle), so it's never translated. `title_lead` is a small line
// set above the title, which is then its big line (see apply_title_lines)
export interface ExampleLabel {
    title:string
    title_lead?:string
    subtitle:string|null
    blurb:string
}


// Display text per example — hoisted out the same way new_design.ts's wizard_type_label() is, so
// the display component and the blueprint builder (which needs the title/subtitle to seed the
// cover) share one source
export function example_label(id:string, t:Translate):ExampleLabel{
    const labels:Record<string, ExampleLabel> = {
        study: {
            title: t("svc.examples.study_title"),
            subtitle: t("svc.examples.study_subtitle"),
            blurb: t("svc.examples.study_blurb"),
        },
        bilingual: {
            title: t("svc.examples.bilingual_title"),
            // Hardcoded, not translated — it's the Chinese title itself, not UI text describing it
            subtitle: '马可福音',
            blurb: t("svc.examples.bilingual_blurb"),
        },
        journal: {
            title: t("svc.examples.journal_title"),
            subtitle: t("svc.examples.journal_subtitle"),
            blurb: t("svc.examples.journal_blurb"),
        },
        large_print: {
            title: t("svc.examples.large_print_title"),
            subtitle: t("svc.examples.large_print_subtitle"),
            blurb: t("svc.examples.large_print_blurb"),
        },
        greek: {
            title: t("svc.examples.greek_title"),
            subtitle: t("svc.examples.greek_subtitle"),
            blurb: t("svc.examples.greek_blurb"),
        },
        nt_reading: {
            title: t("svc.examples.nt_reading_title"),
            subtitle: t("svc.examples.nt_reading_subtitle"),
            blurb: t("svc.examples.nt_reading_blurb"),
        },
        paralytic: {
            title: t("svc.examples.paralytic_title"),
            title_lead: t("svc.examples.paralytic_title_lead"),
            subtitle: null,
            blurb: t("svc.examples.paralytic_blurb"),
        },
        mark_stories: {
            title: t("svc.examples.mark_stories_title"),
            subtitle: t("svc.examples.mark_stories_subtitle"),
            blurb: t("svc.examples.mark_stories_blurb"),
        },
        matthew_illustrated: {
            title: t("svc.examples.matthew_illustrated_title"),
            subtitle: t("svc.examples.matthew_illustrated_subtitle"),
            blurb: t("svc.examples.matthew_illustrated_blurb"),
        },
    }
    return labels[id]!
}
