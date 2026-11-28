// A passage split at its chapters for the 'titlepage' chapter style (chapter_parts.ts)

import {describe, it, expect} from 'vitest'

import {chapter_parts, continues} from '../src/chapter_parts.js'

import type {ContentPassage} from '../src/types.js'


// A Mark passage (chapters of 45, 28 and 35 verses), titled and pictured
function passage(start_chapter:number|null, start_verse:number|null, end_chapter:number|null,
        end_verse:number|null):ContentPassage {
    return {type: 'passage', id: 'p', book: 'mrk', start_chapter, start_verse, end_chapter,
        end_verse, title: 'Title', title_subtitle: 'Sub', title_icon: 'icon',
        image: {source: 'url', url: 'a.png'} as ContentPassage['image']}
}


// Each part as "chapter page: start-end"
function summary(parts:ReturnType<typeof chapter_parts>):string[] {
    return parts.map(({passage: part, chapter}) => `${chapter ?? '-'}: ${part.start_chapter}:`
        + `${part.start_verse}-${part.end_chapter}:${part.end_verse}`)
}


describe('chapter_parts', () => {

    it('cuts a passage at each chapter it reaches, a page before each', () => {
        expect(summary(chapter_parts(passage(1, 40, 3, 5), true)))
            .toEqual(['-: 1:40-1:45', '2: 2:1-2:28', '3: 3:1-3:5'])
    })

    it('gives a passage\'s opening chapter a page only when the first is marked too', () => {
        expect(summary(chapter_parts(passage(2, 1, 2, 10), true))).toEqual(['2: 2:1-2:10'])
        expect(summary(chapter_parts(passage(2, 1, 2, 10), false))).toEqual(['-: 2:1-2:10'])
    })

    it('reads a whole book\'s or chapter\'s end from the versification', () => {
        expect(summary(chapter_parts(passage(null, null, null, null), true)).slice(0, 2))
            .toEqual(['1: 1:1-1:45', '2: 2:1-2:28'])
        expect(chapter_parts(passage(null, null, null, null), true)).toHaveLength(16)
        expect(summary(chapter_parts(passage(3, null, null, null), true))).toEqual(['3: 3:1-3:35'])
    })

    it('keeps the title and picture with the first part only, each part its own id', () => {
        const [first, second] = chapter_parts(passage(1, 40, 2, 5), true)
        expect(first!.passage).toMatchObject({id: 'p', title: 'Title', image: {url: 'a.png'}})
        expect(second!.passage).toMatchObject({id: 'p_2', title: '', title_subtitle: '',
            title_icon: null, image: null})
    })

    it('leaves a book without versification data whole', () => {
        const odd = {...passage(1, 1, 2, 5), book: 'xyz'}
        expect(chapter_parts(odd, true)).toEqual([{passage: odd, chapter: null}])
    })
})


describe('continues', () => {

    it('follows on from the verse before, within a chapter or into the next', () => {
        expect(continues(passage(1, 1, 1, 20), passage(1, 21, 1, 30))).toBe(true)
        expect(continues(passage(1, 40, 1, 45), passage(2, 1, 2, 12))).toBe(true)
        // A whole chapter ends on its last verse
        expect(continues(passage(1, null, null, null), passage(2, 1, 2, 12))).toBe(true)
    })

    it('doesn\'t across a gap, a chapter cut short, or another book', () => {
        expect(continues(passage(1, 1, 1, 20), passage(1, 22, 1, 30))).toBe(false)
        expect(continues(passage(1, 1, 1, 44), passage(2, 1, 2, 12))).toBe(false)
        expect(continues(passage(1, 1, 1, 45), {...passage(2, 1, 2, 12), book: 'luk'}))
            .toBe(false)
    })
})
