// Building and creating the example designs (defined in example_designs.ts) — each is a real,
// ready-to-print Blueprint a new user can create with one click rather than stepping through the
// wizard. Diffs mirror new_design.ts's TYPE_PRESETS convention: only the fields that differ from
// the default blueprint are listed. Picture examples are built by the wizard itself, from the
// draft that would make them, since their content comes from the image collection

import {content} from '@/services/content'
import {get_default_blueprint, font_default_for_bibles, guess_paper_size, default_bible,
    default_image_style, title_capitals, new_toc_item, wants_toc}
    from '@/services/blueprints'
import {seed_cover_preset, apply_title_lines, match_spine_title} from '@/services/cover'
import {join_title_lines} from '@/services/story_titles'
import {collection_cover_image, fetch_image_credits, fetch_shown_images}
    from '@/services/stories'
import {build_new_blueprint, get_default_draft, wizard_title_case, type_bible}
    from '@/services/new_design'
import {generate_token} from '@/services/utils'
import {locale} from '@/services/i18n'
import {create_design} from '@/services/designs'
import {EXAMPLE_DESIGNS, example_cover_overrides, example_label}
    from '@/services/example_designs'

import type {Blueprint, ContentCustom, ContentPassage, CoverBgImage} from '@/services/types'
import type {Translate} from '@/services/i18n'
import type {ExampleDesign, ExampleLabel} from '@/services/example_designs'
import type {StoryTitleLine} from '@/services/story_titles'
import type {NewDesignDraft} from '@/services/new_design'


// One whole-book ContentPassage per given book id, in the Bible's own canonical order regardless
// of the order given — mirrors new_design.ts's book-mode content building
function whole_books(book_ids:string[]):ContentPassage[]{
    const selected = new Set(book_ids)
    const canonical = content.collection
        .get_books(default_bible(), {whole: true})
        .map(book => book.id)
        .filter(id => selected.has(id))
    return canonical.map(book => ({
        type: 'passage', id: generate_token(), book,
        start_chapter: null, start_verse: null, end_chapter: null, end_verse: null,
        title: null, title_subtitle: '', title_icon: null, image: null,
    }))
}


// A centered, italic dedication page for the user to personalise
export function personal_message_item(t:Translate):ContentCustom{
    return {
        type: 'custom',
        id: generate_token(),
        name: t("svc.examples.message_name"),
        doc: {type: 'doc', content: [{
            type: 'paragraph',
            attrs: {textAlign: 'center'},
            content: [
                {type: 'text', text: t("svc.examples.message_body"), marks: [{type: 'italic'}]},
            ],
        }]},
        position: 'middle',
    }
}


// Where an example is printed: the service and size its diff names, else at home on the user's
// likely printer paper size rather than always A4
function example_print(example:ExampleDesign):{service_id:string, size_id:string}{
    const service_id = example.diff.service_id ?? 'home'
    const size_id = example.diff.size_id
        ?? (service_id === 'home' ? guess_paper_size() : get_default_blueprint().size_id)
    return {service_id, size_id}
}


// A text example's blueprint: defaults, its diff, its books, then a cover seeded from its preset
// with the example's own title (there's no wizard title field involved here, so it's staged
// directly rather than through blueprint.name)
function text_example_blueprint(example:ExampleDesign, title:string, message:ContentCustom|null,
        bible:string):Blueprint{
    const blueprint = get_default_blueprint()
    blueprint.bibles = [bible]
    Object.assign(blueprint, example.diff, example_print(example))
    // Only home printing folds a booklet, as in the wizard. Settled before the cover is seeded
    // below, whose defaults are sized from the reading page — which a booklet halves
    blueprint.booklet = blueprint.service_id === 'home'
    blueprint.image_style = default_image_style(blueprint.service_id, false)

    // The user's translation leads, so the printed copyright page and headings are in their
    // language; the example's own translation(s) follow (unless `trans_first`), leaving out the
    // one they read already
    if (example.trans){
        const others = example.trans.filter(id => id !== bible)
        blueprint.bibles = example.trans_first && others[0]
            ? [others[0], ...others.slice(1), bible] : [bible, ...others]
    }
    blueprint.font_text = font_default_for_bibles(blueprint.bibles)

    blueprint.content = whole_books(example.books)
    // Opens with a contents page as the wizard's designs do
    if (wants_toc(blueprint.content, blueprint.service_id)){
        blueprint.content.unshift(new_toc_item())
    }
    if (message){
        blueprint.content.unshift(message)
    }

    // Staged on `name` since that's what seed_cover_preset() reads the title from (see
    // build_new_blueprint() for the same pattern)
    blueprint.name = title
    blueprint.cover = seed_cover_preset(example.cover, blueprint)
    blueprint.name = ''
    return blueprint
}


// A picture example's blueprint, built by the wizard from the draft that would make it (its
// stories, or its books in its picture style, read in `bible` or the English translation the
// wizard starts its type in (see type_bible), printed where it says and titled
// in its own words, cased as the wizard cases its automatic titles, and subtitled as the wizard
// would if `subtitle` is null), then given the rest of its diff (e.g. colour ink, which the
// wizard doesn't ask about)
async function picture_example_blueprint(example:ExampleDesign,
        pictures:NonNullable<ExampleDesign['pictures']>, title:string, subtitle:string|null,
        message:ContentCustom|null, bible:string):Promise<Blueprint>{
    const content:Partial<NewDesignDraft> & Pick<NewDesignDraft, 'type'> = 'stories' in pictures
        ? {type: 'picture_story', stories: [...pictures.stories]}
        : {type: 'illustrated', books: [...example.books], illustration_style: pictures.style}
    // In the translation the wizard starts its type in, for an English reader
    const read_in = type_bible(content.type, bible)
    const draft:NewDesignDraft = {
        ...get_default_draft(),
        ...content,
        title: wizard_title_case(content, title, read_in),
        subtitle,
        bibles: [read_in],
        ...example_print(example),
        cover: example.cover,
    }
    // Its own cover picture is placed as the wizard places one of its own (only on the front, for
    // the full front style), rather than in what the style draws without one
    const blueprint = await build_new_blueprint(draft, null, await example_cover_picture(example))
    Object.assign(blueprint, example.diff)
    if (message){
        blueprint.content.unshift(message)
    }
    return blueprint
}


// An example's own cover picture as the user's hidden tags allow, credited: itself, its version
// without God in it, else its stand-in (`cover_picture_no_god`), or null to leave the wizard's
// pick
async function example_cover_picture(example:ExampleDesign):Promise<CoverBgImage|null>{
    if (!example.cover_picture){
        return null
    }
    const {collection} = example.cover_picture
    const image_id = (await fetch_shown_images())(collection, example.cover_picture.image_id)
    const picture = image_id ? {collection, image_id} : example.cover_picture_no_god
    return picture ? collection_cover_image(picture.collection, picture.image_id,
        await fetch_image_credits()) : null
}


// Build a real Blueprint for an example, with a cover carrying the example's own title (in two
// sized lines when it has a lead-in) and subtitle (a null one leaving a picture example the
// wizard's).
// `message` is the example's translated opening message page, if it has one. `bible` is the
// translation the example is read in (beside any of its own, see `trans`). `ui_locale` is the
// language the cover is written in, which decides its fonts (see example_cover_overrides).
// Async since a picture example's stories or sections come from the image collection
export async function build_example_blueprint(example:ExampleDesign,
        label:Pick<ExampleLabel, 'title'|'title_lead'|'subtitle'>, message:ContentCustom|null,
        bible:string, ui_locale:string):Promise<Blueprint>{
    // Capitalised by the rules of the language the cover is written in, which `bible` is read in
    const caps = (text:string) => example.capitals ? title_capitals(text, bible) : text
    const lines:StoryTitleLine[] = [
        ...(label.title_lead ? [{text: caps(label.title_lead), small: true}] : []),
        {text: caps(label.title)},
    ]
    const title = join_title_lines(lines)
    const subtitle = example.capitals === 'all' && label.subtitle !== null
        ? title_capitals(label.subtitle, bible) : label.subtitle
    const blueprint = example.pictures
        ? await picture_example_blueprint(example, example.pictures, title, subtitle, message,
            bible)
        : text_example_blueprint(example, title, message, bible)

    // The example's own refinements of its cover, which keeps its title whatever the design is
    // renamed to, with the spine following any change to the title's weight or colour
    const cover = blueprint.cover!
    Object.assign(cover.form, example_cover_overrides(example, ui_locale))
    match_spine_title(cover.form)
    if (example.cover_bg_image){
        cover.bg_image = {kind: 'builtin', id: example.cover_bg_image}
    }
    if (subtitle !== null){
        cover.form['subtitle'] = subtitle
    }
    if (lines.length > 1){
        apply_title_lines(cover.form, lines)
    }
    cover.title_custom = true
    return blueprint
}


// Create and open a real design from an example, ready to refine further or print as-is. Its
// cover and message page are written in the app's language, so it's read in a translation in
// that language too, rather than the browser's preferred one (the two differ once a language is
// picked by hand) — else its printed copyright page and chapter headings, which follow the
// Bible, wouldn't match its own cover
export async function create_example_design(id:string, t:Translate):Promise<string>{
    const example = EXAMPLE_DESIGNS.find(item => item.id === id)!
    const label = example_label(id, t)
    const message = example.message ? personal_message_item(t) : null
    const bible = content.collection.get_preferred_resource([locale.value]).id
    return create_design(
        await build_example_blueprint(example, label, message, bible, locale.value))
}
