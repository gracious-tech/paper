// Picture-story verse splitting. When consecutive slides share a verse (one ends on it and the
// next starts on it), that verse's text is divided between them at a sentence boundary, so two
// pictures of one verse each get their own part of it. Users never see a setting: the shared
// reference is the whole signal, and PictureStorySlide.verse_split only picks which boundary.
// A slide can also drop its first verse's first sentence (drop_first_sentence), which predefined
// stories use to start mid-verse

import {QUOTE_PAIRS} from './helpers.js'

import type {PictureStorySlide} from './types.js'


export type VerseSplit = PictureStorySlide['verse_split']

// One verse's plain text
export interface VerseText {
    chapter:number
    verse:number
    text:string
}

// Quotation marks: the ones story emphasis knows plus the corner brackets Chinese and Japanese
// translations quote with (「」, and 『』 nested)
const PAIRS:Record<string, string> = {...QUOTE_PAIRS, '「': '」', '『': '』'}

// Closers that can only close a quote, never stand for anything else. ’ is left out: it doubles
// as the apostrophe, so an unmatched one says nothing about where a quote began
const UNAMBIGUOUS_CLOSERS = '”»」』'

// How a slide's first and last verses are cut: split with a neighbour sharing the verse (null
// where none does), and whether the slide drops its first verse's first sentence
export interface SlideSplits {
    start:VerseSplit|null
    end:VerseSplit|null
    drop_first:boolean
}


// Where text's second and later sentences begin, per the language's own sentence rules
// (Intl.Segmenter, i.e. Unicode's), each flagged by whether it falls inside a quotation. A verse
// can begin inside a quote opened by an earlier verse, which shows as a closer with nothing open;
// every boundary before such a closer is inside that quote
function sentence_boundaries(text:string, lang:string):{index:number, in_quote:boolean}[] {
    let segmenter:Intl.Segmenter
    try {
        segmenter = new Intl.Segmenter(lang, {granularity: 'sentence'})
    } catch {
        // A language tag Intl doesn't accept still gets Unicode's default rules
        segmenter = new Intl.Segmenter(undefined, {granularity: 'sentence'})
    }
    const starts = new Set([...segmenter.segment(text)].map(segment => segment.index))

    const boundaries:{index:number, in_quote:boolean}[] = []
    const stack:string[] = []
    let last_unmatched_closer = -1
    for (let i = 0; i <= text.length; i++) {
        // A boundary only counts if text on both sides of it has something besides whitespace
        if (i > 0 && starts.has(i) && text.slice(0, i).trim() && text.slice(i).trim()) {
            boundaries.push({index: i, in_quote: stack.length > 0})
        }
        const ch = text[i]
        if (ch === undefined) {
            break
        }
        if (ch === stack[stack.length - 1]) {
            stack.pop()
        } else if (ch in PAIRS) {
            stack.push(PAIRS[ch]!)
        } else if (ch === '"') {
            // Straight quotes open and close alike
            stack.push('"')
        } else if (!stack.length && UNAMBIGUOUS_CLOSERS.includes(ch)) {
            last_unmatched_closer = i
        }
    }
    return boundaries.map(boundary => boundary.index < last_unmatched_closer
        ? {...boundary, in_quote: true} : boundary)
}


// Divide one verse's text in two at a sentence boundary: after its first sentence or before its
// last. Boundaries outside quotations are preferred, so a short quoted exclamation ("Silence!" He
// commanded) isn't cut in half; only a verse that's all quote (a parable mid-telling) splits inside
// one. Null when the verse is a single sentence
export function split_verse(text:string, lang:string, at:VerseSplit):[string, string]|null {
    const boundaries = sentence_boundaries(text, lang)
    const outside = boundaries.filter(boundary => !boundary.in_quote)
    const pool = outside.length ? outside : boundaries
    const chosen = at === 'after_first' ? pool[0] : pool[pool.length - 1]
    return chosen ? [text.slice(0, chosen.index), text.slice(chosen.index)] : null
}


// A verse's text without its first sentence, where a quotation opening mid-sentence also starts a
// new one, so the words introducing a speech go ("Jesus said, “A man…" keeps “A man…). Only
// curly, angle and corner openers count (a straight quote may be closing one), and only after a
// space, colon or comma, since „“ quoting uses “ as a closer. The whole text when nothing follows
// the first sentence, so a verse never comes out empty
export function drop_first_sentence(text:string, lang:string):string {
    let quote = -1
    for (let i = 1; i < text.length; i++) {
        if (text[i]! in PAIRS && /[\s:：,，、]/.test(text[i - 1]!) && text.slice(0, i).trim()) {
            quote = i
            break
        }
    }
    const sentence = sentence_boundaries(text, lang)[0]?.index ?? -1
    const cuts = [quote, sentence].filter(index => index !== -1)
    return cuts.length ? text.slice(Math.min(...cuts)) : text
}


// A slide's start or end as [chapter, verse], or null when it isn't a passage slide reaching
// verse level (a whole-chapter reference never shares a verse)
function verse_edge(slide:PictureStorySlide, edge:'start'|'end'):[number, number]|null {
    if (slide.mode !== 'passage' || !slide.book || slide.start_chapter === null
            || slide.start_verse === null) {
        return null
    }
    if (edge === 'start') {
        return [slide.start_chapter, slide.start_verse]
    }
    return [slide.end_chapter ?? slide.start_chapter, slide.end_verse ?? slide.start_verse]
}


// Whether two consecutive slides share a verse: the first ends on the very verse the second
// starts on
function shares_verse(earlier:PictureStorySlide|undefined, later:PictureStorySlide|undefined):boolean {
    if (!earlier || !later || earlier.book !== later.book) {
        return false
    }
    const end = verse_edge(earlier, 'end')
    const start = verse_edge(later, 'start')
    return !!end && !!start && end[0] === start[0] && end[1] === start[1]
}


// How slide i's first and last verses are cut: split with its neighbours (null where that verse
// isn't shared; both sides of a shared verse use the later slide's verse_split, so they always
// agree), and whether its first sentence goes, which only a first verse it doesn't share can do
export function slide_splits(slides:PictureStorySlide[], i:number):SlideSplits {
    const slide = slides[i]!
    const next = slides[i + 1]
    const start = shares_verse(slides[i - 1], slide) ? slide.verse_split : null
    return {
        start,
        end: shares_verse(slide, next) ? next!.verse_split : null,
        drop_first: !start && !!slide.drop_first_sentence && verse_edge(slide, 'start') !== null,
    }
}


// A slide's passage text from its verses, with a shared first verse cut to its second part and a
// shared last verse to its first. A shared verse that can't be split stays whole on the earlier
// slide (the later one shows only its picture), so no text is ever lost or repeated. A one-verse
// slide sharing that verse on both sides keeps just its second part (only pairs split). A first
// sentence is dropped after any split with the next slide, so both slides split the same text
export function split_slide_text(verses:VerseText[], lang:string,
        {start, end, drop_first}:SlideSplits):string {
    const texts = verses.map(verse => verse.text)
    const last = texts.length - 1
    if (start && texts.length) {
        texts[0] = split_verse(texts[0]!, lang, start)?.[1] ?? ''
    }
    if (end && texts.length && !(start && last === 0)) {
        texts[last] = split_verse(texts[last]!, lang, end)?.[0] ?? texts[last]!
    }
    if (drop_first && texts.length) {
        texts[0] = drop_first_sentence(texts[0]!, lang)
    }
    return texts.join('')
}
