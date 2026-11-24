
import {books_ordered, PassageReference} from '@gracious.tech/fetch-client'

import {content} from '@/services/content'
import {story_canonical_cmp} from '@/services/stories'

import type {Story} from '@/services/stories'


// The ten stories offered first wherever predefined stories are listed, chosen as the best start
// for children (the gospel's core events and the best-loved miracles and parables) and listed in
// the order they happened, which for the parables is when Jesus told them
const FEATURED_STORY_IDS = [
    'luk_2:8-20',  // The Shepherds and the Angels
    'mat_2:1-12',  // The Pilgrimage of the Magi
    'mrk_2:1-12',  // Jesus Heals a Paralytic
    'mrk_4:35-41',  // Jesus Calms the Storm
    'mrk_6:30-44',  // The Feeding of the Five Thousand
    'luk_10:25-37',  // The Parable of the Good Samaritan
    'luk_15:11-32',  // The Parable of the Prodigal Son
    'mrk_10:13-16',  // Jesus Blesses the Children
    'mrk_15:33-41',  // The Death of Jesus
    'mrk_16:1-8',  // The Resurrection
]


// The featured stories in the order they happened, skipping any the collection no longer has
export function featured_stories(stories:readonly Story[]):Story[] {
    const by_id = new Map(stories.map(story => [story.id, story]))
    return FEATURED_STORY_IDS
        .map(id => by_id.get(id))
        .filter((story):story is Story => story !== undefined)
}


// The search text normalised for matching, empty when not searching
export function story_query(search:string|null):string {
    return (search ?? '').trim().toLowerCase()
}


// Stories matching a query (from story_query, all of them when empty) by heading as listed, or
// whose passage overlaps a reference typed instead ("Mark", "Luke 15", "Mark 4:38") in the book
// names of any of `names_bibles`, tried in order. Words that aren't references don't parse, so
// only match headings
export function search_stories(stories:Story[], query:string, heading:(story:Story) => string,
        names_bibles:string[]):Story[] {
    if (!query){
        return stories
    }
    let ref:PassageReference|null = null
    for (const bible of names_bibles){
        ref ??= content.collection.string_to_reference(query, bible)
    }
    return stories.filter(story => heading(story).toLowerCase().includes(query)
        || (ref && ref.book === story.book && ref.overlaps(new PassageReference({
            book: story.book,
            start_chapter: story.start_chapter,
            start_verse: story.start_verse,
            end_chapter: story.end_chapter,
            end_verse: story.end_verse,
        }))))
}


// Stories grouped per book in canonical Bible order, each group sorted chronologically
export function stories_by_book(stories:readonly Story[]):{book:string, stories:Story[]}[] {
    const groups:Record<string, Story[]> = {}
    for (const story of stories){
        (groups[story.book] ??= []).push(story)
    }
    return books_ordered.flatMap(book => {
        const group = groups[book]
        return group ? [{book, stories: group.sort(story_canonical_cmp)}] : []
    })
}
