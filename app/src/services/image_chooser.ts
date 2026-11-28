// The image collection's chooser: an iframe app (paper_images' chooser/) the user browses the
// collection in, which tells this app which image they picked. Only the picked image's ids are
// taken from it: every URL and credit is built here from this app's own image endpoint and the
// collection's manifest, so the chooser can never point a design at an image from elsewhere

import {PassageReference} from '@gracious.tech/bible-references'

import type {CollectionImageId, SectionReference} from '@/services/stories'
import type {ContentItem} from '@/services/types'


// Where the chooser is served: its own dev server, unless using production services
export const IMAGE_CHOOSER_URL = import.meta.env.USE_PROD_SERVICES
    ? 'https://images.freely.giving/chooser/'
    : 'http://localhost:5174/'
export const IMAGE_CHOOSER_ORIGIN = new URL(IMAGE_CHOOSER_URL).origin

// A collection id, and an image id ("{book}_{passage}" or "{theme}_{x}", see paper_images'
// README), as the chooser may name them: no slashes or leading dots, so neither can step out of
// its place in a URL path
const COLLECTION_ID = /^[a-z0-9_-]{1,64}$/
const IMAGE_ID = /^[a-z0-9]+_[A-Za-z0-9:.$-]{1,100}$/


// The config message the chooser accepts (only the fields this app sends)
export interface ChooserConfig {
    type:'freely-chooser-config'
    // Prefills the search with a passage, so its pictures come first
    passage?:string
    // The image already in use, highlighted and shown first with its section's other images
    current?:{collection_id:string, image_id:string}|null
}


// The chooser's address, in the UI's language (a browser tag) and the app's light theme, never
// showing images with any of `hide_tags` (see images_of_god.ts)
export function image_chooser_src(locale:string, hide_tags:string[]):string {
    const url = new URL(IMAGE_CHOOSER_URL)
    url.searchParams.set('locale', locale)
    url.searchParams.set('theme', 'light')
    if (hide_tags.length){
        url.searchParams.set('hide_tags', hide_tags.join(','))
    }
    return url.toString()
}


// The config telling the chooser what the user is picking for: a passage to search for, and the
// image in use now, if either
export function image_chooser_config(reference:SectionReference|null|undefined,
        current:CollectionImageId|null):ChooserConfig {
    return {
        type: 'freely-chooser-config',
        ...(reference?.book ? {passage: new PassageReference(reference).toString()} : {}),
        current: current ? {collection_id: current.collection, image_id: current.image_id} : null,
    }
}


// Whether a message is the chooser saying it's ready for its config
export function is_chooser_ready(data:unknown):boolean {
    return (data as {type?:unknown}|null)?.type === 'freely-chooser-ready'
}


// The image a chooser message says the user picked, or null for any other message (or one with
// ids that couldn't be the collection's)
export function read_chooser_choice(data:unknown):CollectionImageId|null {
    const message = data as {type?:unknown, collection_id?:unknown, image_id?:unknown}|null
    if (message?.type !== 'freely-image-chosen'){
        return null
    }
    return collection_image_ids(message.collection_id, message.image_id)
}


// Ids from the chooser (directly, or relayed by the cover editor) as a collection image, or null
// for ones that couldn't be the collection's
export function collection_image_ids(collection:unknown, image_id:unknown)
        :CollectionImageId|null {
    if (typeof collection !== 'string' || typeof image_id !== 'string'
            || !COLLECTION_ID.test(collection) || !IMAGE_ID.test(image_id)){
        return null
    }
    return {collection, image_id}
}


// The passage a design is about, for the chooser to start a cover picture's search from: its
// first passage, or its first picture story's span from first to last passage. null for a design
// with neither
export function design_reference(content:ContentItem[]):SectionReference|null {
    for (const item of content){
        if (item.type === 'passage' && item.book){
            return section_reference(item)
        }
        if (item.type === 'picture_story'){
            const passages = item.slides.filter(slide => slide.mode === 'passage' && slide.book)
            const first = passages[0]
            const last = passages.at(-1)
            if (first && last){
                return first.book === last.book ? section_reference(PassageReference.from_refs(
                    new PassageReference(first), new PassageReference(last)))
                    : section_reference(first)
            }
        }
    }
    return null
}


// Just the reference fields of a passage
function section_reference(passage:SectionReference):SectionReference {
    return {book: passage.book, start_chapter: passage.start_chapter ?? null,
        start_verse: passage.start_verse ?? null, end_chapter: passage.end_chapter ?? null,
        end_verse: passage.end_verse ?? null}
}
