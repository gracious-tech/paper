
// Public API for paper-bible-typst

// Inner function: generates a single compilable Typst document string
export {generate_typst} from './generate.js'

// Full pipeline: generates, compiles (via provided function), and post-processes to PDF
export {generate_pdf} from './pdf_postprocess.js'

// Wraps a compiled interior in its split cover, for services that bind the cover in
export {bind_cover, bind_cover_pages, bind_cover_sheet} from './cover_pages.js'

// Preview pipeline: the printed pages in reading order, one standalone SVG each (the app lays
// them out as a phone's column or a desktop's facing-page spreads)
export {generate_svg_preview, split_typst_svg, parse_standalone_svg, svg_page_markup}
    from './svg_pages.js'
export type {SvgPage, SvgCompileFn} from './svg_pages.js'

// Preview truncation: cuts an over-long request down to a fast-compiling window of content
export {truncate_for_preview, PREVIEW_CHAR_LIMIT, ESTIMATE_CHAR_LIMIT, PREVIEW_LIMITS}
    from './preview.js'
export type {PreviewSection, PreviewSize, PreviewTruncation, PreviewPages} from './preview.js'

// Bundled font manifest helpers (used by the web/node compilers to load fonts). The manifest
// itself is loaded at runtime by typst-fonts/node or typst-fonts/web from the assets tree
export {get_bundled_font, collect_fonts} from './fonts.js'
export type {BundledFont} from './fonts.js'

// Bible-content resolver: turns a user Blueprint into a resolved TypstRequest (fetches/caches)
export {BibleContent} from './bible_content.js'

// fetch.bible's shared section headings (BibleContent.section_headings fetches them)
export {SectionHeadings, SectionHeadingsSource, section_headings_id} from './section_headings.js'
export type {SectionHeading, SectionRange, SectionHeadingsIndex} from './section_headings.js'

// Which lines a contents page lists, shared by its render and its editor
export {toc_candidates, story_reference} from './toc.js'
export type {TocCandidate, DescribeRef} from './toc.js'
export type {BibleContentOptions} from './bible_content.js'

// The borders module a framed title page imports, as the file a request's assets must carry
export {BORDERS_TYPST_FILE, BORDERS_TYPST_BYTES} from './content_title.js'

// Storage paths for a design's uploaded assets (shared so client and server never diverge)
export {design_assets_prefix, version_assets_prefix, design_cache_prefix, asset_basename,
    to_version_asset, to_design_asset, DESIGN_ASSETS, VERSION_ASSETS, DESIGN_CACHE}
    from './asset_paths.js'
export type {StoredFontMeta} from './asset_paths.js'

// Blueprint <-> Firestore doc-shape splitting (shared so client and server never diverge)
export {split_blueprint_doc, join_blueprint_doc, resolve_design_name, get_cover_title,
    get_cover_title_from_form, COVER_TITLE_KEY} from './blueprint_doc.js'
export type {BlueprintDocFields} from './blueprint_doc.js'

// Constants shared between the app and the server
export {SCHEMA_VERSION, PDF_LIFETIME_MS, LARGE_PDF_BYTES, LARGE_PDF_LIFETIME_MS,
    COMPILE_STATS_LIFETIME_MS, QUOTA_LIFETIME_MS, SPACING_SCALE} from './consts.js'

// Forward migration of stored blueprints written under an older SCHEMA_VERSION. Designs are
// migrated on read and persist the upgrade on their next save; versions are migrated per-read
// into a clone and never rewritten (see migrate.ts)
export {migrate_blueprint_doc, migrate_version_blueprint, migration_steps,
    MIGRATIONS} from './migrate.js'
export type {BlueprintMigration} from './migrate.js'

// Blueprint defaults, apart from `bibles` (the app's get_default_blueprint adds that), and the
// filling in of fields a stored doc predates
export {blueprint_defaults, fill_blueprint_defaults} from './blueprint_defaults.js'

// Blueprint shape validation (schema factory — callers supply the defaults to fall back to)
export {make_blueprint_schema, clean_content_items, cover_config_schema} from './blueprint_schema.js'

// Cover render helpers (blueprint size overlay + render cache key) and the shape check that
// bounds any builtin background reference
export {cover_bg_key, cover_form_for_render, cover_render_key, is_builtin_background,
    is_known_builtin_background, cover_page_geometry, crop_cover_svg, cover_prints_split,
    cover_bound_in, bound_cover_pages, version_cover_bound_in, version_bound_cover_pages,
    COVER_BOUND_PAGES} from './cover.js'
export type {CoverPageGeometry} from './cover.js'

// Trim-size resolution (service + named size, or custom dimensions) and a mm/in converter —
// used for the interior margin clamp and, in the app, the cover's create-time back-margin seed
export {resolve_trim, resolve_reading_trim, convert_unit, typst_unit, resolve_binding_gutter,
    resolve_interior_bleed, usable_length, resolve_page_config, cover_in_interior} from './trim.js'

// The shape a painted/torn image is cropped to before its edge is painted on, and where the
// processed copy lives (made in the browser, found by the server's previews)
export {framed_image_crops, framed_image_variants, crop_region,
    frame_orientation, is_frame_style, FRAME_STYLES, content_images} from './framed_images.js'
export type {FramedCrop, FrameImageFn, FrameStyle} from './framed_images.js'

// Whether a passage image's url is one a server-side compile may fetch — the content list is
// client-written, so the compile service checks every url before accepting a version. Plus the
// magic-number check that decides an image's real format whatever its name or type says
export {fetch_image_bytes, is_fetchable_image_url, MAX_IMAGE_BYTES, sniff_image_mime}
    from './image_cache.js'
export {with_preview_images} from './preview_images.js'

// Custom-page prose helpers (ProseMirror → Typst + the auto-copyright marker)
export {prose_to_typst, prose_to_text, doc_has_copyright, replace_copyright_marker,
    resolve_prose_dir, COPYRIGHT_MARKER} from './prose.js'
export type {PmDoc} from 'pm-to-typst'

// Copyright/attribution statement builder — shared by the interior compile (bible_content) and
// the cover blurb (the default cover seeds the AUTO-COPYRIGHT marker into its rear text)
export {gen_copyright_typst, cover_typst_substitutions} from './copyright.js'
export {doc_translator, doc_language, doc_has} from './doc_strings.js'
export type {DocKey, DocTranslate} from './doc_strings.js'

// The named parts of the Bible, and the title a book of several Bible books is given
export {book_group, books_title, canonical_books} from './book_groups.js'
export type {BookGroupId} from './book_groups.js'

// All types
export type {
    TypstRequest,
    PageConfig,
    TypographyConfig,
    TitlepageConfig,
    FeatureConfig,
    TypstContentItem,
    TypstPassage,
    TypstPassageImage,
    BiblePassageData,
    TypstTitlePage,
    TypstCustomPage,
    TypstLinesPage,
    TypstPictureStory,
    TypstPictureStorySlide,
    TypstToc,
    TypstTocEntry,
    CompileFn,
    ProgressFn,
    ProgressStage,
    ProgressEvent,
    Blueprint,
    CoverConfig,
    CoverBgImage,
    ContentItem,
    ContentTitle,
    ContentPassage,
    ContentPassageImage,
    ContentImageRef,
    ImageCredit,
    ContentCustom,
    ContentPictureStory,
    ContentToc,
    PictureStorySlide,
    ImageStyle,
    MeasureUnit,
    TextDir,
    LineRuling,
} from './types.js'
