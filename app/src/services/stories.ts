
import {FetchClient, PassageReference, books_ordered} from '@gracious.tech/fetch-client'

import {content, endpoint} from '@/services/content'
import {default_bible} from '@/services/blueprints'
import {generate_token} from '@/services/utils'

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


// A predefined picture story, as published in stories.json
export interface Story {
    id:string
    book:string
    heading:string
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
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
}


// One section of a book as published in the collection's sections.json, with the image each
// collection chose for it (a collection that can't illustrate it is absent from `chosen`). The
// sections are a fixed breakdown, the same whatever translation prints them, and every book the
// file covers is listed whole, from its first section to its last
export interface CollectionSection {
    id:string
    book:string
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
const fetch_manifest_file = collection_json<{orgs:Record<string, CollectionMeta>}>('manifest.json')
const fetch_sections_file = collection_json<{sections:CollectionSection[],
    books?:BookImages}>('sections.json')


// fetch.bible's section significance data, fetched once (see fetch_story_sections)
let sections_promise:Promise<SectionData>|null = null


// Fetch the predefined story list
export async function fetch_stories():Promise<Story[]> {
    return (await fetch_stories_file()).stories
}


// Every book section the collection publishes, with each collection's chosen image
export async function fetch_collection_sections():Promise<CollectionSection[]> {
    return (await fetch_sections_file()).sections
}


// The image representing each book of the Bible, per collection that illustrates it
export type BookImages = Record<string, Record<string, {image_id:string, auto:boolean}>>


// Every book's representative image (empty from a collection published before it had them)
export async function fetch_book_images():Promise<BookImages> {
    return (await fetch_sections_file()).books ?? {}
}


// A licence as printed in a credit: the collection's own name for it, else its Creative Commons
// id spelt the usual way ("cc-by-sa" -> "CC BY-SA", "cc0" -> "CC0")
export function license_display_name(meta:Omit<CollectionMeta, 'title'>):string {
    return meta.license_name ?? meta.license.toUpperCase().replace(/^CC-/, 'CC ')
}


// Every image collection's credit, keyed by collection id, from the collection's manifest
export async function fetch_image_credits():Promise<Record<string, ImageCredit>> {
    const {orgs} = await fetch_manifest_file()
    return Object.fromEntries(Object.entries(orgs).map(([collection, meta]) => {
        return [collection, {collection, attribution: meta.attribution,
            license: meta.license, license_name: license_display_name(meta)}]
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


// The picture styles an illustrated Bible can be made in
export async function fetch_illustration_styles():Promise<IllustrationStyle[]> {
    const [sections, {orgs}] = await Promise.all([fetch_collection_sections(),
        fetch_manifest_file()])
    return illustration_styles(sections, orgs)
}


// Every collection that illustrates any section, in the manifest's order, with the books it
// illustrates and its picture for the first of them as a sample
export function illustration_styles(sections:CollectionSection[],
        orgs:Record<string, Pick<CollectionMeta, 'title'>>):IllustrationStyle[] {
    const ordered = [...sections].sort(section_canonical_cmp)
    const styles:IllustrationStyle[] = []
    for (const [id, meta] of Object.entries(orgs)){
        const illustrated = ordered.filter(section => section.chosen[id])
        const first = illustrated[0]?.chosen[id]
        if (!first){
            continue
        }
        styles.push({id, title: meta.title,
            books: [...new Set(illustrated.map(section => section.book))],
            sample: {thumb: collection_file_url(id, first.image_id, 'thumb.avif'),
                fallback: collection_file_url(id, first.image_id, 'decent.jpg')}})
    }
    return styles
}


// A collection image as a cover background, credited. Final renders take the full-size copy,
// previews the smaller one
export function collection_cover_image(collection:string, image_id:string,
        credits:Record<string, ImageCredit>):CoverBgImage {
    const credit = credits[collection]
    return {kind: 'url', url: collection_file_url(collection, image_id, 'full.jpg'),
        preview_url: collection_file_url(collection, image_id, 'decent.jpg'),
        ...(credit ? {credit} : {})}
}


// A small picture to show a story by in a list, in a collection: its section's representative
// image (`section_images`, from fetch_section_images for the same collection), else its first
// illustrated verse's, or null if it has neither
export function story_thumb(story:Story, collection:string,
        section_images:Record<string, string>):string|null {
    const image_id = section_images[story.id]
        ?? story.verses.find(verse => verse.images[collection]?.length)?.images[collection]?.[0]
    return image_id ? collection_file_url(collection, image_id, 'thumb.avif') : null
}


// A story's cover background in a collection: its section's representative image
// (`section_images`, from fetch_section_images for the same collection), credited, or null when
// its section has none
export function story_cover_image(story_id:string, collection:string,
        section_images:Record<string, string>, credits:Record<string, ImageCredit>)
        :CoverBgImage|null {
    const image_id = section_images[story_id]
    return image_id ? collection_cover_image(collection, image_id, credits) : null
}


// An illustrated Bible's cover background: the style's picture representing the first of `books`
// (canonical order) it illustrates, else that book's first illustrated section's picture, or null
// if it illustrates none of them
export function illustrated_cover_image(books:string[], style:string,
        sections:CollectionSection[], book_images:BookImages,
        credits:Record<string, ImageCredit>):CoverBgImage|null {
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
        preferred:string[], credits:Record<string, ImageCredit>):SuggestedImage|null {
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


// An image URL as the collection image it names (`{endpoint}{collection}/{image id}/<any
// variant>`): its full-size copy for builds, its smaller one for previews, and its collection's
// credit. null for a URL from anywhere else, which is used as given with no known credit
export async function collection_image(url:string)
        :Promise<{url:string, preview_url:string, credit?:ImageCredit}|null> {
    if (!url.startsWith(image_endpoint)){
        return null
    }
    const [collection, image_id] = url.slice(image_endpoint.length).split('/')
    if (!collection || !image_id){
        return null
    }
    const credit = (await fetch_image_credits())[collection]
    return {url: collection_file_url(collection, image_id, 'full.jpg'),
        preview_url: collection_file_url(collection, image_id, 'decent.jpg'),
        ...(credit ? {credit} : {})}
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
// is JPEG, since it can't read avif (see typst/src/image_cache.ts): full.jpg (the best copy there
// is) for anything printed, since the book's size is unknown here, and decent.jpg (1920px max) for
// previews. thumb.avif (500px wide) is only for showing in the app
function collection_file_url(collection:string, image_id:string,
        file:'full.jpg'|'decent.jpg'|'thumb.avif'):string {
    return `${image_endpoint}${collection}/${image_id}/${file}`
}


// A collection image as a content item's image: the full-size copy for the book itself, the
// smaller one for previews and thumbnails, credited for the copyright statement
function collection_image_ref(collection:string, image_id:string, credit:ImageCredit|undefined)
        :ContentPassageImage {
    return {source: 'url', url: collection_file_url(collection, image_id, 'full.jpg'),
        preview_url: collection_file_url(collection, image_id, 'decent.jpg'), path: null,
        hash: null, original: null, ...(credit ? {credit} : {})}
}


// An illustrated Bible's content for one book: a title page reading `title`, then one passage
// per section of the book (in order, so the whole book is printed), each with the style's
// picture for it where there is one. A `lone` book (the design's only one) of several chapters
// instead needs no page for the book itself (the cover names it), so each section that starts a
// chapter is preceded by a title page of its own reading `chapter_title(chapter)` (e.g.
// "Chapter 2"), so it can be deleted on its own. Among several books the
// chapters get no pages, being marked by badges instead (see build_new_blueprint). The passages
// have no titles, since the translation's text carries its own section headings. Empty for a book the
// collection doesn't cover. `credits` (from fetch_image_credits) credits the pictures in the
// copyright statement
export function illustrated_book_content(book:string, title:string,
        chapter_title:(chapter:number) => string, style:string,
        sections:CollectionSection[], credits:Record<string, ImageCredit>,
        lone = false):(ContentTitle|ContentPassage)[] {
    const book_sections = sections
        .filter(section => section.book === book)
        .sort(section_canonical_cmp)
    if (!book_sections.length){
        return []
    }
    const title_page = (text:string):ContentTitle =>
        ({type: 'title', id: generate_token(), title: text, title_subtitle: '', title_icon: null})
    const chapter_pages = lone && book_sections.some(
        (section, index) => index > 0 && section.start_verse === 1)
    const passages = book_sections.flatMap((section, index) => {
        const image_id = section.chosen[style]?.image_id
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
        const opens_chapter = chapter_pages && (index === 0 || section.start_verse === 1)
        return opens_chapter ? [title_page(chapter_title(section.start_chapter)), passage]
            : [passage]
    })
    return chapter_pages ? passages : [title_page(title), ...passages]
}


// Convert a predefined story into editable picture-story slides illustrated from a collection.
// Starts a new slide at every verse with an image in it (using its first listed image), folding
// any run of un-illustrated verses into the *following* image's slide (or the *last* slide, for
// a trailing run) so every generated slide is illustrated — mirrors what a user would build by
// hand with the existing slide-by-slide editor, and stays fully editable afterward. `credits`
// (from fetch_image_credits) supplies each image's credit for the book's copyright statement
export function story_to_slides(story:Story, collection:string,
        credits:Record<string, ImageCredit>):PictureStorySlide[] {
    const credit = credits[collection]
    const imaged = story.verses.filter(verse => verse.images[collection]?.length)
    if (!imaged.length){
        return [{
            id: generate_token(),
            image: null,
            mode: 'passage',
            book: story.book,
            start_chapter: story.start_chapter,
            start_verse: story.start_verse,
            end_chapter: story.end_chapter,
            end_verse: story.end_verse,
            doc: {type: 'doc', content: [{type: 'paragraph'}]},
        }]
    }

    const slides:PictureStorySlide[] = []
    let range_start = {chapter: story.start_chapter, verse: story.start_verse}
    for (const [index, verse] of imaged.entries()){
        const is_last = index === imaged.length - 1
        slides.push({
            id: generate_token(),
            image: collection_image_ref(collection, verse.images[collection]![0]!, credit),
            mode: 'passage',
            book: story.book,
            start_chapter: range_start.chapter,
            start_verse: range_start.verse,
            end_chapter: is_last ? story.end_chapter : verse.chapter,
            end_verse: is_last ? story.end_verse : verse.verse,
            doc: {type: 'doc', content: [{type: 'paragraph'}]},
        })
        range_start = {chapter: verse.chapter, verse: verse.verse + 1}
    }
    return slides
}
