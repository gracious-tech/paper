
import type {
    TypstRequest, PageConfig, TypographyConfig, TitlepageConfig, FeatureConfig,
    TypstPassage, TypstTitlePage, TypstCustomPage, TypstLinesPage, TypstPictureStory,
    TypstPictureStorySlide, TypstToc, Blueprint,
} from '../src/types.js'


// Reusable test page config
export const TEST_PAGE:PageConfig = {
    width: '148mm',
    height: '210mm',
    margin_top: '15mm',
    margin_bottom: '15mm',
    margin_left: '15mm',
    margin_right: '15mm',
    bleed: '0mm',
    bleed_inside: true,
}


// The same page bled 3mm on every edge, as most printing services bleed
export const TEST_PAGE_BLEED:PageConfig = {...TEST_PAGE, bleed: '3mm'}


// Reusable test typography config
export const TEST_TYPOGRAPHY:TypographyConfig = {
    font_text: 'Crimson Pro',
    font_text2: 'Crimson Pro',
    font_headings: 'Crimson Pro',
    font_headings2: 'Crimson Pro',
    font_fallbacks: ['Georgia', 'serif'],
    font_fallbacks2: ['Georgia', 'serif'],
    font_size: '10pt',
    font_size2: '10pt',
    footnote_size: '8.5pt',
    lang: 'en',
    lang2: null,
    dir: 'ltr',
    dir1: null,
    dir2: null,
    notes_lang: null,
    notes_dir: null,
    line_height: 1.75,
    line_height2: 1,
    spacing: 1,
    justify: true,
    hyphenate: true,
    poetry_outdent: true,
    text_color: null,
}


// Reusable test title-page style config
export const TEST_TITLEPAGE:TitlepageConfig = {
    font: 'Dancing Script',
    frame: null,
    color_text: '#333333',
    color_frame: '#666666',
    text_size: 1,
    icon_size: 1,
    always: null,
    blank_back: false,
}


// Reusable test feature config (document-wide chapter/verse/wj markers)
export const TEST_FEATURES:FeatureConfig = {
    show_chapters: true,
    show_chapters_style: 'divider',
    show_chapters_first: true,
    chapter_label: 'Chapter {n}',
    show_verses: true,
    show_wj: false,
    show_wj_color: '#cc0000',
    show_wj_bold: false,
    show_wj_italic: false,
    show_markings: true,
}


// Minimal passage for testing
export function make_passage(overrides:Partial<TypstPassage> = {}):TypstPassage {
    return {
        type: 'passage',
        bibles: [{content: '#vn(1)In the beginning God created the heavens and the earth.'}],
        multi_layout: 'columns',
        multi_align: 'paragraph',
        half_blank: null,
        show_headings: true,
        headings_font: 'Heading Font',
        headings_bold: true,
        headings_italic: true,
        headings_size: 0.9,
        headings_color: null,
        headings_align: 'start',
        spacing: 1,
        show_footnotes: true,
        lines: null,
        columns: 1,
        column_gap: '5mm',
        book: 'gen',
        book_name: 'Genesis',
        book_name2: null,
        start_chapter: 1,
        continues: false,
        passage_title: null,
        passage_subtitle: null,
        progress_label: 'Genesis 1:1',
        image: null,
        ...overrides,
    }
}


// Minimal title page for testing
export function make_title(overrides:Partial<TypstTitlePage> = {}):TypstTitlePage {
    return {
        type: 'title',
        title: 'Holy Bible',
        subtitle: 'New International Version',
        icon: null,
        ...overrides,
    }
}


// Minimal custom page for testing
export function make_custom(overrides:Partial<TypstCustomPage> = {}):TypstCustomPage {
    return {
        type: 'custom',
        content: 'Copyright 2024. All rights reserved.',
        position: 'bottom',
        ...overrides,
    }
}


// Minimal lines page for testing
export function make_lines(overrides:Partial<TypstLinesPage> = {}):TypstLinesPage {
    return {
        type: 'lines',
        spacing: '10mm',
        ...overrides,
    }
}


// Minimal contents page for testing: a group heading and one entry, pointing at toc_ids 't1'
// and 'p1'
export function make_toc(overrides:Partial<TypstToc> = {}):TypstToc {
    return {
        type: 'toc',
        title: 'Contents',
        entries: [
            {text: 'Old Testament', group: true, target: 't1'},
            {text: 'Genesis', group: false, target: 'p1'},
        ],
        ...overrides,
    }
}


// Minimal picture-story slide for testing
export function make_slide(overrides:Partial<TypstPictureStorySlide> = {}):TypstPictureStorySlide {
    return {
        image: null,
        body: 'Once there was a garden.',
        body2: null,
        ...overrides,
    }
}


// Minimal picture story for testing
export function make_story(overrides:Partial<TypstPictureStory> = {}):TypstPictureStory {
    return {
        type: 'picture_story',
        slides: [make_slide()],
        ...overrides,
    }
}


// A complete, valid Blueprint — the same shape get_default_blueprint() builds in the app, with a
// fixed bible id in place of the one it resolves from the live Bible collection. Kept here rather
// than imported because this package deliberately has no default of its own: callers supply one
// (see make_blueprint_schema), and a test needs a known-good starting point to mutate
export function make_blueprint(overrides:Partial<Blueprint> = {}):Blueprint {
    return {
        name: '',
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
        custom_bleed: 3,
        custom_spine: 10,
        booklet: true,
        booklet_portrait: false,
        cover_split: false,

        // Content
        content: [],
        last_item_at_end: false,
        bibles: ['eng_bsb'],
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
        show_chapters_style: 'divider',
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
        lines: 'wide',
        notes: null,
        half_blank: null,
        passage_title: 'heading',

        // Style
        font_text: 'Source Serif 4',
        font_text2: null,
        font_headings: null,
        font_size: 10,
        font_size2: 1,
        footnote_size: 0.85,
        line_height: 1.35,
        line_height2: 1,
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

        // Spacing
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

        ...overrides,
    }
}


// Minimal request for testing
export function make_request(overrides:Partial<TypstRequest> = {}):TypstRequest {
    return {
        title: 'Test Bible',
        page: TEST_PAGE,
        typography: TEST_TYPOGRAPHY,
        titlepage: TEST_TITLEPAGE,
        features: TEST_FEATURES,
        content: [make_passage()],
        max_chapter: 1,
        arrangement: 'normal',
        last_item_at_end: false,
        sheet_bound: false,
        cover_bound: false,
        running_pages: true,
        running_headings: false,
        running_position: 'footer',
        running_align: 'center',
        booklet_portrait: false,
        image_style: 'padded',
        image_crop: true,
        story_layout: 'single',
        story_alternate: false,
        story_text2: 'equal',
        assets: {},
        ...overrides,
    }
}


// A big-endian 4-byte integer, as image headers store sizes
function u32(n:number):number[] {
    return [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255]
}


// The head of a PNG of the given size: enough for a reader of its header (no pixels)
export function png_header(width:number, height:number):Uint8Array {
    return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
        0x49, 0x48, 0x44, 0x52, ...u32(width), ...u32(height), 8, 2, 0, 0, 0, 0, 0, 0, 0])
}


// A JPEG of the given stored size with an EXIF orientation (1-8), and no pixels: its EXIF block
// (one IFD entry, tag 0x0112) then its frame header
export function jpeg_header(width:number, height:number, orientation:number):Uint8Array {
    return new Uint8Array([0xff, 0xd8,
        0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0,
        0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0,
        0, 0, 0, 0,
        0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3,
        1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])
}
