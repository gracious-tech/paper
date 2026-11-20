// The browser half of .bin/gen_wizard_covers (see app/tools/gen_wizard_covers.ts, which loads this
// module into a page on the app's own Vite dev server). It lists every cover the new-design
// wizard creates automatically, built through the app's own build_new_blueprint() exactly as
// Create builds it, merges the combinations of choices that create the same cover, and renders
// each cover's trimmed front through the app's own cover worker

import {RENDER_VERSION} from 'bookcover-core'
import {cover_form_for_render} from 'paper-bible-typst'

import {bible_content, content} from '@/services/content'
import {load_locale} from '@/services/i18n'
import {page_count_guess} from '@/services/state'
import {render_cover_panels} from '@/services/cover'
import {build_new_blueprint, get_default_draft, wizard_cover_ids} from '@/services/new_design'
import {fetch_stories, fetch_illustration_styles, story_canonical_cmp, STORY_COLLECTION}
    from '@/services/stories'

import type {NewDesignDraft} from '@/services/new_design'
import type {CoverConfig} from '@/services/types'


// The translation every cover is made for
const BIBLE = 'eng_bsb'

// One size per kind of printing (the front's layout scales with it)
const HOME_SIZE = 'a4'
const PRO_SERVICE = 'lulu'
const PRO_SIZE = 'us_trade'

// The width covers are shown at for their screenshot, in pixels
const CARD_WIDTH = 520

// Bump to re-render every cover after changing how they're rendered here
const GENERATOR_VERSION = 1


// One combination of wizard choices, the filter tags it's shown under, and its name
export interface Combo {
    draft:NewDesignDraft
    tags:Record<string, string>
    label:string
}

// One distinct cover, with every combination that creates it. Its id is a hash of what it
// renders from, so an unchanged cover keeps its id (and its earlier render)
export interface Job {
    id:string
    combos:Combo[]
}


// Load the Bible collection and English UI (once per page)
const ready = (async () => {
    await bible_content.init()
    content.collection = bible_content.collection
    content.translations = content.collection.get_resources({object: true})
    content.languages = content.collection.get_languages({object: true})
    await load_locale('en')
})()


// The printing options as draft fields, with their tag
const PRINTINGS:{tag:string, service_id:string, size_id:string}[] = [
    {tag: 'professional', service_id: PRO_SERVICE, size_id: PRO_SIZE},
    {tag: 'home', service_id: 'home', size_id: HOME_SIZE},
]


// Every combination of content, printing and cover style the wizard offers. The regular type
// stands for reading, notes and study too, whose presets never touch the cover
async function all_combos():Promise<Combo[]>{
    const combos:Combo[] = []
    const books = content.collection.get_books(BIBLE, {whole: true}).map(book => ({id: book.id,
        name: book.name || book.id, testament: book.ot ? 'OT' : 'NT'}))

    // Add a content choice in each printing and each cover style offered for it. Home printing
    // only adds a white margin round the others, so only its own style, minimal ink, is shown
    const add = (base:Partial<NewDesignDraft>, tags:Record<string, string>, label:string) => {
        for (const printing of PRINTINGS){
            const draft:NewDesignDraft = {...get_default_draft(), bibles: [BIBLE], ...base,
                service_id: printing.service_id, size_id: printing.size_id}
            for (const cover of wizard_cover_ids(draft)){
                if (printing.tag === 'home' && cover !== 'minimal'){
                    continue
                }
                combos.push({draft: {...draft, cover}, label,
                    tags: {...tags, printing: printing.tag, style: cover}})
            }
        }
    }

    // Regular designs: each book alone
    for (const book of books){
        add({type: 'regular', books: [book.id]},
            {kind: 'regular', group: book.testament, book: book.id}, book.name)
    }

    // Every named part of the Bible, then other sets of books (see books_title)
    const ids = books.map(book => book.id)
    const span = (first:string, last:string) =>
        ids.slice(ids.indexOf(first), ids.indexOf(last) + 1)
    const groups:[string, string[]][] = [
        ['Whole Bible', ids],
        ['Old Testament', span('gen', 'mal')],
        ['New Testament', span('mat', 'rev')],
        ['Pentateuch', span('gen', 'deu')],
        ['History Books', span('jos', 'est')],
        ['Wisdom Books', span('job', 'sng')],
        ['Prophets', span('isa', 'mal')],
        ['Major Prophets', span('isa', 'dan')],
        ['Minor Prophets', span('hos', 'mal')],
        ['Gospels', span('mat', 'jhn')],
        ['Gospels and Acts', span('mat', 'act')],
        ['Paul\'s Letters', span('rom', 'phm')],
        ['General Letters', span('heb', 'jud')],
        ['General Letters without Hebrews', span('jas', 'jud')],
        ['Letters', span('rom', 'jud')],
        ['Two books: Ruth, Esther', ['rut', 'est']],
        ['Shared name: 1-2 Peter', ['1pe', '2pe']],
        ['Shared name: 1-3 John', ['1jn', '2jn', '3jn']],
        ['Other books: Ruth, Esther, Jonah', ['rut', 'est', 'jon']],
    ]
    for (const [name, group_books] of groups){
        add({type: 'regular', books: group_books}, {kind: 'regular', group: 'multi', book: 'multi'},
            name)
    }

    // A passage rather than whole books
    add({type: 'regular', book_mode: 'passages', passages: [{id: 'p', text: 'John 3:1-21',
        book: 'jhn', start_chapter: 3, start_verse: 1, end_chapter: 3, end_verse: 21}]},
        {kind: 'regular', group: 'passage', book: 'jhn'}, 'John 3:1-21')

    // Picture stories: each story alone, illustrated by the stories' collection
    for (const story of [...await fetch_stories()].sort(story_canonical_cmp)){
        add({type: 'picture_story', stories: [story.id]},
            {kind: 'picture_story', illustration: STORY_COLLECTION, group: 'NT', book: story.book},
            `${story.heading} (${story.id})`)
    }

    // Illustrated Bibles: each style, each book it illustrates alone
    for (const style of await fetch_illustration_styles()){
        for (const id of style.books){
            const book = books.find(item => item.id === id)
            add({type: 'illustrated', illustration_style: style.id, books: [id]},
                {kind: 'illustrated', illustration: style.id, group: book?.testament ?? '',
                    book: id},
                `${book?.name ?? id} — ${style.title}`)
        }
    }
    return combos
}


// What a cover's front renders from, as text: its form but for the spine and paper fields, which
// never reach the front, and its background
function render_key(cover:CoverConfig, form:Record<string, unknown>):string{
    const {page_count: _p, binding_type: _b, paper_type: _pt, ink_type: _i, ...rest} = form
    return JSON.stringify([rest, cover.bg_image, RENDER_VERSION, GENERATOR_VERSION])
}


// A short hex SHA-256 of some text
async function short_hash(text:string):Promise<string>{
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    return [...new Uint8Array(digest)].slice(0, 5)
        .map(byte => byte.toString(16).padStart(2, '0')).join('')
}


// List every distinct cover, each with the combinations that create it, in the order the first of
// them was listed
export async function list_jobs():Promise<Job[]>{
    await ready
    const jobs = new Map<string, Job>()
    for (const combo of await all_combos()){
        const blueprint = await build_new_blueprint(combo.draft)
        const cover = blueprint.cover!
        const id = await short_hash(render_key(cover,
            cover_form_for_render(cover, blueprint, page_count_guess())))
        const job = jobs.get(id)
        if (job){
            job.combos.push(combo)
        } else {
            jobs.set(id, {id, combos: [combo]})
        }
    }
    return [...jobs.values()]
}


// Show an SVG as the page's only image (#shot) at the card width, for the generator to
// screenshot (a canvas it's drawn into is tainted, so it can't be exported from the page itself)
async function show(svg:string):Promise<void>{
    document.getElementById('shot')?.remove()
    const img = new Image()
    img.id = 'shot'
    img.width = CARD_WIDTH
    img.style.display = 'block'
    img.style.background = '#fff'
    const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml'}))
    img.src = url
    await img.decode()
    document.body.style.margin = '0'
    document.body.append(img)
    // Let it paint before the screenshot
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    URL.revokeObjectURL(url)
}


// Render a cover (built from one of its combinations) as the app creates it and show it as #shot,
// returning its title and subtitle
export async function render_job(draft:NewDesignDraft):Promise<{title:string, subtitle:string}>{
    await ready
    const blueprint = await build_new_blueprint(draft)
    const pages = page_count_guess()
    const form = cover_form_for_render(blueprint.cover!, blueprint, pages)
    await show((await render_cover_panels(blueprint, pages)).front)
    return {title: String(form['title1'] ?? ''), subtitle: String(form['subtitle'] ?? '')}
}
