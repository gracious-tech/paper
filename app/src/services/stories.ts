
import {FetchClient, PassageReference, books_ordered} from '@gracious.tech/fetch-client'

import {content, endpoint, ensure_bible_books_loaded} from '@/services/content'
import {default_bible} from '@/services/blueprints'
import {generate_token} from '@/services/utils'
import {fetch_bible_section_headings, fetch_section_headings} from '@/services/section_headings'
import {ui_bible} from '@/services/ui_books'
import {hidden_image_tags} from '@/services/images_of_god'

import type {SectionData} from '@gracious.tech/fetch-client'
import type {Blueprint, ContentPassage, ContentPassageImage, ContentTitle, CoverBgImage,
    ImageCredit, PictureStorySlide} from '@/services/types'


// The collection picture stories are illustrated from. The story helpers below each take the
// collection as an argument, so letting the user choose one later only changes their callers
export const STORY_COLLECTION = 'wildbible'


// Where the predefined story list + images are served from (see vite.config.mts)
export const image_endpoint = import.meta.env.IMAGES_ENDPOINT


// One verse of a predefined story, with any illustrating images keyed by collection
export interface StoryVerse {
    chapter:number
    verse:number
    images:Record<string, string[]>
}


// A predefined picture story, as published in stories.json. Its id and heading are its
// section's, though its own range may be narrower, or take in sections either side of it
export interface Story {
    id:string
    book:string
    heading:string
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
    // Begins partway into its first verse (see drop_first_sentence in verse_split.ts in typst)
    starts_mid_verse?:true
    collections:string[]
    verses:StoryVerse[]
}


// A story's computed significance (defaults to 3/3 when no fetch.bible section overlaps it)
export interface StorySignificance {
    importance:number
    popularity:number
}


// The fields of a collection's metadata in manifest.json that naming and crediting it need
interface CollectionMeta {
    title:string
    license:string
    license_name?:string
    attribution:string
    // The id of the image that best represents the collection as a whole, if it names one
    image?:string
    // Whether every image has a 4k.jpg
    has_4k?:true
}


// A collection's credit, with whether its images have a 4k.jpg, which only matters while building
// their urls and so is never stored with an image
export interface CollectionCredit extends ImageCredit {
    has_4k?:true
}


// One section of a book as published in the collection's sections.json, with the image each
// collection chose for it (a collection that can't illustrate it is absent from `chosen`). The
// sections are a fixed breakdown, the same whatever translation prints them, and every book the
// file covers is listed whole, from its first section to its last
export interface CollectionSection {
    id:string
    book:string
    heading:string
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
    chosen:Record<string, {image_id:string}>
}


// A collection offered as an illustrated Bible's picture style: its own title, the books it
// illustrates at least one section of (canonical order), and one of its pictures to show
export interface IllustrationStyle {
    id:string
    title:string
    books:string[]
    sample:{thumb:string, fallback:string}
}


// A fetcher for one of the collection's JSON files, remembering it once it arrives (a failure is
// forgotten, so the next call retries)
function collection_json<T>(file:string):() => Promise<T> {
    let promise:Promise<T>|null = null
    return () => {
        promise ??= fetch(`${image_endpoint}${file}`)
            .then(response => {
                if (!response.ok){
                    throw new Error(`Image collection ${file} failed: ${response.status}`)
                }
                return response.json() as Promise<T>
            })
            .catch((error:unknown) => {
                promise = null
                throw error
            })
        return promise
    }
}


// The collection's published files, each fetched once
const fetch_stories_file = collection_json<{stories:Story[]}>('stories.json')
const fetch_manifest_file = collection_json<{orgs:Record<string, CollectionMeta>,
    image_tags?:Record<string, Record<string, string[]>>,
    image_2c?:Record<string, Record<string, string>>}>('manifest.json')
const fetch_sections_file = collection_json<{sections:CollectionSection[],
    books?:BookImages}>('sections.json')


// fetch.bible's section significance data, fetched once (see fetch_story_sections)
let sections_promise:Promise<SectionData>|null = null


// The image to show for a collection image: itself, else (when it has a tag the user hides) its
// version without God in it, else null to show nothing (see images_of_god.ts)
export type ShownImage = (collection:string, image_id:string) => string|null


// Which image to show for each collection image, per the tags the user has chosen to hide right
// now. A version without God in it (the collection's `image_2c`) stands in for an image whose
// only hidden tag is `god`
export async function fetch_shown_images():Promise<ShownImage> {
    const hidden_tags = hidden_image_tags()
    if (!hidden_tags.length){
        return (_collection, image_id) => image_id
    }
    const {image_tags, image_2c} = await fetch_manifest_file()
    return (collection, image_id) => {
        const tags = image_tags?.[collection]?.[image_id] ?? []
        if (!tags.some(tag => hidden_tags.includes(tag))){
            return image_id
        }
        const god_free = image_2c?.[collection]?.[image_id]
        return god_free && !tags.some(tag => tag !== 'god' && hidden_tags.includes(tag))
            ? god_free : null
    }
}


// Sections with their chosen images swapped for the ones to show, dropping those with none, so a
// section whose picture is hidden counts as one its collection doesn't picture
export function shown_choices(sections:CollectionSection[], shown:ShownImage)
        :CollectionSection[] {
    return sections.map(section => {
        let changed = false
        const chosen = Object.entries(section.chosen).flatMap(([collection, choice]) => {
            const image_id = shown(collection, choice.image_id)
            changed ||= image_id !== choice.image_id
            return image_id ? [[collection, {...choice, image_id}] as const] : []
        })
        return changed ? {...section, chosen: Object.fromEntries(chosen)} : section
    })
}


// Fetch the predefined story list
export async function fetch_stories():Promise<Story[]> {
    return (await fetch_stories_file()).stories
}


// Every book section the collection publishes, with each collection's chosen image as shown
// (see shown_choices)
export async function fetch_collection_sections():Promise<CollectionSection[]> {
    const [{sections}, shown] = await Promise.all([fetch_sections_file(), fetch_shown_images()])
    return shown_choices(sections, shown)
}


// The image representing each book of the Bible, per collection that illustrates it
export type BookImages = Record<string, Record<string, {image_id:string, auto:boolean}>>


// Every book's representative image as shown, bar those with none to show (empty from a
// collection published before it had them)
export async function fetch_book_images():Promise<BookImages> {
    const [{books}, shown] = await Promise.all([fetch_sections_file(), fetch_shown_images()])
    return Object.fromEntries(Object.entries(books ?? {}).map(([book, images]) => [book,
        Object.fromEntries(Object.entries(images).flatMap(([collection, image]) => {
            const image_id = shown(collection, image.image_id)
            return image_id ? [[collection, {...image, image_id}]] : []
        }))]))
}


// A licence as printed in a credit: the collection's own name for it, else its Creative Commons
// id spelt the usual way ("cc-by-sa" -> "CC BY-SA", "cc0" -> "CC0")
export function license_display_name(meta:Omit<CollectionMeta, 'title'>):string {
    return meta.license_name ?? meta.license.toUpperCase().replace(/^CC-/, 'CC ')
}


// Every image collection's credit, keyed by collection id, from the collection's manifest
export async function fetch_image_credits():Promise<Record<string, CollectionCredit>> {
    const {orgs} = await fetch_manifest_file()
    return Object.fromEntries(Object.entries(orgs).map(([collection, meta]) => {
        return [collection, {collection, attribution: meta.attribution,
            license: meta.license, license_name: license_display_name(meta),
            ...(meta.has_4k ? {has_4k: true} : {})}]
    }))
}


// Each section's representative image id in a collection (hand-picked to sum up the section and
// work on a book cover), keyed by section id, which is also the id of that section's story
export async function fetch_section_images(collection:string):Promise<Record<string, string>> {
    const images:Record<string, string> = {}
    for (const section of await fetch_collection_sections()){
        const image_id = section.chosen[collection]?.image_id
        if (image_id){
            images[section.id] = image_id
        }
    }
    return images
}


// The picture styles an illustrated Bible can be made in, each sampled by an image as shown
export async function fetch_illustration_styles():Promise<IllustrationStyle[]> {
    const [sections, {orgs}, shown] = await Promise.all([fetch_collection_sections(),
        fetch_manifest_file(), fetch_shown_images()])
    const shown_orgs = Object.fromEntries(Object.entries(orgs).map(([id, meta]) => {
        const {image, ...unsampled} = meta
        const image_id = image ? shown(id, image) : null
        return [id, image_id ? {...meta, image: image_id} : unsampled]
    }))
    return illustration_styles(sections, shown_orgs)
}


// Every collection that illustrates any section, in the manifest's order, with the books it
// illustrates and a sample picture: the image the collection names to represent it, else its
// picture for the first section it illustrates
export function illustration_styles(sections:CollectionSection[],
        orgs:Record<string, Pick<CollectionMeta, 'title'|'image'>>):IllustrationStyle[] {
    const ordered = [...sections].sort(section_canonical_cmp)
    const styles:IllustrationStyle[] = []
    for (const [id, meta] of Object.entries(orgs)){
        const illustrated = ordered.filter(section => section.chosen[id])
        const first = illustrated[0]?.chosen[id]
        if (!first){
            continue
        }
        const sample = meta.image ?? first.image_id
        styles.push({id, title: meta.title,
            books: [...new Set(illustrated.map(section => section.book))],
            sample: {thumb: collection_file_url(id, sample, 'thumb.avif'),
                fallback: collection_file_url(id, sample, 'decent.jpg')}})
    }
    return styles
}


// The credit to store with an image, or nothing when its collection has none
function stored_credit(credit:CollectionCredit|undefined):{credit?:ImageCredit} {
    if (!credit){
        return {}
    }
    const {has_4k: _, ...rest} = credit
    return {credit: rest}
}


// The longer side of every 4K copy (paper_images' `4k.jpg`), in pixels
const LONGEST_SIDE_4K = 3840


// Where a cover background's largest copy is, for the cover editor to go by when it's sent the
// smaller one, or null if the background has no smaller one. Only a 4K copy's size is known. The
// widget may fetch it, and a co-editor can store any URL, so only the collection's are given
export function cover_image_large(bg:CoverBgImage):{url:string, longest_side?:number}|null {
    if (bg.kind !== 'url' || !bg.preview_url || !collection_image_id(bg.url)){
        return null
    }
    return {url: bg.url,
        ...(bg.url.endsWith('/4k.jpg') ? {longest_side: LONGEST_SIDE_4K} : {})}
}


// A collection image as a cover background, credited. Final renders take the largest copy, since
// a picture can fill the whole front, previews a smaller one
export function collection_cover_image(collection:string, image_id:string,
        credits:Record<string, CollectionCredit>):CoverBgImage {
    const credit = credits[collection]
    return {kind: 'url',
        url: collection_file_url(collection, image_id, credit?.has_4k ? '4k.jpg' : 'full.jpg'),
        preview_url: collection_file_url(collection, image_id, 'decent.jpg'),
        ...stored_credit(credit)}
}


// A small picture to show a story by in a list, in a collection: its section's representative
// image (`section_images`, from fetch_section_images for the same collection, so already as
// shown), else its first verse image with one to show, or null if it has neither
export function story_thumb(story:Story, collection:string,
        section_images:Record<string, string>, shown:ShownImage):string|null {
    const image_id = section_images[story.id] ?? story.verses
        .flatMap(verse => verse.images[collection] ?? [])
        .map(id => shown(collection, id))
        .find(id => id !== null)
    return image_id ? collection_file_url(collection, image_id, 'thumb.avif') : null
}


// A story's cover background in a collection: its section's representative image
// (`section_images`, from fetch_section_images for the same collection), credited, or null when
// its section has none
export function story_cover_image(story_id:string, collection:string,
        section_images:Record<string, string>, credits:Record<string, CollectionCredit>)
        :CoverBgImage|null {
    const image_id = section_images[story_id]
    return image_id ? collection_cover_image(collection, image_id, credits) : null
}


// An illustrated Bible's cover background: the style's picture representing the first of `books`
// (canonical order) it illustrates, else that book's first illustrated section's picture, or null
// if it illustrates none of them
export function illustrated_cover_image(books:string[], style:string,
        sections:CollectionSection[], book_images:BookImages,
        credits:Record<string, CollectionCredit>):CoverBgImage|null {
    const first = sections
        .filter(section => books.includes(section.book) && section.chosen[style])
        .sort(section_canonical_cmp)[0]
    const image_id = first && (book_images[first.book]?.[style]?.image_id
        ?? first.chosen[style]?.image_id)
    return image_id ? collection_cover_image(style, image_id, credits) : null
}


// The verse range a passage reference covers, as comparable [chapter, verse] bounds. A missing
// start chapter is the whole book, a missing start verse the start of its chapter, a missing end
// chapter the start chapter, and a missing end verse the end of the end chapter
type VerseBound = [number, number]
function reference_bounds(ref:SectionReference):[VerseBound, VerseBound] {
    if (ref.start_chapter === null){
        return [[0, 0], [Infinity, Infinity]]
    }
    const end_chapter = ref.end_chapter ?? ref.start_chapter
    return [[ref.start_chapter, ref.start_verse ?? 0], [end_chapter, ref.end_verse ?? Infinity]]
}


// Whether verse bound a comes before b
function bound_lt(a:VerseBound, b:VerseBound):boolean {
    return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])
}


// The reference fields of a passage (or a passage-mode slide) a picture can be suggested for
export type SectionReference = Pick<ContentPassage,
    'book'|'start_chapter'|'start_verse'|'end_chapter'|'end_verse'>


// A suggested picture: the image to use, and its small copy to show the suggestion by
export interface SuggestedImage {
    image:ContentPassageImage
    thumb:string
}


// The image collections a design's pictures already come from (its content's images and its
// cover's), most used first, so a suggestion matches the pictures already there
export function design_collections(blueprint:Pick<Blueprint, 'content'|'cover'>):string[] {
    const counts = new Map<string, number>()
    const count = (collection:string|undefined) => {
        if (collection){
            counts.set(collection, (counts.get(collection) ?? 0) + 1)
        }
    }
    for (const item of blueprint.content){
        if (item.type === 'passage'){
            count(item.image?.credit?.collection)
        } else if (item.type === 'picture_story'){
            for (const slide of item.slides){
                count(slide.image?.credit?.collection)
            }
        }
    }
    const bg = blueprint.cover?.bg_image
    count(bg?.kind === 'url' ? bg.credit?.collection : undefined)
    return [...counts].sort((a, b) => b[1] - a[1]).map(([collection]) => collection)
}


// The picture to suggest for a passage: the one chosen for the section it starts in (or the next
// section it reaches that has one), from the first collection that pictures any of them, trying
// `preferred` collections before the rest (in `credits`' order, which is the manifest's), with a
// small copy to show it by. null when no collection pictures any part of it
export function suggest_section_image(ref:SectionReference, sections:CollectionSection[],
        preferred:string[], credits:Record<string, CollectionCredit>):SuggestedImage|null {
    const [start, end] = reference_bounds(ref)
    const overlapping = sections
        .filter(section => section.book === ref.book
            && !bound_lt([section.end_chapter, section.end_verse], start)
            && !bound_lt(end, [section.start_chapter, section.start_verse]))
        .sort(section_canonical_cmp)
    const collections = [...new Set([...preferred, ...Object.keys(credits)])]
    for (const collection of collections){
        const image_id = overlapping.find(section => section.chosen[collection])
            ?.chosen[collection]?.image_id
        if (image_id){
            return {image: collection_image_ref(collection, image_id, credits[collection]),
                thumb: collection_file_url(collection, image_id, 'thumb.avif')}
        }
    }
    return null
}


// Fetch what's needed and suggest a picture for a passage in the open design (see
// suggest_section_image), preferring the collections its pictures already come from
export async function fetch_suggested_image(ref:SectionReference,
        blueprint:Pick<Blueprint, 'content'|'cover'>):Promise<SuggestedImage|null> {
    const [sections, credits] = await Promise.all([fetch_collection_sections(),
        fetch_image_credits()])
    return suggest_section_image(ref, sections, design_collections(blueprint), credits)
}


// One image of the collection, by its collection id and image id
export interface CollectionImageId {
    collection:string
    image_id:string
}


// The collection image a URL names (`{endpoint}{collection}/{image id}/<any variant>`), or null
// for a URL from anywhere else
export function collection_image_id(url:string|null|undefined):CollectionImageId|null {
    if (!url?.startsWith(image_endpoint)){
        return null
    }
    const [collection, image_id] = url.slice(image_endpoint.length).split('/')
    return collection && image_id ? {collection, image_id} : null
}


// A collection image as a content item's image, credited (see collection_image_ref)
export async function fetch_collection_image(id:CollectionImageId):Promise<ContentPassageImage> {
    const credit = (await fetch_image_credits())[id.collection]
    return collection_image_ref(id.collection, id.image_id, credit)
}


// Fetch fetch.bible's section importance/popularity data (cached after first call). A dedicated
// lightweight client is used (rather than reaching into `bible_content`'s private one) since
// sections are unrelated to the Bible-book fetching/caching that class exists for
export function fetch_story_sections():Promise<SectionData> {
    sections_promise ??= new FetchClient({endpoints: [endpoint], remember_fetches: false})
        .fetch_sections()
    return sections_promise
}


// A story's importance/popularity, taken as the max across every fetch.bible section that
// overlaps its passage range (a story often spans several finer-grained sections), defaulting to
// 3/3 when nothing overlaps
export function get_story_significance(story:Story, sections:SectionData):StorySignificance {
    const ref = new PassageReference({
        book: story.book,
        start_chapter: story.start_chapter,
        start_verse: story.start_verse,
        end_chapter: story.end_chapter,
        end_verse: story.end_verse,
    })
    const overlapping = sections.get_for_ref(ref)
    if (!overlapping.length){
        return {importance: 3, popularity: 3}
    }
    return {
        importance: Math.max(...overlapping.map(section => section.importance)),
        popularity: Math.max(...overlapping.map(section => section.popularity)),
    }
}


// A passage of a book, from one verse to another
interface VerseRange {
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
}


// The stretch two passages share, from the later start to the earlier end, or null for none
function shared_range(a:VerseRange, b:VerseRange):VerseRange|null {
    // Positions comparable as numbers, since no chapter has a thousand verses
    const at = (chapter:number, verse:number) => chapter * 1000 + verse
    const start = at(a.start_chapter, a.start_verse) >= at(b.start_chapter, b.start_verse) ? a : b
    const end = at(b.end_chapter, b.end_verse) <= at(a.end_chapter, a.end_verse) ? b : a
    if (at(start.start_chapter, start.start_verse) > at(end.end_chapter, end.end_verse)){
        return null
    }
    return {start_chapter: start.start_chapter, start_verse: start.start_verse,
        end_chapter: end.end_chapter, end_verse: end.end_verse}
}


// How many verses two passages of a book share
function shared_verses(book:string, a:VerseRange, b:VerseRange):number {
    const shared = shared_range(a, b)
    return shared ? new PassageReference({book, ...shared}).total_verses() : 0
}


// The passage a story is headed by: the part of it its own section covers (its id names the
// section, as "mrk_4:13-20"), so a story that takes in shorter sections either side of its own
// keeps its own section's heading. The story's whole range if its id can't be read
export function story_heading_range(story:Pick<Story, 'id'>&VerseRange):VerseRange {
    const match = /_(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/.exec(story.id)
    if (!match){
        return story
    }
    const [start_chapter, start_verse] = [Number(match[1]), Number(match[2])]
    const section = {start_chapter, start_verse,
        end_chapter: match[3] ? Number(match[3]) : start_chapter,
        end_verse: match[4] ? Number(match[4]) : start_verse}
    return shared_range(story, section) ?? story
}


// How many verses a passage of a book has
function range_size(book:string, range:VerseRange):number {
    return shared_verses(book, range, range)
}


// A translation's own heading for a story, from whichever of its sections best covers the story.
// Translations divide passages differently, so a section qualifies when at least half the story's
// verses are in it and at least half its own verses are in the story: one starting a few verses
// before or after still counts, but not one reaching far beyond the story into another subject.
// The most shared verses win, then the section starting first. Failing that, a section holding the
// whole story lends its broader heading (a story's subject is part of it), which beats a heading
// in another language. Null when neither is found
export function match_story_heading(story:Pick<Story, 'book'>&VerseRange,
        sections:(VerseRange&{heading:string|null|undefined})[]):string|null {
    const story_size = range_size(story.book, story)
    let best:{heading:string, shared:number}|null = null
    let container:string|null = null
    for (const section of sections){
        const heading = section.heading?.trim()
        if (!heading){
            continue
        }
        const shared = shared_verses(story.book, story, section)
        if (shared === story_size){
            container ??= heading
        }
        if (shared * 2 < story_size || shared * 2 < range_size(story.book, section)){
            continue
        }
        if (!best || shared > best.shared){
            best = {heading, shared}
        }
    }
    return best?.heading ?? container
}


// A translation's extras (book names, headings), which fetch-client doesn't export a name for
type TranslationExtra = Awaited<ReturnType<typeof content.collection.fetch_translation_extras>>


// A book's sections in a translation, or none when it has no headings of its own: fetch.bible
// heads any untitled section starting a chapter with that chapter's heading, which for such a
// translation is only the chapter's opening words. Throws for a book the translation lacks
export function own_sections(extra:TranslationExtra, book:string)
        :ReturnType<TranslationExtra['get_sections']> {
    const sections = extra.get_sections(book)
    const titled = sections.some(section => section.start_verse !== 1
        || section.heading !== extra.get_chapter_heading(book, section.start_chapter))
    return titled ? sections : []
}


// Each translation's extras, fetched once (a failure is forgotten, so the next call retries)
const translation_extras = new Map<string, Promise<TranslationExtra>>()


// A story's heading: fetch.bible's shared heading for its section in the translation's language
// where it has one (see section_headings.ts), as an illustrated Bible's sections are headed, so
// every translation of that language heads it alike. Failing that, English keeps the BSB's, which
// stories.json carries, and any other translation its own words (see translation_heading) where it
// has them, else the story's reference in its book names ("Marko 4:35-41"), since a heading in
// another language would be out of place in its book. The BSB's only when even its book names
// can't be loaded (no reason to stop a book being made, so not reported)
export async function story_heading(story:Story, bible:string|undefined):Promise<string> {
    if (!bible){
        return story.heading
    }
    const shared = (await fetch_bible_section_headings(bible))?.heading_for(story.book,
        story_heading_range(story))
    if (shared){
        return shared
    }
    if (content.translations[bible]?.language === 'eng'){
        return story.heading
    }
    const own = await translation_heading(story, bible)
    if (own){
        return own
    }
    try {
        await ensure_bible_books_loaded(bible)
    } catch {
        return story.heading
    }
    return story_reference_label(story, bible)
}


// A story's heading in a translation's own words (see match_story_heading), or null for a
// translation without section headings, without the story's book, or whose extras fail to load
async function translation_heading(story:Story, bible:string):Promise<string|null> {
    let extras = translation_extras.get(bible)
    if (!extras){
        extras = content.collection.fetch_translation_extras(bible)
        translation_extras.set(bible, extras)
    }
    let extra:TranslationExtra
    try {
        extra = await extras
    } catch {
        if (translation_extras.get(bible) === extras){
            translation_extras.delete(bible)
        }
        return null
    }
    try {
        return match_story_heading({book: story.book, ...story_heading_range(story)},
            own_sections(extra, story.book))
    } catch {
        // get_sections throws for a book the translation doesn't have
        return null
    }
}


// A story headed for a translation (see story_heading)
export async function story_in(story:Story, bible:string|undefined):Promise<Story> {
    return {...story, heading: await story_heading(story, bible)}
}


// Each story's heading to show while picking one, by story id: fetch.bible's shared heading in
// the UI's language (the language of fetch.bible's preferred translation for `locale`, a UI tag)
// where it has one, else the BSB's English that stories.json carries. For the list only: a picked
// story is headed in its book's language when it's added (see story_in)
export async function story_list_headings(stories:readonly Story[], locale:string)
        :Promise<Record<string, string>> {
    const preferred = ui_bible(locale)
    const language = preferred.script ? `${preferred.language}-${preferred.script}`
        : preferred.language
    // English's shared headings are the ones stories.json already carries
    const headings = language === 'eng' ? null : await fetch_section_headings(language)
    return Object.fromEntries(stories.map(story =>
        [story.id, headings?.heading_for(story.book, story_heading_range(story)) ?? story.heading]))
}


// Sort stories into canonical (book, chapter, verse) order
export function story_canonical_cmp(a:Story, b:Story):number {
    return section_canonical_cmp(a, b)
}


// Sort anything that starts at a verse of a book into canonical (book, chapter, verse) order
function section_canonical_cmp(a:Pick<Story, 'book'|'start_chapter'|'start_verse'>,
        b:Pick<Story, 'book'|'start_chapter'|'start_verse'>):number {
    return books_ordered.indexOf(a.book) - books_ordered.indexOf(b.book)
        || a.start_chapter - b.start_chapter || a.start_verse - b.start_verse
}


// A story's reference to subtitle its heading with (see story_reference_label), or none when its
// heading is already that reference (see story_heading)
export function story_subtitle(story:Story, bible=default_bible()):string {
    const reference = story_reference_label(story, bible)
    return story.heading === reference ? '' : reference
}


// Human-readable reference label for a story, e.g. "Luke 2:8-20", its book named as `bible` names it
export function story_reference_label(story:Story, bible=default_bible()):string {
    const books = content.collection.get_books(bible, {object: true, whole: true})
    const book_name = books[story.book]?.name ?? story.book
    const verses = story.start_chapter === story.end_chapter
        ? `${story.start_chapter}:${story.start_verse}-${story.end_verse}`
        : `${story.start_chapter}:${story.start_verse}-${story.end_chapter}:${story.end_verse}`
    return `${book_name} ${verses}`
}


// Build the fetchable URL for one of the image service's files of an image. Anything Typst reads
// is JPEG, since it can't read avif (see typst/src/image_cache.ts): full.jpg (the original's size,
// upscaled if that's small) for anything printed, 4k.jpg (3840px, only in collections with `has_4k`)
// for a picture that may fill a cover or page, and decent.jpg (1920px max) for previews. thumb.avif
// (500px wide) is only for showing in the app
function collection_file_url(collection:string, image_id:string,
        file:'4k.jpg'|'full.jpg'|'decent.jpg'|'thumb.avif'):string {
    return `${image_endpoint}${collection}/${image_id}/${file}`
}


// A collection image as a content item's image: the full-size copy for the book itself, the 4K one
// (if any) for when it fills a page, and the smaller one for previews and thumbnails, credited for
// the copyright statement
function collection_image_ref(collection:string, image_id:string,
        credit:CollectionCredit|undefined):ContentPassageImage {
    return {source: 'url', url: collection_file_url(collection, image_id, 'full.jpg'),
        ...(credit?.has_4k
            ? {large_url: collection_file_url(collection, image_id, '4k.jpg')} : {}),
        preview_url: collection_file_url(collection, image_id, 'decent.jpg'), path: null,
        hash: null, original: null, ...stored_credit(credit)}
}


// An illustrated Bible's content for one book: a title page reading `title` (unless `title_page`
// is off), then one passage per pictured section of the book (in order, so the whole book is
// printed), each with the style's picture for it. A section without a picture extends the passage
// before it instead, unless it opens the book, when it starts an unpictured passage of its own that
// any unpictured sections after it extend. Passages are untitled, as the design's section headings
// head them (Blueprint.standard_headings). Empty for a book the collection doesn't cover.
// `credits` (from fetch_image_credits) credits the pictures in the copyright statement
export function illustrated_book_content(book:string, title:string, style:string,
        sections:CollectionSection[], credits:Record<string, CollectionCredit>,
        title_page = true):(ContentTitle|ContentPassage)[] {
    const book_sections = sections
        .filter(section => section.book === book)
        .sort(section_canonical_cmp)
    if (!book_sections.length){
        return []
    }
    const items:(ContentTitle|ContentPassage)[] = title_page
        ? [{type: 'title', id: generate_token(), title, title_subtitle: '', title_icon: null}] : []
    let previous:ContentPassage|null = null
    book_sections.forEach(section => {
        const image_id = section.chosen[style]?.image_id
        if (!image_id && previous){
            previous.end_chapter = section.end_chapter
            previous.end_verse = section.end_verse
            return
        }
        const passage:ContentPassage = {
            type: 'passage',
            id: generate_token(),
            book,
            start_chapter: section.start_chapter,
            start_verse: section.start_verse,
            end_chapter: section.end_chapter,
            end_verse: section.end_verse,
            title: '',
            title_subtitle: '',
            title_icon: null,
            image: image_id ? collection_image_ref(style, image_id, credits[style]) : null,
        }
        items.push(passage)
        previous = passage
    })
    return items
}


// A new passage slide of a story's book, with an empty (editable) text body
function story_slide(book:string, image:ContentPassageImage|null,
        start:{chapter:number, verse:number}, end:{chapter:number, verse:number},
        verse_split:PictureStorySlide['verse_split'] = 'after_first'):PictureStorySlide {
    return {
        id: generate_token(),
        image,
        mode: 'passage',
        book,
        start_chapter: start.chapter,
        start_verse: start.verse,
        end_chapter: end.chapter,
        end_verse: end.verse,
        verse_split,
        doc: {type: 'doc', content: [{type: 'paragraph'}]},
    }
}


// Where a verse's second image takes over its text, if `second` is a sentence variant of `first`
// (the same verse's id plus a letter): `$` after the letter means it shows only the verse's last
// sentence, without it the rest after the first sentence (paper_images' id grammar). Null for any
// other second image (a range or another verse's), which isn't given a slide of its own
export function sentence_variant_split(first:string, second:string)
        :PictureStorySlide['verse_split']|null {
    if (!second.startsWith(first) || !/^[a-z]\$?$/.test(second.slice(first.length))) {
        return null
    }
    return second.endsWith('$') ? 'before_last' : 'after_first'
}


// Convert a predefined story into editable picture-story slides illustrated from a collection.
// Starts a new slide at every verse with an image in it (using its first listed image), folding
// any run of un-illustrated verses into the *following* image's slide (or the *last* slide, for
// a trailing run) so every generated slide is illustrated — mirrors what a user would build by
// hand with the existing slide-by-slide editor, and stays fully editable afterward. A verse whose
// second image is a sentence variant gets a second slide on that same verse, which the book then
// splits between the two (see verse_split.ts in typst). A story starting mid-verse has its first
// slide drop that verse's first sentence. `credits` (from fetch_image_credits) supplies each
// image's credit for the book's copyright statement. Each image is replaced by the one `shown`
// gives; an image with none to show keeps its slide, as text only, so the story is paced as it
// would be with the picture, though a second image with none doesn't split its verse (half a
// verse alone on a page of text would read oddly)
export function story_to_slides(story:Story, collection:string,
        credits:Record<string, CollectionCredit>, shown:ShownImage):PictureStorySlide[] {
    const slides = story_to_slides_whole(story, collection, credits[collection], shown)
    if (story.starts_mid_verse){
        slides[0]!.drop_first_sentence = true
    }
    return slides
}


// story_to_slides' slides, each verse whole
function story_to_slides_whole(story:Story, collection:string, credit:CollectionCredit|undefined,
        shown:ShownImage):PictureStorySlide[] {
    const story_start = {chapter: story.start_chapter, verse: story.start_verse}
    const story_end = {chapter: story.end_chapter, verse: story.end_verse}
    const imaged = story.verses.filter(verse => verse.images[collection]?.length)
    if (!imaged.length){
        return [story_slide(story.book, null, story_start, story_end)]
    }

    const slides:PictureStorySlide[] = []
    let range_start = story_start
    for (const [index, verse] of imaged.entries()){
        const is_last = index === imaged.length - 1
        const here = {chapter: verse.chapter, verse: verse.verse}
        const [first, second] = verse.images[collection]!
        // The split follows the ids in the story, whichever image is shown for them
        const shown_first = shown(collection, first!)
        const shown_second = second ? shown(collection, second) : null
        const split = second && shown_second ? sentence_variant_split(first!, second) : null
        const first_image = shown_first ? collection_image_ref(collection, shown_first, credit)
            : null
        // The story's trailing verses join whichever slide is last, the split one if any
        slides.push(story_slide(story.book, first_image, range_start,
            is_last && !split ? story_end : here))
        if (split && shown_second){
            slides.push(story_slide(story.book, collection_image_ref(collection, shown_second,
                credit), here, is_last ? story_end : here, split))
        }
        range_start = {chapter: verse.chapter, verse: verse.verse + 1}
    }
    return slides
}
