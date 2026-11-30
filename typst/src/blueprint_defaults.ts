
// The Blueprint defaults shared by the app and the server. Everything but `bibles`, whose default
// depends on the app's fetch.bible content and the user's locale (see get_default_blueprint)

import type {Blueprint} from './types.js'


// A fresh copy of every default except `bibles`, for new designs and for filling in fields a
// stored doc predates (see fill_blueprint_defaults)
export function blueprint_defaults():Omit<Blueprint, 'bibles'>{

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
        story_text2: 'reference',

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


// Give a stored blueprint every field it lacks, at today's default, in place. Only the app runs
// clean_blueprint(), so without this a doc saved before a field existed would reach the server's
// renderer and version rebuilds without it. Fills gaps only, so a published version still
// renders every value it was published with. A field whose default changes later would change
// how docs lacking it render; if that matters, add a migration step pinning the old value
export function fill_blueprint_defaults(blueprint:Record<string, unknown>):void{
    for (const [key, value] of Object.entries(blueprint_defaults())){
        if (!(key in blueprint)){
            blueprint[key] = value
        }
    }
}
