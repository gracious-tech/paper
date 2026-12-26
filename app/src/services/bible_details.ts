
// The details shown under a translation in the Bible picker, from fetch.bible's manifest tags and
// its descriptions. Kept out of the picker so it can be tested without a DOM

import type {DistDescription, GetResourcesItem} from '@gracious.tech/fetch-client'
import type {Translate} from '@/services/i18n'


// The Bible's original languages, whose texts aren't translations (Ancient Greek and Hebrew)
const SOURCE_LANGUAGES = ['grc', 'hbo']


// A translation's details: facts for one line, and a one-line description (either may be empty)
export interface BibleDetails {
    facts:string[]
    description:string
}


// List what's known about a translation, for "year · literalness · provenance · NT text", and
// pick its description in its own language, else English. "Original" means translated from the
// original languages rather than updating an older translation, so it's never said of a text in
// those languages, though one can still derive from another. It's also only said when fetch.bible
// described the translation, since otherwise it would be a guess
export function bible_details(trans:Pick<GetResourcesItem, 'language'|'year'|'tags'>,
        description:DistDescription|undefined, t:Translate):BibleDetails {
    const facts:string[] = []

    // Year of the translation
    if (trans.year){
        facts.push(String(trans.year))
    }

    // Literalness (a translation has at most one tag, literal1 being the most literal)
    const literal = trans.tags.find(tag => /^literal[1-5]$/.test(tag))
    if (literal){
        const key = `svc.bible_details.${literal}`
        facts.push(t(key))
    }

    // What it derives from, else original
    if (description?.provenance){
        facts.push(t('svc.bible_details.derived_from', {source: description.provenance}))
    } else if (description && !SOURCE_LANGUAGES.includes(trans.language)){
        facts.push(t('svc.bible_details.original'))
    }

    // Which New Testament source text it mostly follows (neither tag when mixed or unclear)
    if (trans.tags.includes('alex')){
        facts.push(t('svc.bible_details.alex'))
    } else if (trans.tags.includes('byz')){
        facts.push(t('svc.bible_details.byz'))
    }

    return {
        facts,
        description: bible_description(description),
    }
}


// A translation's description in its own language, else English (empty if not described)
export function bible_description(description:DistDescription|undefined):string {
    return description?.local ?? description?.english ?? ''
}

