
import {FetchClient, PassageReference, books_ordered} from '@gracious.tech/fetch-client'

import {content, endpoint} from '@/services/content'
import {default_bible} from '@/services/blueprints'
import {generate_token} from '@/services/utils'

import type {SectionData} from '@gracious.tech/fetch-client'
import type {CoverBgImage, ImageCredit, PictureStorySlide} from '@/services/types'


// Only collection currently published by the image service
const WILDBIBLE = 'wildbible'


// Where the predefined story list + images are served from
export const image_endpoint = import.meta.env.USE_PROD_SERVICES
    ? 'https://collection.images.freely.giving/' : 'http://localhost:3009/'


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


// The fields of a collection's metadata in manifest.json that crediting it needs
interface CollectionMeta {
    license:string
    license_name?:string
    attribution:string
}


// Module-level caches so repeated dialog opens don't refetch
let stories_promise:Promise<Story[]>|null = null
let sections_promise:Promise<SectionData>|null = null
let credits_promise:Promise<Record<string, ImageCredit>>|null = null
let section_images_promise:Promise<Record<string, string>>|null = null


// Fetch the predefined story list (cached after first call)
export function fetch_stories():Promise<Story[]> {
    stories_promise ??= fetch(`${image_endpoint}stories.json`)
        .then(response => response.json())
        .then((data:{stories:Story[]}) => data.stories)
    return stories_promise
}


// A licence as printed in a credit: the collection's own name for it, else its Creative Commons
// id spelt the usual way ("cc-by-sa" -> "CC BY-SA", "cc0" -> "CC0")
export function license_display_name(meta:CollectionMeta):string {
    return meta.license_name ?? meta.license.toUpperCase().replace(/^CC-/, 'CC ')
}


// Every image collection's credit, keyed by collection id, from the collection's manifest
// (cached after the first success; a failure is retried by the next call)
export function fetch_image_credits():Promise<Record<string, ImageCredit>> {
    credits_promise ??= fetch(`${image_endpoint}manifest.json`)
        .then(response => {
            if (!response.ok){
                throw new Error(`Image collection manifest failed: ${response.status}`)
            }
            return response.json()
        })
        .then((data:{orgs:Record<string, CollectionMeta>}) => {
            return Object.fromEntries(Object.entries(data.orgs).map(([collection, meta]) => {
                return [collection, {collection, attribution: meta.attribution,
                    license: meta.license, license_name: license_display_name(meta)}]
            }))
        })
        .catch((error:unknown) => {
            credits_promise = null
            throw error
        })
    return credits_promise
}


// Each section's representative wildbible image id (hand-picked to sum up the section and work
// on a book cover), keyed by section id, which is also the id of that section's story — from the
// collection's sections.json (cached after the first success; a failure is retried next call)
export function fetch_section_images():Promise<Record<string, string>> {
    section_images_promise ??= fetch(`${image_endpoint}sections.json`)
        .then(response => {
            if (!response.ok){
                throw new Error(`Image collection sections failed: ${response.status}`)
            }
            return response.json()
        })
        .then((data:{sections:{id:string, chosen:Record<string, {image_id:string}>}[]}) => {
            const images:Record<string, string> = {}
            for (const section of data.sections){
                const image_id = section.chosen[WILDBIBLE]?.image_id
                if (image_id){
                    images[section.id] = image_id
                }
            }
            return images
        })
        .catch((error:unknown) => {
            section_images_promise = null
            throw error
        })
    return section_images_promise
}


// A story's cover background: its section's representative image, credited, or null when its
// section has none. Final renders take the full-size copy, previews the smaller one
export function story_cover_image(story_id:string, section_images:Record<string, string>,
        credits:Record<string, ImageCredit>):CoverBgImage|null {
    const image_id = section_images[story_id]
    if (!image_id){
        return null
    }
    const credit = credits[WILDBIBLE]
    return {kind: 'url', url: story_image_url(WILDBIBLE, image_id, 'full'),
        preview_url: story_image_url(WILDBIBLE, image_id), ...(credit ? {credit} : {})}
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
    return {url: story_image_url(collection, image_id, 'full'),
        preview_url: story_image_url(collection, image_id), ...(credit ? {credit} : {})}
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
    return books_ordered.indexOf(a.book) - books_ordered.indexOf(b.book)
        || a.start_chapter - b.start_chapter || a.start_verse - b.start_verse
}


// Human-readable reference label for a story, e.g. "Luke 2:8-20"
export function story_reference_label(story:Story):string {
    const books = content.collection.get_books(
        default_bible(), {object: true, whole: true})
    const book_name = books[story.book]?.name ?? story.book
    const verses = story.start_chapter === story.end_chapter
        ? `${story.start_chapter}:${story.start_verse}-${story.end_verse}`
        : `${story.start_chapter}:${story.start_verse}-${story.end_chapter}:${story.end_verse}`
    return `${book_name} ${verses}`
}


// Build the fetchable URL for one of the image service's images, as JPEG since Typst can't read
// avif (see typst/src/image_cache.ts): 'full' (the best copy there is) for anything printed,
// since the book's size is unknown here, and 'decent' (1920px max) for previews
function story_image_url(collection:string, image_id:string,
        variant:'decent'|'full' = 'decent'):string {
    return `${image_endpoint}${collection}/${image_id}/${variant}.jpg`
}


// Convert a predefined story into editable picture-story slides. Starts a new slide at every
// verse with a wildbible image (using its first listed image), folding any run of un-illustrated
// verses into the *following* image's slide (or the *last* slide, for a trailing run) so every
// generated slide is illustrated — mirrors what a user would build by hand with the existing
// slide-by-slide editor, and stays fully editable afterward. `credits` (from
// fetch_image_credits) supplies each image's credit for the book's copyright statement
export function story_to_slides(story:Story, credits:Record<string, ImageCredit>)
        :PictureStorySlide[] {
    const credit = credits[WILDBIBLE]
    const imaged = story.verses.filter(verse => verse.images[WILDBIBLE]?.length)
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
        // The full-size copy for the book itself, the smaller one for previews and thumbnails
        const image_id = verse.images[WILDBIBLE]![0]!
        slides.push({
            id: generate_token(),
            image: {source: 'url', url: story_image_url(WILDBIBLE, image_id, 'full'),
                preview_url: story_image_url(WILDBIBLE, image_id), path: null, hash: null,
                original: null, ...(credit ? {credit} : {})},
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
