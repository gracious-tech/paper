
// New-design wizard support: the per-step draft of user selections, the design-type presets,
// and the assembly of a final Blueprint from a completed draft (only done once, at finish)

import {z} from 'zod'
import {PassageReference, last_verse} from '@gracious.tech/fetch-client'
import {COVER_TITLE_KEY} from 'paper-bible-typst'

import {content, ensure_bible_books_loaded} from '@/services/content'
import {get_default_blueprint, default_title, default_subtitle, title_capitals,
    font_default_for_bibles, replace_missing_bibles, default_bible, default_image_style,
    new_toc_item, wants_toc} from '@/services/blueprints'
import {auto_binding} from '@/services/binding_advice'
import {seed_cover_preset, apply_title_lines} from '@/services/cover'
import {story_title_lines} from '@/services/story_titles'
import {generate_token} from '@/services/utils'
import {STORY_COLLECTION, fetch_stories, fetch_image_credits, fetch_section_images,
    story_cover_image, story_to_slides, story_subtitle, story_canonical_cmp,
    fetch_collection_sections, fetch_book_images, fetch_shown_images, illustrated_book_content,
    illustrated_cover_image, story_in, story_reference_label} from '@/services/stories'

import type {Blueprint, ContentPassage, ContentPictureStory, CoverBgImage}
    from '@/services/types'
import type {Story} from '@/services/stories'
import type {StoryTitleLine} from '@/services/story_titles'
import type {Translate} from '@/services/i18n'
import type {CoverPreset} from '@/services/cover'


// The design types offered by the wizard's first step
export type NewDesignType = 'regular'|'reading'|'notes'|'study'|'picture_story'|'illustrated'


// The cover styles offered by the wizard's last step ('minimal' is home-printing only)
export type NewDesignCover = CoverPreset


// A single line of the free-text passage list (parsed eagerly so a tick can show validity;
// invalid lines keep their text so the user can fix them rather than losing the input)
export interface DraftPassage {
    id:string
    text:string  // Raw user input, kept editable
    book:string|null  // Parsed fields, or null/nulls if `text` isn't a recognised reference
    start_chapter:number|null
    start_verse:number|null
    end_chapter:number|null
    end_verse:number|null
}


// Per-step selections of the new-design wizard — assembled into a Blueprint only on finish,
// so going back and changing e.g. the type never needs to un-apply a previous choice
export interface NewDesignDraft {
    type:NewDesignType|null
    // The cover's printed title: null follows the content (see wizard_auto_title), '' is
    // deliberately none, anything else is the user's own. The design is listed by it too, else
    // by its first item, since the wizard never sets `blueprint.name` (renaming a design is done
    // from the /designs list — see resolve_design_name)
    title:string|null
    // The cover's printed subtitle: null follows the translations' names, or a picture story's
    // reference (see wizard_auto_subtitle), '' is deliberately none, anything else is the user's
    // own
    subtitle:string|null
    // Which of the two content sources below is used at build. Only the text types offer the
    // passage list: `picture_story` always uses its predefined stories (`stories`), `illustrated`
    // its books, whatever this says (see draft_uses_passages)
    book_mode:'books'|'passages'
    books:string[]  // fetch.bible book ids (order not significant; canonical order at build)
    stories:string[]  // Predefined picture-story ids (picture_story type only)
    // The image collection an illustrated Bible's pictures come from (illustrated type only),
    // chosen with the type itself
    illustration_style:string|null
    passages:DraftPassage[]  // Free-text passages (order significant; kept even if not active,
                              // so toggling `book_mode` back and forth doesn't lose entries)
    bibles:string[]  // 1-2 translation ids
    service_id:string|null  // 'home' or a printing-services id ('custom' isn't offered here)
    size_id:string|null
    cover:NewDesignCover|null
}


// One line of the free-text passage list. Per-field .catch() throughout so a single bad field
// degrades to a blank/unparsed line rather than dropping the user's other entries
const draft_passage_schema = z.object({
    id: z.string().min(1),
    text: z.string().catch(''),
    book: z.string().nullable().catch(null),
    start_chapter: z.number().nullable().catch(null),
    start_verse: z.number().nullable().catch(null),
    end_chapter: z.number().nullable().catch(null),
    end_verse: z.number().nullable().catch(null),
}) satisfies z.ZodType<DraftPassage>


// Validation for a stored wizard draft, which — like the blueprint beside it — is written by
// whoever can edit the design, frozen onto every version, and copied between accounts by the
// server. Everything else from a design doc goes through clean_blueprint(); this gets the same
// treatment, since build_new_blueprint() indexes TYPE_PRESETS by `type` and is_wizard_step_valid()
// walks the arrays, so a malformed draft would otherwise break the editor for its own owner.
// Type-locked against NewDesignDraft so any drift in the interface is a compile error
const wizard_draft_schema = z.object({
    // 'bilingual' was a type of its own until two translations got its settings whatever the
    // type (see TWO_TRANSLATIONS), so a draft that chose it now reads as the regular type
    type: z.preprocess(value => value === 'bilingual' ? 'regular' : value,
        z.enum(['regular', 'reading', 'notes', 'study', 'picture_story', 'illustrated'])
            .nullable()).catch(null),
    title: z.string().nullable().catch(null),
    subtitle: z.string().nullable().catch(null),
    book_mode: z.enum(['books', 'passages']).catch('books'),
    books: z.array(z.string()).catch([]),
    stories: z.array(z.string()).catch([]),
    illustration_style: z.string().nullable().catch(null),
    passages: z.array(draft_passage_schema).catch([]),
    bibles: z.array(z.string()).catch([]),
    service_id: z.string().nullable().catch(null),
    size_id: z.string().nullable().catch(null),
    cover: z.enum(['photo', 'pattern', 'icon', 'minimal', 'full_front', 'two_thirds', 'painted'])
        .nullable().catch(null),
}) satisfies z.ZodType<NewDesignDraft>


// A design's wizard state: the draft its steps were filled in with (null for designs the
// wizard never made), plus whether it's still showing the simplified editor rather than the
// full one. Two sibling fields rather than one nested object, because a design doc's fields
// are merged individually between co-editors — and a version freezes the design field for
// field, so both docs and both readers use exactly these names
export interface WizardState {
    wizard_draft:NewDesignDraft|null
    simple_mode:boolean
}


export function read_wizard_state(data:Record<string, unknown>):WizardState{
    // The wizard fields of a design or version doc, validated on the way back out — both are
    // client-written, so the draft gets the same treatment as the blueprint beside it.
    // simple_mode can't stand on its own: the simplified editor is just a view of the draft's
    // answers, so without one it would strand the user on a screen with nothing to show
    const wizard_draft = clean_wizard_draft(data['wizard_draft'])
    return {wizard_draft, simple_mode: !!wizard_draft && !!data['simple_mode']}
}


export function clean_wizard_draft(value:unknown):NewDesignDraft|null{
    // Validate a wizard draft read back from Firestore, or null if there isn't one at all
    // (designs the wizard never made). Invalid fields fall back to "not chosen yet", which the
    // stepper already knows how to present — see is_wizard_step_valid()
    if (value === null || value === undefined){
        return null
    }
    // A draft from before the subtitle field (which came with title's null) left a blank title
    // to mean "follow the content", which null means now ('' is no title at all)
    if (typeof value === 'object' && !('subtitle' in value) && 'title' in value
            && value.title === ''){
        value = {...value, title: null}
    }
    const result = wizard_draft_schema.safeParse(value)
    if (!result.success){
        return get_default_draft()
    }

    // Translations fetch.bible has since withdrawn are swapped exactly as clean_blueprint() swaps
    // them, since apply_wizard_edit() rebuilds the whole blueprint from this list. An empty list
    // still means "step not reached yet", so only a chosen-but-now-empty one gets the default
    const draft = result.data
    const chosen = draft.bibles.filter(id => id)
    if (chosen.length){
        draft.bibles = replace_missing_bibles(chosen)
        if (!draft.bibles.length){
            draft.bibles.push(wizard_default_bible(draft.type))
        }
    }
    return draft
}


// A fresh draft — nothing decided yet beyond the home-printing defaults that mirror
// get_default_blueprint() (used if the user picks "home" and changes nothing further). Bibles
// starts empty (rather than pre-filled with the preferred translation) so the "Translations"
// step isn't marked complete until the user actually reaches it — see NewDesignBibles.vue
export function get_default_draft():NewDesignDraft{
    return {
        type: null,
        title: null,
        subtitle: null,
        book_mode: 'books',
        books: [],
        stories: [],
        illustration_style: null,
        passages: [],
        bibles: [],
        service_id: null,
        size_id: null,
        cover: null,
    }
}


// The design-type presets: only the fields that differ from the blank default blueprint, so a
// type is a starting point the user can still edit field by field afterwards. Choosing two
// translations (which sets them side by side) adjusts any type further, see TWO_TRANSLATIONS,
// then by the type's own `diff_two` if it has one. `image` names the type's picture (see
// type_preset_image()); the picture types' have placeholder bars for text, so they need no
// per-locale renders (see .bin/gen_picture_type_images). An
// illustrated Bible opens each book on a title page, then gives each section a page of its own
// headed by its picture (see illustrated_book_content). Both picture types frame their title
// pages in Signal. A picture story's title pages always start on the left
export const TYPE_PRESETS:{id:NewDesignType, image:string, diff:Partial<Blueprint>,
        diff_two?:Partial<Blueprint>}[] = [
    {id: 'regular', image: 'standard', diff: {}},
    {id: 'reading', image: 'reading', diff: {
        columns: false,
        show_headings: false,
        show_chapters: false,
        show_verses: false,
        show_footnotes: false,
    }},
    {id: 'notes', image: 'notes', diff: {
        // NOTE Haven't increased line height since half_blank will double page size already
        show_footnotes: false,
        half_blank: 'right',
        bibles_layout: 'columns',  // Can't use other half
    }},
    {id: 'study', image: 'study', diff: {
        show_footnotes: false,
        notes: 'eng_tyndale',
    }},
    {id: 'illustrated', image: 'illustrated', diff: {
        hyphenate: false,
        passage_title: 'heading',
        // Headed by our shared breakdown, which the collection's sections are drawn from, so each
        // pictured passage opens on its section's heading (and an unpictured section merged into
        // one keeps its own) rather than wherever the translation's own fall
        standard_headings: true,
        titlepage_frame: 'signal',
        show_footnotes: false,
        show_chapters: false,
        show_verses: false,
        running_headings: false,
        running_position: 'footer',
        show_markings: false,
        font_size: 12,
        // Above the default, as each heads its section under its picture, with room around it
        show_headings_size: 1.25,
        spacing: 'relaxed',
    }, diff_two: {
        // Starting larger, two translations shrink it less far than other types
        font_size: 10,
    }},
    {id: 'picture_story', image: 'picture_story', diff: {
        hyphenate: false,
        line_height: 2,
        passage_title: 'titlepage',
        titlepage_frame: 'signal',
        titlepage_always: 'left',
        running_pages: false,
        running_position: 'footer',
        show_markings: false,
    }},
]


// What two translations change over any type's preset, as they're set side by side: twice as
// much text, so smaller and closer, and no footnotes, since only one translation would get them
// anyway. Headings stay as the type has them
const TWO_TRANSLATIONS:Partial<Blueprint> = {
    font_size: 9,
    line_height: 1.2,
    show_footnotes: false,
}


// A fresh blueprint with the draft's type preset, then its translations (and what having two of
// them changes, see TWO_TRANSLATIONS) — the start of both title_blueprint() and
// build_new_blueprint()
function preset_blueprint(draft:NewDesignDraft):Blueprint{
    const blueprint = get_default_blueprint()
    const preset = TYPE_PRESETS.find(preset => preset.id === draft.type)
    Object.assign(blueprint, preset?.diff ?? {})
    blueprint.bibles = draft.bibles.length ? [...draft.bibles] as [string, ...string[]]
        : [wizard_default_bible(draft.type)]
    if (blueprint.bibles.filter(id => id).length > 1){
        Object.assign(blueprint, TWO_TRANSLATIONS, preset?.diff_two ?? {})
    }
    return blueprint
}


// Every type picture's URL, keyed by its path (only URLs are bundled, so a visitor downloads
// just the pictures their own locale shows)
const type_images = import.meta.glob<string>('../assets/images/design_types/**/*.webp',
    {eager: true, query: '?url', import: 'default'})


// A type's picture in the given UI locale: Genesis 1 in that language's own Bible, rendered by
// .bin/gen_type_images, else the shared picture (the English screenshot, for a locale not rendered
// yet or one whose language fetch.bible has no Bible with Genesis in; or a picture type's, which
// has no words). While images of God are hidden, a picture type's shows none (`_no_god`)
export function type_preset_image(image:string, locale:string, hide_god:boolean):string|undefined{
    const dir = '../assets/images/design_types'
    return (hide_god ? type_images[`${dir}/type_${image}_no_god.webp`] : undefined)
        ?? type_images[`${dir}/${locale}/type_${image}.webp`] ?? type_images[`${dir}/type_${image}.webp`]
}


// Step ids of the wizard, in order — shared between DialogNewDesign.vue's stepper and the
// single-step sidebar editor (EditorWizardStep.vue) so both drive from one source of truth
export const WIZARD_STEPS = ['type', 'books', 'bibles', 'print', 'cover'] as const
export type WizardStep = typeof WIZARD_STEPS[number]


// Whether the draft's content comes from its free-text passage list rather than its books or
// stories. Never for the picture types, whose pictures are only known for their predefined
// stories (picture per verse) or each book's sections (picture per section)
export function draft_uses_passages(draft:NewDesignDraft):boolean{
    return draft.book_mode === 'passages' && draft.type !== 'picture_story'
        && draft.type !== 'illustrated'
}


// Whether a given step's choices in the draft are complete enough to move on/save — hoisted out
// of DialogNewDesign.vue so EditorWizardStep.vue's single-step Save button can reuse the exact
// same check
export function is_wizard_step_valid(draft:NewDesignDraft, step:WizardStep):boolean{
    if (step === 'type'){
        return draft.type !== null
            && (draft.type !== 'illustrated' || draft.illustration_style !== null)
    }
    if (step === 'books'){
        if (draft_uses_passages(draft)){
            return draft.passages.some(passage => passage.book !== null)
        }
        return draft.type === 'picture_story' ? draft.stories.length >= 1 : draft.books.length >= 1
    }
    if (step === 'bibles'){
        const bibles = draft.bibles.filter(id => id)
        const distinct = new Set(bibles).size === bibles.length
        return bibles.length >= 1 && distinct
    }
    if (step === 'print'){
        return draft.service_id !== null && draft.size_id !== null
    }
    return draft.cover !== null && wizard_cover_ids(draft).includes(draft.cover)
}


// Whether every step of the draft is complete (required before a create/edit-mode "type" save,
// since the stepper allows jumping between steps out of order)
export function all_wizard_steps_valid(draft:NewDesignDraft):boolean{
    return WIZARD_STEPS.every(step => is_wizard_step_valid(draft, step))
}


// Display label/subtitle per design type — hoisted out of NewDesignType.vue so the simple-mode
// summary row can show the same text as the wizard step itself
export function wizard_type_label(id:NewDesignType, t:Translate):
        {label:string, subtitle:string}{
    const labels:Record<NewDesignType, {label:string, subtitle:string}> = {
        regular: {
            label: t("svc.wizard.type_regular"),
            subtitle: t("svc.wizard.type_regular_desc"),
        },
        reading: {
            label: t("svc.wizard.type_reading"),
            subtitle: t("svc.wizard.type_reading_desc"),
        },
        notes: {
            label: t("svc.wizard.type_notes"),
            subtitle: t("svc.wizard.type_notes_desc"),
        },
        study: {
            label: t("svc.wizard.type_study"),
            subtitle: t("svc.wizard.type_study_desc"),
        },
        picture_story: {
            label: t("svc.wizard.type_story"),
            subtitle: t("svc.wizard.type_story_desc"),
        },
        illustrated: {
            label: t("svc.wizard.type_illustrated"),
            subtitle: t("svc.wizard.type_illustrated_desc"),
        },
    }
    return labels[id]
}


// Display label per cover style — hoisted out of NewDesignCover.vue for the same reason as
// wizard_type_label() above. A picture story's or illustrated Bible's styles all show its own
// picture, so they're named by where they place it (see PICTURE_COVERAGE in cover.ts)
export function wizard_cover_label(id:NewDesignCover, t:Translate):string{
    const labels:Record<NewDesignCover, string> = {
        photo: t("common.photo"),
        pattern: t("svc.wizard.cover_pattern"),
        icon: t("common.icon"),
        minimal: t("svc.wizard.cover_minimal"),
        full_front: t("svc.wizard.cover_full_front"),
        two_thirds: t("svc.wizard.cover_two_thirds"),
        painted: t("svc.wizard.cover_painted"),
    }
    return labels[id]
}


// The cover styles a draft is offered: a picture story's or illustrated Bible's own, which show
// its picture (an illustrated Bible's third the regular pattern, its book's illustration, rather
// than its picture painted in), or a regular design's, plus minimal ink when printing at home
// (which for a pictured type still shows its picture, painted in on white; see cover.ts)
export function wizard_cover_ids(draft:NewDesignDraft):NewDesignCover[]{
    const ids:NewDesignCover[] = draft.type === 'picture_story'
        ? ['full_front', 'two_thirds', 'painted']
        : draft.type === 'illustrated' ? ['full_front', 'two_thirds', 'pattern']
        : ['photo', 'pattern', 'icon']
    if (draft.service_id === 'home'){
        ids.push('minimal')
    }
    return ids
}


// Whether a design type's covers show one of its own pictures (see wizard_cover_photo)
export function wizard_type_pictured(type:NewDesignType|null):boolean{
    return type === 'picture_story' || type === 'illustrated'
}


// The English translation each pictured type starts in: a picture story the Everyday Version,
// whose plain, readable English suits a picture per verse, and an illustrated Bible the BSB
const PICTURED_ENGLISH_BIBLES:Partial<Record<NewDesignType, string>> = {
    picture_story: 'eng_ev',
    illustrated: 'eng_bsb',
}


// The translation a design of the given type is made in, for one otherwise made in `bible`: a
// pictured type swaps an English one for its own (see PICTURED_ENGLISH_BIBLES)
export function type_bible(type:NewDesignType|null, bible:string):string{
    const english = type && PICTURED_ENGLISH_BIBLES[type]
    if (english && content.translations[bible]?.language === 'eng'
            && english in content.translations){
        return english
    }
    return bible
}


// The translation a new design of the given type starts in: the user's usual one (see
// default_bible), swapped as type_bible says even when the user last used it, as their usual
// Bible was picked for another type of design
export function wizard_default_bible(type:NewDesignType|null):string{
    return type_bible(type, default_bible())
}


// The translation the wizard names books in and reads typed references against: the draft's first
// one, else the one its translations step will start it on
export function draft_names_bible(draft:NewDesignDraft):string{
    const bible = draft.bibles[0]
    return bible && bible in content.translations ? bible : wizard_default_bible(draft.type)
}


// Swap a draft's lone translation for the given type's default when it's still the current
// type's (so it was never picked by hand), before the type changes to it
export function follow_type_bible(draft:NewDesignDraft, type:NewDesignType):void{
    if (draft.bibles.length === 1 && draft.bibles[0] === wizard_default_bible(draft.type)){
        draft.bibles[0] = wizard_default_bible(type)
    }
}


// The first of a picture-story draft's predefined stories (in canonical order, as they're added),
// headed in the draft's first translation's words, and its section's image, which its cover is
// titled and illustrated by. null for any other draft, or before a story is chosen
export async function wizard_first_story(draft:NewDesignDraft)
        :Promise<{story:Story, photo:CoverBgImage|null}|null>{
    if (draft.type !== 'picture_story' || !draft.stories.length){
        return null
    }
    const [stories, section_images, credits] = await Promise.all(
        [fetch_stories(), fetch_section_images(STORY_COLLECTION), fetch_image_credits()])
    const selected = new Set(draft.stories)
    const story = stories.filter(item => selected.has(item.id)).sort(story_canonical_cmp)[0]
    if (!story){
        return null
    }
    return {story: await story_in(story, preset_blueprint(draft).bibles[0]),
        photo: story_cover_image(story.id, STORY_COLLECTION, section_images, credits)}
}


// The image a draft's photo cover is illustrated by: a picture story's first story's, an
// illustrated Bible's first picture in its style. null for any other draft, or before there's
// anything to take it from (the cover then gets a stock photo themed to the book)
export async function wizard_cover_photo(draft:NewDesignDraft):Promise<CoverBgImage|null>{
    if (draft.type === 'illustrated'){
        if (!draft.illustration_style){
            return null
        }
        const [sections, book_images, credits] = await Promise.all(
            [fetch_collection_sections(), fetch_book_images(), fetch_image_credits()])
        return illustrated_cover_image(draft.books, draft.illustration_style, sections,
            book_images, credits)
    }
    return (await wizard_first_story(draft))?.photo ?? null
}


// The given book ids in canonical order, whatever order they were picked in
function canonical_books(books:string[]):string[]{
    const selected = new Set(books)
    return content.collection
        .get_books(default_bible(), {whole: true})
        .map(book => book.id)
        .filter(id => selected.has(id))
}


// The professional trim sizes the wizard offers, each an exact match to a Lulu size id —
// hoisted out of NewDesignPrint.vue so the simple-mode summary row can name the size the same
// way the wizard did ("Small" rather than "Novella")
export function wizard_size_options(t:Translate):
        {id:string, label:string, dims:string, subtitle:string}[]{
    // Trim dimensions in inches, as the sizes are named in the printing industry
    const dims = (w:number, h:number) => t("wizard.print.dims_inches", {w, h})
    return [
        {id: 'novella', label: t("wizard.print.small"), dims: dims(5, 8),
            subtitle: t("wizard.print.size_small_desc")},
        {id: 'digest', label: t("wizard.print.medium"), dims: dims(5.5, 8.5),
            subtitle: t("wizard.print.size_medium_desc")},
        {id: 'us_trade', label: t("wizard.print.large"), dims: dims(6, 9),
            subtitle: t("wizard.print.size_large_desc")},
        {id: 'executive', label: t("wizard.print.extra_large"), dims: dims(7, 10),
            subtitle: t("wizard.print.size_xl_desc")},
    ]
}


// The wizard's label for a professional trim size, or null if it isn't one the wizard offers
// (the design was taken beyond the wizard's own choices in the full editor)
export function wizard_size_label(size_id:string, t:Translate):string|null{
    return wizard_size_options(t).find(option => option.id === size_id)?.label ?? null
}


// The wizard never offers booklet / image border / binding / ink / paper as choices — they all
// follow from the chosen service and design type (see build_new_blueprint).
// The binding also depends on how long the document turns out to be (auto_binding), so `pages`
// passes the open design's current page estimate when the wizard is re-run for an existing
// design — null for a brand new one, which has never been compiled. Either way the simple-mode
// watcher keeps it right from the first preview onwards (see watchers.ts)
function apply_wizard_print_defaults(blueprint:Blueprint, draft:NewDesignDraft,
        pages:number|null):void{
    blueprint.booklet = draft.service_id === 'home'
    blueprint.image_style = default_image_style(blueprint.service_id,
        wizard_type_pictured(draft.type))
    // A professionally printed book heads its passages with title pages, as picture types'
    // presets always do; at home, where every page costs paper, text types keep inline headings
    if (draft.service_id !== 'home'){
        blueprint.passage_title = 'titlepage'
    }
    blueprint.ink_type = 'bw'
    blueprint.paper_type = 'white'
    // Last, since the suitable bindings depend on the ink/paper/size set above
    blueprint.binding_type = auto_binding(blueprint, pages)
}


// One whole-book passage per book the draft picked, in canonical order — the books as the user
// chose them, which for an illustrated Bible its per-section content no longer shows
export function wizard_book_passages(draft:NewDesignDraft):ContentPassage[]{
    return canonical_books(draft.books).map((book, index) => ({type: 'passage',
        id: `wizard-book-${index}`, book, start_chapter: null, start_verse: null,
        end_chapter: null, end_verse: null, title: null, title_subtitle: '', title_icon: null,
        image: null}))
}


// A draft's content in outline, in a blueprint of its type and translations, for reading the
// automatic title from (see wizard_auto_title), which the title field needs synchronously: its
// passages (one whole-book passage per chosen book, which is all the title reads of an
// illustrated Bible's sections too), or a picture story's first story (`first_story`, see
// wizard_first_story), slideless, for its heading
function title_blueprint(draft:NewDesignDraft, first_story:Story|null):Blueprint{
    const blueprint = preset_blueprint(draft)
    // A passage item for a reference
    const passage = (ref:{book:string, start_chapter:number|null, start_verse:number|null,
            end_chapter:number|null, end_verse:number|null}, index:number) => ({type: 'passage',
        id: `wizard-title-${index}`, ...ref, title: null, title_subtitle: '', title_icon: null,
    } as ContentPassage)
    if (draft_uses_passages(draft)){
        blueprint.content = draft.passages
            .filter((item):item is DraftPassage & {book:string} => item.book !== null)
            .map((item, index) => passage(item, index))
    } else if (draft.type !== 'picture_story'){
        blueprint.content = wizard_book_passages(draft)
    } else if (first_story){
        blueprint.content = [{type: 'picture_story', id: 'wizard-title',
            title: first_story.heading, title_subtitle: '', title_icon: null, slides: []}]
    }
    return blueprint
}


// The title the cover gets while the wizard's title field hasn't been edited: the first
// included passage's reference (e.g. "Titus"), several books' title together (e.g. "The
// Gospels") or the first story's heading, as default_title() gives it. Empty when there's
// nothing to take it from (e.g. before any story is chosen)
export function wizard_auto_title(draft:NewDesignDraft, first_story:Story|null = null):string{
    const blueprint = title_blueprint(draft, first_story)
    return wizard_title_case(draft, default_title(blueprint), blueprint.bibles[0])
}


// An automatic title as the wizard's styles print it: in capitals (see title_capitals), except
// a picture story's, which reads more easily for children as written
export function wizard_title_case(draft:Pick<NewDesignDraft, 'type'>, title:string,
        bible:string|undefined):string{
    return draft.type === 'picture_story' ? title : title_capitals(title, bible)
}


// The lines a picture story's automatic title is laid out in (see story_titles.ts), or null for
// any other draft, a title the user has edited, or a heading with no layout
export async function wizard_title_lines(draft:NewDesignDraft, first_story:Story|null)
        :Promise<StoryTitleLine[]|null>{
    if (draft.type !== 'picture_story' || draft.title !== null || !first_story){
        return null
    }
    return story_title_lines(first_story, preset_blueprint(draft).bibles[0])
}


// The title the cover is seeded with: the user's own, or the content's until the field is
// edited (cleared means none)
export function wizard_title(draft:NewDesignDraft, first_story:Story|null = null):string{
    return (draft.title ?? wizard_auto_title(draft, first_story)).trim()
}


// The subtitle the cover gets while the wizard's subtitle field hasn't been edited: a picture
// story's first story's reference in the design's first translation (as its title is that story's
// heading, see wizard_auto_title), empty before a story is chosen or when its heading is that
// reference already and the title is still automatic (a title of the user's own no longer says
// it); else the names of the translations the design will print
// (the default one until some are chosen), one per line, each in capitals by its own language's
// rules (see title_capitals), as the wizard's styles print an automatic title
export function wizard_auto_subtitle(draft:NewDesignDraft, first_story:Story|null = null):string{
    if (draft.type === 'picture_story'){
        if (!first_story){
            return ''
        }
        const bible = preset_blueprint(draft).bibles[0]
        return draft.title === null ? story_subtitle(first_story, bible)
            : story_reference_label(first_story, bible)
    }
    const bibles = preset_blueprint(draft).bibles.filter(id => id)
    return default_subtitle(bibles).split('\n')
        .map((name, i) => title_capitals(name, bibles[i])).join('\n')
}


// How many lines the wizard's subtitle may have: one per translation, so two only when two are
// chosen (one name per line). More lines can still be added in the cover editor later
export function wizard_subtitle_lines(draft:NewDesignDraft):number{
    return draft.bibles.filter(id => id).length > 1 ? 2 : 1
}


// The subtitle's text fitted to `max` lines, any further lines joined onto the last with a space
// (as a subtitle typed for two translations reads once one is dropped). Whitespace is otherwise
// left alone, so the field can show this as it's typed
export function fit_subtitle_lines(text:string, max:number):string{
    const lines = text.split('\n')
    if (lines.length <= max){
        return text
    }
    const rest = lines.slice(max - 1).map(line => line.trim()).filter(line => line).join(' ')
    return [...lines.slice(0, max - 1), rest].join('\n')
}


// The subtitle the cover is seeded with: the user's own, or the automatic one until the field
// is edited (cleared means none). Fitted to the field's line limit, since pasted text or a
// translation dropped after typing can bring more lines than the field's Enter limit allows
export function wizard_subtitle(draft:NewDesignDraft, first_story:Story|null = null):string{
    const text = fit_subtitle_lines(draft.subtitle ?? wizard_auto_subtitle(draft, first_story),
        wizard_subtitle_lines(draft))
    return text.trim().split('\n').map(line => line.trim()).join('\n')
}


// Assemble the final Blueprint from a completed draft: defaults, then the type preset's diff,
// then each step's selections. Content becomes whole-book passages in canonical order (or the
// user's own passage list), after a contents page when there are several printed
// professionally. No copyright page is added — the auto-copyright statement lives on the back
// of the cover. Async because the picture_story and illustrated types look up the image
// collection's stories or sections (already cached by the time the wizard reaches this step).
// `pages` is the open design's current page estimate when rebuilding an existing design from an
// edited draft (see apply_wizard_edit), null for a brand new design — it only feeds the derived
// binding. `cover_photo` is a picture for the cover in place of the one the wizard picks from its
// own (see wizard_cover_photo)
export async function build_new_blueprint(draft:NewDesignDraft, pages:number|null = null,
        cover_photo:CoverBgImage|null = null):Promise<Blueprint>{

    // Every step's selection falls back to the blank default rather than being asserted
    // present: the wizard's own flow can't reach here with an incomplete draft, but a stored
    // one can be reopened a step at a time (see apply_wizard_edit), and a draft that failed
    // validation comes back blank (see clean_wizard_draft).
    // The type preset and translations come first, since the derived binding below depends on
    // the text size two translations set
    const blueprint = preset_blueprint(draft)

    // Printing — service and size are the only choices the wizard offers; booklet / binding /
    // ink / paper are derived (see apply_wizard_print_defaults)
    blueprint.service_id = draft.service_id ?? blueprint.service_id
    blueprint.size_id = draft.size_id ?? blueprint.size_id
    apply_wizard_print_defaults(blueprint, draft, pages)

    // Body font: Source Serif 4 for the languages it commonly covers, else Noto Serif (see
    // font_default_for_bibles)
    blueprint.font_text = font_default_for_bibles(blueprint.bibles)

    // Content: either one whole-book passage per selected book (canonical order regardless of
    // the order the user clicked them in), or the user's own passage list (their order, since
    // reordering it is the entire point of that mode), each showing its own heading. title is
    // left null ("auto") throughout — the Typst render pipeline generates a sensible heading
    // from each item's own reference at compile time (see bible_content.ts)

    // A picture story's first story, whose reference subtitles its cover (see wizard_auto_subtitle)
    let first_story:Story|null = null
    if (draft.type === 'picture_story'){
        // Predefined stories, in canonical order, each already illustrated (see story_to_slides),
        // headed in the design's first translation's words and referenced by its book names,
        // which only load with it (until then they're English)
        const bible = blueprint.bibles[0]
        const [stories, credits, shown] = await Promise.all([fetch_stories(),
            fetch_image_credits(), fetch_shown_images(), ensure_bible_books_loaded(bible)])
        const selected = new Set(draft.stories)
        const chosen = await Promise.all(stories.filter(story => selected.has(story.id))
            .sort(story_canonical_cmp).map(story => story_in(story, bible)))
        first_story = chosen[0] ?? null
        blueprint.content = chosen.map(story => ({
            type: 'picture_story',
            id: generate_token(),
            title: story.heading,
            title_subtitle: story_subtitle(story, bible),
            title_icon: null,
            slides: story_to_slides(story, STORY_COLLECTION, credits, shown),
        } as ContentPictureStory))
        // A lone story goes straight in, with no title page of its own: the cover names it
        // (turned off design-wide rather than blanking its title, which names it in the editor)
        if (chosen.length === 1){
            blueprint.passage_title = null
        }
    } else if (draft.type === 'illustrated'){
        // Every pictured section of each selected book (canonical order) as a passage of its
        // own, with the style's picture for it. Each book opens on a title page under its name in
        // the first translation, its chapters marked by badges, except a lone book of several
        // chapters, which the cover names, so its chapters open on title pages instead
        // Each book's title is stored in its translation's words, which only load with it
        const [sections, credits] = await Promise.all([fetch_collection_sections(),
            fetch_image_credits(), ensure_bible_books_loaded(blueprint.bibles[0])])
        const style = draft.illustration_style ?? ''
        const books = canonical_books(draft.books)
        const chapter_pages = books.length === 1 && (last_verse[books[0] ?? '']?.length ?? 0) > 1
        blueprint.content = books.flatMap(book => {
            const title = content.collection.reference_to_string(
                new PassageReference({book}), blueprint.bibles[0])
            return illustrated_book_content(book, title, style, sections, credits, !chapter_pages)
        })
        // Passages are untitled (their sections' headings head them), but a title the user adds
        // shows inline, so its page keeps its number
        blueprint.passage_title = 'heading'
        // A lone book of one chapter has nothing to mark
        blueprint.show_chapters = chapter_pages || books.length > 1
        blueprint.show_chapters_style = chapter_pages ? 'titlepage' : 'pill'
        // Each pictured section then opens like a story, under a centred heading
        blueprint.show_headings_align = 'center'
    } else if (draft.book_mode === 'passages'){
        blueprint.content = draft.passages
            .filter((passage):passage is DraftPassage & {book:string} => passage.book !== null)
            .map(passage => {
                const ref_args = {
                    book: passage.book,
                    start_chapter: passage.start_chapter,
                    start_verse: passage.start_verse,
                    end_chapter: passage.end_chapter,
                    end_verse: passage.end_verse,
                }
                return {
                    type: 'passage',
                    id: generate_token(),
                    ...ref_args,
                    title: null,
                    title_subtitle: '',
                    title_icon: null,
                } as ContentPassage
            })
    } else {
        blueprint.content = canonical_books(draft.books).map(book => {
            const ref_args = {
                book, start_chapter: null, start_verse: null, end_chapter: null, end_verse: null,
            }
            return {
                type: 'passage',
                id: generate_token(),
                ...ref_args,
                title: null,
                title_subtitle: '',
                title_icon: null,
            } as ContentPassage
        })
    }
    // Open with a contents page listing the stories or passages (see wants_toc), or an
    // illustrated Bible's books. Every section of an illustrated Bible being a passage of its own,
    // it has one for several books, listing just their title pages
    const illustrated = draft.type === 'illustrated'
    if (illustrated ? canonical_books(draft.books).length > 1
            : wants_toc(blueprint.content, blueprint.service_id)){
        blueprint.content.unshift(new_toc_item(!illustrated))
    }
    // Cover: a seeded preset the user refines later in the cover widget, titled from the content
    // until the wizard's title field is edited. The wizard's cover cards render exactly this
    // (see NewDesignCover.vue), so what's picked is what's made. An edited title,
    // even a cleared one, is marked as the user's own so it stops following any later rename.
    // `name` stays blank either way: the design's listed name resolves through the cover title,
    // else its first item (see resolve_design_name/gen_name_auto), so no title on the cover
    // never leaves the design unnamed
    if (draft.cover){
        // A picture story's or illustrated Bible's covers show one of its own pictures (all
        // cached by the wizard's earlier steps), unless given one; without one the photo style gets a stock photo
        // themed to the book like any other design
        const photo = cover_photo ?? await wizard_cover_photo(draft)
        blueprint.cover = seed_cover_preset(draft.cover, blueprint, photo,
            draft.type === 'picture_story')
        // The automatic title is the one the wizard's title field shows (wizard_title), so the
        // two can't drift apart
        blueprint.cover.form[COVER_TITLE_KEY] = wizard_title(draft, first_story)
        if (draft.title !== null){
            blueprint.cover.title_custom = true
        } else {
            // A picture story's heading laid out in lines where it has a layout
            const lines = await wizard_title_lines(draft, first_story)
            if (lines){
                apply_title_lines(blueprint.cover.form, lines)
            }
        }
        blueprint.cover.form['subtitle'] = wizard_subtitle(draft, first_story)
    }

    return blueprint
}
