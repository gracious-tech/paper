
import type {PmDoc} from 'pm-to-typst'
import type {BorderId} from 'bookcover-core'


// How a passage/picture-story image sits on the page: 'borderless' bleeds to the true page edge;
// 'padded' stays within the normal page margins, cropped with subtly rounded corners; 'painted'/'torn'
// are also padded, but the app crops the image to its space and paints an irregular
// brushstroke/torn-paper edge onto it, flattened onto white (see framed_images.ts)
export type ImageStyle = 'borderless'|'padded'|'painted'|'torn'


// How a length the user typed in is measured. Deliberately spelt the way printing-services
// spells it, so trim sizes, margins and the cover form all speak one unit vocabulary and
// nothing has to translate between two of them. Typst's own 'in' suffix is a rendering detail
// applied where a length string is built — see typst_unit() in trim.ts
export type MeasureUnit = 'mm'|'inch'


// Text direction, as fetch.bible declares it per translation. Always set explicitly rather than
// left to Typst, which infers it from `lang` — see TypographyConfig.dir
export type TextDir = 'ltr'|'rtl'


// Spacing of the handwriting lines on blank facing pages, named after standard ruled paper
// (see LINE_SPACING in content_lines.ts)
export type LineRuling = 'narrow'|'medium'|'wide'


// Top-level request for generating a Typst document / PDF
export interface TypstRequest {
    title:string
    page:PageConfig
    typography:TypographyConfig
    titlepage:TitlepageConfig
    features:FeatureConfig
    content:TypstContentItem[]
    // Highest chapter number anywhere in `content` — how wide the 'float' chapter style's margin
    // numeral has to be allowed to get (see float_chapter_size in preamble.ts). Resolved when the
    // request is built rather than from `content` at generate time, because the per-item and
    // preview compiles each narrow `content` to a slice of the document (see make_item_request in
    // pdf_postprocess.ts) and would otherwise each fit the numeral to their own slice, so the same
    // document's chapter numbers would render at different sizes from one book to the next
    max_chapter:number
    arrangement:'normal'|'book'|'booklet'
    // Land the final content item on the document's physical last page, by inserting the
    // arrangement's padding blanks before it rather than after (see Blueprint.last_item_at_end)
    last_item_at_end:boolean
    // A book printed on folded sheets with its cover bound in (see cover_in_interior): its
    // content is padded to a multiple of 4, like a booklet's, as the cover adds 4 more
    sheet_bound:boolean
    // The cover is bound into the document as its outer pages (see cover_bound_in), so a book
    // printed on unfolded sheets is padded to even, for the back to land on a sheet's back
    cover_bound:boolean
    running_pages:boolean
    // Book + chapter shown alongside the page number (e.g. "Genesis 3")
    running_headings:boolean
    // Which page slot the page number + running heading render in together
    running_position:'header'|'footer'
    // The page number's horizontal position; the running heading always takes
    // whichever of these two the page number doesn't
    running_align:'center'|'outer'
    booklet_portrait:boolean
    // How a passage image sits on the page (see Blueprint.image_style)
    image_style:ImageStyle
    // Whether images are cropped to fit or shown whole (see Blueprint.image_crop)
    image_crop:boolean
    // Picture story layout, image-side alternation and second translation (see Blueprint.story_*)
    story_layout:'single'|'grid'
    story_alternate:boolean
    story_text2:'equal'|'reference'
    // Binary assets referenced by generated Typst source (virtual filename -> bytes), served via
    // the compiler's shadow filesystem — currently only passage images (see TypstPassageImage)
    assets:Record<string, Uint8Array>
    // Preview-only: content past this window was dropped, so it isn't the document's real end
    // (see truncate_for_preview). The reading preview pads out to the printed page count so
    // what's on screen matches what gets printed — but only when this is false, since padding a
    // window that was cut short would be inventing an ending the document doesn't have
    preview_clipped?:boolean
}


// Document-wide display options for the chapter (#ch), verse (#vn) and words-of-Jesus (#wj)
// markers. These drive global function definitions in the preamble rather than per-passage.
export interface FeatureConfig {
    show_chapters:boolean
    // 'titlepage' draws nothing in the text: resolve() gives each chapter a title page instead
    show_chapters_style:'divider'|'pill'|'inline'|'inline_box'|'float'|'heading'|'titlepage'
    // See Blueprint.show_chapters_first
    show_chapters_first:boolean
    // The 'heading' style's text, with {n} where the number goes (e.g. "Chapter {n}"), already in
    // the document's language (see doc_strings.ts) — the worker that generates the source has
    // no catalogs of its own
    chapter_label:string
    show_verses:boolean
    show_wj:boolean
    show_wj_color:string|null
    show_wj_bold:boolean
    show_wj_italic:boolean
    // See Blueprint.show_markings
    show_markings:boolean
}


// Page dimensions and margins
export interface PageConfig {
    // Typst-native unit strings, e.g. "210mm", "8.5in". All of these describe the trimmed page
    // (margin_left is the inside margin, margin_right the outside), whether or not it bleeds
    width:string
    height:string
    margin_top:string
    margin_bottom:string
    margin_left:string
    margin_right:string
    // How far the printed page reaches past the trim on each edge that bleeds ('0mm' when it
    // doesn't, see resolve_interior_bleed). The page itself and its margins grow by it when
    // emitted (see page_bleed.ts), so the text block sits where it would on an unbled page and
    // only borderless images reach out into it
    bleed:string
    // Whether the inside (spine) edge bleeds too, rather than only the outer three (KDP)
    bleed_inside:boolean
    // How much of margin_left is the printing service's binding gutter (lost into the fold), when
    // there is one. Title page frames keep clear of it
    gutter?:string
}


// Font and paragraph settings
export interface TypographyConfig {
    font_text:string
    // Font for the second translation, when 2 bibles are selected (defaults to font_text)
    font_text2:string
    font_headings:string    // Font for chapter headings (show_chapters_style === 'heading')
    // Heading font within the second translation's content — font_headings if the user chose
    // one explicitly (headings stay consistent across both translations), else font_text2
    font_headings2:string
    font_fallbacks:string[]
    // Fallback families for the second translation's own font scope (see gen_multi_bible_grids
    // in content_passage.ts) — detected/declared independently of font_fallbacks so two
    // translations in different CJK scripts each get their own region's glyphs, rather than
    // whichever script was detected first winning for both (Noto's regional CJK fonts largely
    // share the same Han repertoire, so Typst's per-glyph fallback can't tell them apart itself)
    font_fallbacks2:string[]
    font_size:string        // e.g. "10pt"
    // Font size for the second translation, when 2 bibles are selected (defaults to font_size)
    font_size2:string
    // Resolved footnote/study-note text size (see Blueprint.footnote_size) — already floored to
    // a minimum legible point size, so always an absolute value, never a bare ratio
    footnote_size:string
    // Document language, as Typst's `lang` (ISO 639-1 where the language has one — see
    // resolve_lang in lang.ts), taken from the primary translation. Drives which hyphenation
    // patterns and quote style apply, so a wrong value hyphenates by another language's rules
    lang:string
    // The second translation's own language, when it differs from `lang` (null = same, or no
    // second translation) — applied to just that translation's own text scopes
    lang2:string|null
    // The document's direction, which also orders its page furniture and bilingual columns. It is
    // the translations' own direction when they agree, and LTR when one is LTR and the other RTL
    // (so a Hebrew + English book keeps Hebrew on the left, English on the right, whichever was
    // chosen first). Never left to Typst's own inference from `lang`, which only knows a handful
    // of ISO 639-1 codes: an unmapped code (e.g. `hbo`, Ancient Hebrew) silently lays out LTR,
    // and `pa` is assumed RTL though fetch.bible's Punjabi is Gurmukhi
    dir:TextDir
    // The primary translation's own direction, when it differs from `dir` (null = same) — applied
    // to just its bilingual column and footnotes. Only ever set beside a second translation
    dir1:TextDir|null
    // The second translation's own direction, when it differs from `dir` (null = same, or no
    // second translation) — applied alongside lang2 to that translation's own text scopes
    dir2:TextDir|null
    // Study notes' own language and direction, when they differ from the document's (null = same,
    // or no study notes). Typst lays a footnote entry out with the page's styles rather than the
    // styles where it was called, so these can only be applied by a preamble footnote.entry rule
    notes_lang:string|null
    notes_dir:TextDir|null
    line_height:number     // Literal multiplier of font_size (2 = double line height) — see
                             // preamble.ts's leading calc for how this maps to Typst's `leading`
    // 2nd translation's own leading, as a multiplier of line_height (1 = match) — see
    // gen_multi_bible_grids in content_passage.ts for where this actually applies. Only
    // meaningful alongside font_size2/font_text2 (a second translation rendered side-by-side)
    line_height2:number
    // How much the vertical gaps the layout adds are scaled (see SPACING_SCALE in consts.ts) —
    // around headings, chapter dividers, inline passage titles, images and lists, never line
    // height or title pages. The same value as each passage's own `spacing`
    spacing:number
    justify:boolean|null    // null = auto (justify when width permits)
    hyphenate:boolean       // Whether to hyphenate wrapped words
    // In books that are mostly poetry (LOTS_OF_POETRY in helpers.ts), drop the baseline poetry
    // indent: every poetry level shifts one step left, so a first-level line (#q(1)) sits flush
    // at the margin like normal text rather than permanently indented. Prose paragraphs keep
    // their normal first-line indent (see gen_passage_inner in content_passage.ts)
    poetry_outdent:boolean
    text_color:string|null  // Hex color for all text; unset = no fill rule (Typst default)
}


// Global styling for every title page in the document (standalone title items and passages
// auto-inserted via Blueprint.passage_title === 'titlepage' alike)
export interface TitlepageConfig {
    font:string                 // Resolved (blue.titlepage_font ?? blue.font_text)
    frame:BorderId|null         // The frame drawn round each title page (see Blueprint), or null
    color_text:string           // Hex color for title/subtitle text
    color_frame:string          // Hex color for the frame
    text_size:number            // Size multiplier for the title + subtitle text (1 = default)
    icon_size:number            // Size multiplier for the icon (1 = default)
    // Force every title page to start on this side (null = no forcing)
    always:'left'|'right'|null
    // Pad blanks around each title page so nothing prints on the other side of its leaf
    blank_back:boolean
}


// Union of all content item types
export type TypstContentItem =
    TypstPassage | TypstTitlePage | TypstCustomPage | TypstLinesPage | TypstPictureStory | TypstToc


// A passage image, resolved to actual bytes + a virtual filename the compiler's shadow
// filesystem can serve it under (raster bytes can't be inlined as Typst source text like the
// SVG icons/frames in content_title.ts — see TypstRequest.assets)
export interface TypstPassageImage {
    filename:string
    bytes:Uint8Array
    // The shape (width / height) it's laid out at beside text: the book's shape when the design
    // crops images to fit, else its own (see BibleContent.book_image_shape and image_layout.ts)
    shape:number
}


// Bible passage with all display configuration
export interface TypstPassage {
    type:'passage'
    // Pre-rendered Typst content per translation (1 or 2 bibles)
    bibles:BiblePassageData[]
    // Optional image shown in the top half of the passage's first page, before any
    // headings/content (null = none)
    image:TypstPassageImage|null
    // How multiple translations are laid out (single bible ignores this): 'columns' puts them
    // side by side on each page, 'alternate' as facing pages (compiled double-width and split
    // in post-processing — see process_facing in pdf_postprocess.ts)
    multi_layout:'columns'|'alternate'
    // Granularity at which the two translations are kept vertically aligned — the primary
    // translation's boundaries drive both sides (see bilingual.ts)
    multi_align:'verse'|'paragraph'|'chapter'
    // Which side gets blank/lines pages (null = no half-blank)
    half_blank:'left'|'right'|null
    // Per-passage content display toggles (chapter/verse/wj markers are document-wide,
    // see FeatureConfig on TypstRequest)
    show_headings:boolean
    // Subheading styling (applies when show_headings is on). The passage's inline title takes the
    // font, weight, size and color too, but not italic or alignment (see gen_passage_title)
    headings_font:string
    headings_bold:boolean
    headings_italic:boolean
    headings_size:number    // Multiplier relative to text size (1 = same as text)
    headings_color:string|null  // Hex fill (null = inherit the text's color)
    // Section headings at the start of the line (in the text's own direction) or centred
    headings_align:'start'|'center'
    // The document's spacing scale (see TypographyConfig.spacing)
    spacing:number
    show_footnotes:boolean
    // Dotted lines on blank half-pages, at this ruling (null = plain blank pages)
    lines:LineRuling|null
    // Column layout: 'auto' uses book code to decide, 1 or 2 forces column count
    columns:'auto'|1|2
    column_gap:string       // e.g. "5mm"
    // Book code for auto-column detection (e.g. "psa", "isa")
    book:string
    // Display name of the book, for the running heading (translation-dependent, e.g.
    // "Psalms" vs "Salmos" — resolved from the fetched Bible collection, not a static map)
    book_name:string
    // The same in the second translation (null with only one), for the running heading over
    // that translation's own pages in the facing layout
    book_name2:string|null
    // Chapter the passage opens on, for seeding the running heading — the USX->Typst
    // converter only emits a #ch() marker for a chapter's own opening verse, so a passage
    // starting mid-chapter never triggers one for its first (partial) chapter
    start_chapter:number
    // Picks up on the very verse after the passage before it ends (an illustrated Bible's next
    // section), so its opening chapter is marked like any other, whatever show_chapters_first says
    continues:boolean
    // Optional passage title displayed above content ('heading' mode only — 'titlepage' mode is
    // a separate synthetic TypstTitlePage item injected before this one, see bible_content.ts)
    passage_title:string|null
    passage_subtitle:string|null
    // Recolored SVG for the decorative icon shown under the heading ('heading' mode only, and
    // only alongside a title) — null when there's no icon or it failed to resolve
    passage_icon:string|null
    // Passage reference for progress reporting only (always set, regardless of passage_title)
    progress_label:string
    // Which contents page entry points at this item's first page (see TypstToc), if any
    toc_id?:string
}


// Pre-rendered Typst markup for one translation's passage
export interface BiblePassageData {
    content:string
    // This translation's own direction where it differs from the document's (see
    // TypographyConfig.dir), else null. Only the primary translation's is acted on: the second
    // translation's scope is built from TypographyConfig.dir2
    dir?:TextDir|null
}


// Decorative title page. Styling (frame/colors/font/icon size/page-side forcing) is document-wide
// — see TitlepageConfig on TypstRequest — so this only carries the page's own text/icon content
export interface TypstTitlePage {
    type:'title'
    title:string
    subtitle:string
    icon:string|null            // Resolved + recolored icon SVG (from an Iconify ID or raw SVG)
    toc_id?:string              // See TypstPassage.toc_id
}


// Custom content page (copyright, notes, etc.)
export interface TypstCustomPage {
    type:'custom'
    content:string              // Typst markup generated by the app
    position:'top'|'middle'|'bottom'
    toc_id?:string              // See TypstPassage.toc_id
}


// Page of dotted lines for notetaking
export interface TypstLinesPage {
    type:'lines'
    spacing:string              // e.g. "10mm"
}


// One resolved slide of a picture story. The body is pre-rendered Typst markup — either clean
// scripture prose (a passage with verse/chapter numbers, headings and footnotes all stripped) or
// prose-converted free text — or null for an image-only slide. body2 is the same passage in a
// second translation (only ever set for passage-mode slides when a second bible is selected),
// rendered stacked below the first — see gen_picture_story. Which side/half the image sits on is
// decided at generate time (not stored here) since it depends on document-wide layout settings —
// see gen_picture_story in content_picture_story.ts
export interface TypstPictureStorySlide {
    image:TypstPassageImage|null    // resolved bytes + virtual filename (shadow-fs), null = none
    body:string|null                // clean prose markup, or null for an image-only slide
    body2:string|null               // second translation's clean prose, stacked below body
}


// A sequence of illustrated slides (see gen_picture_story). 'single' layout: one slide per page,
// image-only slides full-page, body-only slides vertically centred, image + body split the page
// in half. 'grid' layout: 4 slides per page in a 2-column grid, each slide as one row (image +
// body side by side)
export interface TypstPictureStory {
    type:'picture_story'
    slides:TypstPictureStorySlide[]
    toc_id?:string              // See TypstPassage.toc_id
}


// One line of a contents page, pointing at the item whose toc_id matches `target`: a group
// heading (bold, set apart from the lines above) or an ordinary entry
export interface TypstTocEntry {
    text:string
    group:boolean
    target:string
}


// A contents page. Its own pages print no number but count like any other, and it's
// compiled twice: first without numbers to learn how many pages it takes, then, once the whole
// book is assembled, with `numbers` (toc_id -> printed page number). An entry missing from
// `numbers` (its item was dropped from a preview window) prints "?"
export interface TypstToc {
    type:'toc'
    title:string
    entries:TypstTocEntry[]
    numbers?:Record<string, number>
}


// Function signature for compiling a Typst source string to PDF bytes. assets maps a virtual
// filename to bytes the compiler should serve it as (e.g. passage images) — raster bytes can't
// be inlined as Typst source text, so they're registered in the compiler's shadow filesystem
// instead and referenced by name from generated source (see TypstRequest.assets)
export type CompileFn =
    (source:string, assets?:Record<string, Uint8Array>) => Promise<Uint8Array>


// Coarse stages reported during PDF generation. 'fetch' and 'compile' are the only stages that
// carry i/total (one event per book downloaded / content group rendered); 'start', 'arrange' and
// 'finalize' are single one-off events. Consumers are free to only surface a subset of these to
// the user and silently ignore the rest (e.g. 'arrange' is a mid-pipeline bookkeeping step most
// UIs will fold into a generic "final touches" message rather than showing on its own)
export type ProgressStage = 'start' | 'fetch' | 'compile' | 'arrange' | 'finalize'

// One coarse progress update; i/total/label are only populated where meaningful for the stage
export interface ProgressEvent {
    stage:ProgressStage
    i?:number
    total?:number
    label?:string
}

// Callback for coarse progress reporting (fetching/rendering steps)
export type ProgressFn = (event:ProgressEvent) => void


// --- Blueprint input model ---------------------------------------------------------------
// The user-facing options structure selected in the app. BibleContent.resolve() turns a
// Blueprint into a (fully resolved) TypstRequest, so the same options can drive both the
// in-browser and server (Node) pipelines.


// A cover's background image: one of bookcover's own known builtin stock photos (assets
// bucket's backgrounds/<id>, immutable and publicly hosted — never uploaded or snapshotted by
// this app), a real user upload (Storage path + content hash), or an image from the image
// collection by its url (publicly hosted for good like a builtin, so never snapshotted either):
// `url` is the largest copy, which final renders use, `preview_url` a smaller one for previews, and
// `credit` the collection's, for the copyright statement
export type CoverBgImage =
    {kind:'builtin', id:string} |
    {kind:'custom', path:string, hash:string} |
    {kind:'url', url:string, preview_url?:string, credit?:ImageCredit}


// Optional book cover, created via the embedded bookcover widget. `form` is the
// widget's pure-JSON EmbedFormState (kept opaque so this package gains no bookcover
// dependency) — the renderable schema is derived from it at render time via bookcover's
// build_schema. Binaries (uploaded bg image bytes, font bytes) live in Cloud Storage / the
// user's font library, never here; builtin bg images live in the public assets bucket
export interface CoverConfig {
    // Widget form snapshot (EmbedFormState, no binaries inside) — restores the editor and
    // feeds build_schema; its size fields are overridden from the blueprint's own printing
    // fields at render time (see cover_form_for_render)
    form:Record<string, unknown>
    // Background image identity, null when none
    bg_image:CoverBgImage|null
    // Custom font families the cover references (resolved from the user's font library)
    font_families:string[]
    // Whether the user typed the cover's title themselves. While false, form.title1 follows
    // Blueprint.name automatically; once true it's theirs and stops following
    title_custom:boolean
}


// A complete set of user-selected options for generating a document
export interface Blueprint {

    // The design's own name, set by the user renaming it from the designs list. Blank is the
    // normal state — the displayed name then falls back to the cover's title and finally to a
    // name derived from the content (see resolve_design_name in blueprint_doc.ts). Never
    // printed inside the document; it reaches the PDF only as metadata and the download filename
    name:string

    // Optional book cover (null = no cover)
    cover:CoverConfig|null

    // Printing
    service_id:string  // printing service id, or 'custom' for manual bleed/spine
    size_id:string  // named size id, or '' for custom dimensions
    binding_type:string
    ink_type:string
    paper_type:string
    custom_unit:MeasureUnit
    custom_trim_width:number
    custom_trim_height:number
    custom_bleed:number
    custom_spine:number
    booklet:boolean
    booklet_portrait:boolean
    // Custom service only: print the cover's front and back as two pages of their own rather
    // than one wraparound sheet, which drops the spine (see cover_prints_split)
    cover_split:boolean

    // Content
    content:ContentItem[]
    // Land the last content item on the physical last page — the back of a folded booklet —
    // by putting the padding blanks a book-like layout adds at the end *before* it instead of
    // after. Only takes effect when that item is a text page: a page of text is the short,
    // self-contained kind a back cover is made of (a copyright notice above all), whereas
    // pinning a long passage would shift those blanks into the middle of the book rather than
    // removing them from the end. See pin_last_item() in pdf_postprocess.ts
    last_item_at_end:boolean
    bibles:[string, ...string[]]
    bibles_layout:'alternate'|'columns'
    bibles_align:'verse'|'paragraph'|'chapter'

    // Features
    show_headings:boolean
    show_headings_bold:boolean
    show_headings_italic:boolean
    show_headings_size:number  // Multiplier relative to text size (1 = same as text)
    show_headings_color:string|null  // Hex color for headings (null = same as the text)
    // Section headings at the start of the line (left, or right in RTL text) or centred
    show_headings_align:'start'|'center'
    // Section headings from fetch.bible's shared breakdown instead of the translation's own
    // (major ones dropped too), for each translation whose language and book it heads; any other
    // keeps its own (see section_headings.ts)
    standard_headings:boolean
    show_chapters:boolean
    // 'titlepage' opens each chapter on a title page of its own (see chapter_parts.ts)
    show_chapters_style:'divider'|'pill'|'inline'|'inline_box'|'float'|'heading'|'titlepage'
    // Mark the chapter a passage opens on (chapter 1 of a whole book) like any other, rather than
    // leaving it to the passage's title to announce
    show_chapters_first:boolean
    show_verses:boolean
    running_pages:boolean
    // Book + chapter shown alongside the page number (e.g. "Genesis 3")
    running_headings:boolean
    // Which page slot the page number + running heading render in together
    running_position:'header'|'footer'
    // The page number's horizontal position; the running heading always takes
    // whichever of these two the page number doesn't
    running_align:'center'|'outer'
    show_footnotes:boolean
    show_wj:boolean
    show_wj_color:string|null
    show_wj_bold:boolean
    show_wj_italic:boolean
    // Styling of the markup translators add to the text, which only some translations use:
    // italics for words not in the original (USFM \add). One switch for all of it, so whatever
    // else gets styled this way joins it rather than getting a switch of its own
    show_markings:boolean
    // Ruling of the handwriting lines on half-blank pages (null = leave them blank)
    lines:LineRuling|null
    notes:string|null
    half_blank:'left'|'right'|null
    // How passages with a title show it: null = never (even if title text is set), 'titlepage' =
    // insert a decorative title page (styled per the Title pages section below) before the
    // passage, 'heading' = inline heading + subheading (no icon) at the start of its own content
    passage_title:'titlepage'|'heading'|null

    // Style
    font_text:string
    font_text2:string|null     // null = auto (matches font_text); font for the 2nd translation
    font_headings:string|null  // null = auto (matches font_text)
    font_size:number
    font_size2:number          // 2nd translation size as a multiple of font_size (1 = match)
    // Footnote/study-note text size, as a multiple of font_size (Typst's own default footnote
    // ratio is 0.85). Resolving to an absolute size floors it at a minimum legible point size,
    // so a small font_size combined with a low ratio can't compound into illegible notes — see
    // MIN_FOOTNOTE_SIZE_PT in bible_content.ts
    footnote_size:number
    line_height:number
    // 2nd translation's own line spacing as a multiple of line_height (1 = match). Applied on
    // top of font_size2 rather than instead of it: leading always scales with font_size2 first
    // (so a bigger/smaller 2nd-translation font keeps the same relative spacing by default),
    // and this only nudges that ratio further for a script that wants looser/tighter than that
    line_height2:number
    // How roomy the gaps around headings, chapter dividers, passage titles, images and lists are
    // (see SPACING_SCALE in consts.ts). Title pages and the cover keep their own spacing
    spacing:'compact'|'normal'|'relaxed'|'spacious'
    justify:null|boolean
    hyphenate:boolean
    // Flatten poetry-heavy books' baseline indent (see TypographyConfig.poetry_outdent)
    poetry_outdent:boolean
    text_color:string|null
    columns:null|boolean
    // Picture stories only: auto-emphasize sentence tone — italicize questions (ending "?") and
    // embolden exclamations (ending "!"), at twice the normal text size. Applies to picture-story
    // passage prose (nothing else)
    story_emphasis:boolean
    // Color of auto-emphasized text (see story_emphasis above); null = inherit the ambient color
    story_emphasis_color:string|null
    // Picture stories only: 'single' = one slide per page (image filling half); 'grid' = 4 slides
    // per page in a 2-column grid (image+text per row)
    story_layout:'single'|'grid'
    // Picture stories only: alternate which side the image appears on per slide, rather than
    // always the same side ('single': top; 'grid': left)
    story_alternate:boolean
    // Picture stories only, with a second translation: 'equal' scales it with each slide's fitted
    // text and emphasizes it like the first; 'reference' sets it plain at its ordinary size
    // (font_size * font_size2) on every slide, the first translation fitted around it
    story_text2:'equal'|'reference'

    // Title pages (global — applies uniformly to every title page in the document: standalone
    // title items and passage-auto-inserted title pages alike)
    titlepage_frame:string|null        // A frame: one of bookcover-core's BORDER_IDS; null = none
    titlepage_color_text:string|null   // null = default black
    titlepage_color_icon:string|null   // null = default black
    titlepage_color_frame:string|null  // null = default black
    titlepage_font:string|null         // null = auto (matches font_text)
    titlepage_text_size:number         // Size multiplier for the title + subtitle text (1 = default)
    titlepage_icon_size:number         // Size multiplier for the icon (1 = default)
    // Force every title page to start on this side; null = no forcing
    titlepage_always:'left'|'right'|null
    // Keep the back of every title page blank, whichever side it lands on
    titlepage_blank_back:boolean

    // Images (global — applies to every passage image; per-passage content is on ContentPassage)
    image_style:ImageStyle
    // Whether images are cropped to fit: every image beside text to the book's one shape (its
    // first image's, see BibleContent.book_image_shape) and every image alone to fill its page or
    // grid row. Otherwise each is shown whole at its own shape, as large as fits
    image_crop:boolean

    // Spacing
    margin_unit:MeasureUnit
    margin_top:number
    margin_bottom:number
    margin_inner:number
    margin_outer:number
    // Add the printing service's calculated binding gutter to the inner margin at compile time
    // (thicker books need a deeper gutter, so it can't just be baked into margin_inner)
    margin_gutter_auto:boolean
    column_gap:number

    // Legal
    public_domain:boolean
    app_link:boolean
    // Add a "customise and print this yourself" link + QR code (to the design/version's
    // production URL) to the attribution block
    design_link:boolean
}


// A single item in the document's content list
export type ContentItem = ContentTitle|ContentPassage|ContentCustom|ContentPictureStory|ContentToc



// Decorative title page item. Styling is document-wide (see Blueprint's titlepage_* fields) —
// this only carries the page's own text/icon content
export interface ContentTitle {
    type:'title'
    id:string
    title:string
    title_subtitle:string
    title_icon:string|null
}


// Contents page item (at most one per design; any after the first are ignored). title follows
// ContentPassage.title's convention: null is auto (the document language's "Contents"), '' no
// heading, anything else custom. `label` lists passages and stories under their titles (falling
// back to their references) or always their references. `passages` is whether passages and
// stories are listed by default. `include` forces a content item's line in (true) or out
// (false), and `group` a title page's line to a group heading (true) or a numbered line
// (false), each keyed by the item's id (see toc_candidates)
export interface ContentToc {
    type:'toc'
    id:string
    title:string|null
    label:'title'|'reference'
    passages:boolean
    include:Record<string, boolean>
    group:Record<string, boolean>
}


// Bible passage reference item (resolved to fetched content at render time). title/title_subtitle/
// title_icon mirror ContentTitle's fields — set when the passage should auto-show a title (as a
// title page or inline heading, per Blueprint.passage_title). title is nullable: null means
// "auto-generate the heading from the passage's own reference at render time", '' means
// "explicitly no heading" (distinct from null so a user can deliberately hide it), and a
// non-empty string is a literal custom title
export interface ContentPassage {
    type:'passage'
    id:string
    book:string
    start_chapter:number|null
    start_verse:number|null
    end_chapter:number|null
    end_verse:number|null
    title:string|null
    title_subtitle:string
    title_icon:string|null
    image:ContentPassageImage|null
}


// Credit for an image from an image collection (Freely Given Images), copied from the collection's
// manifest when the image is picked, so the copyright statement can attribute it (see
// copyright.ts) without fetching anything at render time
export interface ImageCredit {
    collection:string       // Collection id, e.g. "wildbible"
    attribution:string      // Who to credit, e.g. "Sweet Publishing"
    license:string          // Licence id, e.g. "cc-by-sa" or "custom-nc"
    license_name:string     // Licence as printed, e.g. "CC BY-SA"
}


// A reference to one image: either a URL to an external image service, or a user-uploaded image
// (content-addressed in Storage, mirroring CoverConfig's bg image). `url` is always the
// fetchable address the shared typst core package fetches via plain fetch() — for 'upload' it's
// the uploaded file's own download URL, so core never needs to know about Storage/Firebase at
// all. `path`/`hash` are app-layer bookkeeping only (upload dedup + version-freeze re-pathing),
// unused by core.
export interface ContentImageRef {
    source:'url'|'upload'
    url:string|null
    path:string|null
    hash:string|null
    // A smaller copy of the same image for previews and thumbnails, where `url` is one good enough
    // for a final build (an image collection's full.jpg, see with_preview_images)
    preview_url?:string
    // A larger copy than `url`, which a final build takes when the image fills a page (an image
    // collection's 4k.jpg, see with_large_images). Too big to use for every image of a book
    large_url?:string
    // Set for an image from a collection (and kept on its masked copies), absent otherwise
    credit?:ImageCredit
}


// An image shown in the top half of a passage's first page, before any headings/content.
// For the painted/torn image styles the reference points at a pre-masked variant rather than
// what the user actually supplied, so `original` keeps the unmasked source alongside it — the
// mask is applied to the original, never to an already-masked copy, and a frozen version can
// be turned back into an editable design without baking the mask in permanently (see
// content_images.ts and version_assets.ts). null when this *is* the original.
export interface ContentPassageImage extends ContentImageRef {
    original:ContentImageRef|null
}


// Custom rich-text page item (ProseMirror/Tiptap doc, converted to Typst at render time)
export interface ContentCustom {
    type:'custom'
    id:string
    name:string
    doc:PmDoc
    position:'top'|'middle'|'bottom'
}


// One slide of a picture story: an optional image plus a body that is either a Bible passage
// (same flat ref fields as ContentPassage, so gen_passage_bibles resolves it) or free rich text.
// mode selects which body is used; both sets of fields are always present (defaulted) so toggling
// the mode in the editor never loses the other side's input
export interface PictureStorySlide {
    id:string
    image:ContentPassageImage|null
    mode:'passage'|'text'
    // passage ref (mode === 'passage')
    book:string
    start_chapter:number|null
    start_verse:number|null
    end_chapter:number|null
    end_verse:number|null
    // When this slide starts on the verse the previous slide ends on, where that shared verse's
    // text divides between them: after its first sentence or before its last (see verse_split.ts).
    // Never shown in the editor; a predefined story sets it from its second image's id
    verse_split:'after_first'|'before_last'
    // Drop the first verse's first sentence, where a quotation opening mid-sentence also starts a
    // new one (see verse_split.ts), unless the previous slide shares that verse. Never shown in
    // the editor, which clears it when the start moves; a predefined story sets it to start
    // mid-verse
    drop_first_sentence?:boolean
    // free rich text (mode === 'text')
    doc:PmDoc
}


// A sequence of illustrated slides, rendered one page each. title/title_subtitle/title_icon
// mirror ContentPassage so an auto title page can be shown before the story (see
// Blueprint.passage_title). title follows the same null/''/string convention as
// ContentPassage.title, except the "auto" (null) case falls back to a reference spanning the
// story's passage-mode slides, or no heading at all if it has none
export interface ContentPictureStory {
    type:'picture_story'
    id:string
    title:string|null
    title_subtitle:string
    title_icon:string|null
    slides:PictureStorySlide[]
}


// --- Study notes -------------------------------------------------------------------------
// Fetched notes data for one book, already pre-rendered as Typst markup by the content API


// A note that spans a verse range, inserted at its start verse
export interface TypstNoteRange {
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
    contents:string  // pre-rendered Typst markup
}


// A book's full set of study notes: single-verse notes plus verse-range notes
export interface TypstNotesFile {
    notes_id:string
    book:string
    verses:Record<string, Record<string, string>>  // chapter -> verse -> Typst markup
    ranges:TypstNoteRange[]
}
