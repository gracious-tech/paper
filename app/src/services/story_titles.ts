
// Picture stories' cover titles laid out in lines: each story's heading broken into big lines
// (its distinctive words) and small ones (lead-ins and joins), decided story by story, in one
// file per language under story_titles/ (keyed by story id). Only the breaks and which lines are
// small are stored: bookcover sizes the lines to fit, keeping their proportions
// (title_shrink_together), so a layout holds at any book size or font

import {content} from '@/services/content'


// One line of a laid-out title
export interface StoryTitleLine {
    text:string
    small?:boolean
}

// A language's layouts, by story id
type StoryTitles = Record<string, StoryTitleLine[]>


// Each language's layouts (by ISO 639-3 code), loaded only when a book in it needs them
const LOADERS = import.meta.glob<StoryTitles>('./story_titles/*.json', {import: 'default'})

// The language whose layouts stand in for one with none, since a story's heading is English
// until it's translated (a layout only applies to the heading it reads as, see story_title_lines)
const FALLBACK_LANG = 'eng'


// A language's layouts, or none when it has no file
async function load_story_titles(lang:string):Promise<StoryTitles>{
    const loader = LOADERS[`./story_titles/${lang}.json`]
    return loader ? await loader() : {}
}


// The text a layout reads as, its lines joined by spaces
export function join_title_lines(lines:readonly StoryTitleLine[]):string{
    return lines.map(line => line.text).join(' ')
}


// A story's cover title as laid out for its book's first translation's language (else English),
// or null when there's no layout that reads as the story's heading, such as a heading reworded
// since its layout was made (the title is then the heading on one line)
export async function story_title_lines(story:{id:string, heading:string}, bible:string|undefined)
        :Promise<StoryTitleLine[]|null>{
    const lang = bible ? content.translations[bible]?.language : undefined
    for (const code of new Set([lang ?? FALLBACK_LANG, FALLBACK_LANG])){
        const lines = (await load_story_titles(code))[story.id]
        if (lines && join_title_lines(lines) === story.heading){
            return lines
        }
    }
    return null
}
