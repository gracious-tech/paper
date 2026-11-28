// Splitting a passage at its chapters, for the 'titlepage' chapter style, which opens each chapter
// on a title page of its own rather than marking it in the text, and telling when one passage
// carries straight on from another (so its opening chapter isn't the reading's first)

import {PassageReference, last_verse} from '@gracious.tech/fetch-client'

import type {ContentPassage} from './types.js'


// One part of a passage split at its chapters, and the chapter whose title page goes before it
export interface ChapterPart {
    passage:ContentPassage
    chapter:number|null
}


// The chapter and verse a passage ends on, read from the versification when it leaves its end
// unset (a whole book or chapter). Null for a book without standard versification data
function passage_end(passage:ContentPassage):[number, number]|null {
    const ref = new PassageReference(passage)
    const verses = last_verse[passage.book]
    if (!verses) {
        return null
    }
    const end_chapter = ref.type === 'book' ? verses.length
        : ref.type === 'chapter' ? ref.start_chapter : ref.end_chapter
    const end_verse = ref.type === 'book' || ref.type === 'chapter'
        ? verses[end_chapter - 1] ?? 1 : ref.end_verse
    return [end_chapter, end_verse]
}


// Whether `next` starts on the very verse after `previous` ends, in the same book, as an
// illustrated Bible's consecutive sections do
export function continues(previous:ContentPassage, next:ContentPassage):boolean {
    const end = passage_end(previous)
    if (!end || previous.book !== next.book) {
        return false
    }
    const [end_chapter, end_verse] = end
    const ref = new PassageReference(next)
    if (ref.start_chapter === end_chapter) {
        return ref.start_verse === end_verse + 1
    }
    return ref.start_chapter === end_chapter + 1 && ref.start_verse === 1
        && end_verse === last_verse[next.book]?.[end_chapter - 1]
}


// A passage cut where each chapter in it starts. The first part keeps the passage's picture and
// title, and later parts have neither, so each prints as a passage of its own. A part starting on
// a chapter's first verse names that chapter for its title page. The passage's own first part does
// so only when `first` is set (Blueprint.show_chapters_first, or the passage continues the one
// before it), since otherwise the passage's title introduces that chapter. A book without standard
// versification data stays whole
export function chapter_parts(passage:ContentPassage, first:boolean):ChapterPart[] {
    const end = passage_end(passage)
    const verses = last_verse[passage.book]
    if (!end || !verses) {
        return [{passage, chapter: null}]
    }
    const [end_chapter, end_verse] = end
    const ref = new PassageReference(passage)

    const parts:ChapterPart[] = []
    for (let chapter = ref.start_chapter; chapter <= end_chapter; chapter++) {
        const opening = chapter === ref.start_chapter
        const start_verse = opening ? ref.start_verse : 1
        const last = chapter === end_chapter
        parts.push({
            passage: {
                ...passage,
                ...(opening ? {} : {id: `${passage.id}_${chapter}`, title: '',
                    title_subtitle: '', title_icon: null, image: null}),
                start_chapter: chapter,
                start_verse,
                end_chapter: chapter,
                end_verse: last ? end_verse : verses[chapter - 1] ?? 1,
            },
            chapter: start_verse === 1 && (first || !opening) ? chapter : null,
        })
    }
    return parts
}
