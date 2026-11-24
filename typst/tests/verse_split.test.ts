// Picture-story verse splitting: where a verse shared by two slides divides, and which part each
// slide gets. Verse texts are BSB (Mark 4:39, 3:5, 15:17; Luke 10:30) or short stand-ins

import {describe, it, expect} from 'vitest'

import {split_verse, slide_splits, split_slide_text, drop_first_sentence}
    from '../src/verse_split.js'
import {story_passage_text} from '../src/bible_content.js'

import type {PassageReference} from '@gracious.tech/fetch-client'
import type {BibleBookTxt} from '@gracious.tech/fetch-client'
import type {PictureStorySlide} from '../src/types.js'
import type {VerseSplit} from '../src/verse_split.js'


const MRK_4_39 = 'Then Jesus got up and rebuked the wind and the sea. “Silence!” He commanded. '
    + '“Be still!” And the wind died down, and it was perfectly calm. '
const LUK_10_30 = 'Jesus took up this question and said, “A man was going down from Jerusalem to '
    + 'Jericho when he fell into the hands of robbers. They stripped him, beat him, and went '
    + 'away, leaving him half dead. '


// A passage slide of Mark from start to end verse (chapter 4)
function slide(start:number, end:number, verse_split:PictureStorySlide['verse_split'] = 'after_first',
        overrides:Partial<PictureStorySlide> = {}):PictureStorySlide {
    return {id: `${start}-${end}`, image: null, mode: 'passage', book: 'mrk', start_chapter: 4,
        start_verse: start, end_chapter: 4, end_verse: end, verse_split,
        doc: {type: 'doc', content: []}, ...overrides}
}


describe('split_verse', () => {

    it('splits after the first sentence or before the last', () => {
        expect(split_verse(MRK_4_39, 'en', 'after_first')).toEqual([
            'Then Jesus got up and rebuked the wind and the sea. ',
            '“Silence!” He commanded. “Be still!” And the wind died down, and it was perfectly calm. ',
        ])
        expect(split_verse(MRK_4_39, 'en', 'before_last')).toEqual([
            'Then Jesus got up and rebuked the wind and the sea. “Silence!” He commanded. '
                + '“Be still!” ',
            'And the wind died down, and it was perfectly calm. ',
        ])
    })

    it('never cuts a quotation that has a boundary outside it', () => {
        // The first sentence break falls between the two exclamations, inside the quote
        expect(split_verse('“Silence! Be still!” And the wind died down. ', 'en', 'after_first'))
            .toEqual(['“Silence! Be still!” ', 'And the wind died down. '])
    })

    it('splits inside a quotation when the whole verse is one', () => {
        expect(split_verse(LUK_10_30, 'en', 'after_first')?.[1])
            .toBe('They stripped him, beat him, and went away, leaving him half dead. ')
    })

    it('treats text before a closer with no opener as a quote begun in an earlier verse', () => {
        expect(split_verse('Go home and tell them. Do not be afraid.” Then he left them. ', 'en',
            'after_first')).toEqual(['Go home and tell them. Do not be afraid.” ', 'Then he left them. '])
    })

    it('can\'t split a single sentence', () => {
        expect(split_verse('They dressed Him in a purple robe, twisted together a crown of thorns, '
            + 'and set it on His head. ', 'en', 'after_first')).toBe(null)
        expect(split_verse('', 'en', 'before_last')).toBe(null)
    })

    it('follows each script\'s own sentence punctuation', () => {
        expect(split_verse('耶稣醒了，斥责风，向海说：“住了吧！静了吧！”风就止住，大大地平静了。', 'zh',
            'after_first')).toEqual(['耶稣醒了，斥责风，向海说：“住了吧！静了吧！”', '风就止住，大大地平静了。'])
        // Chinese Union Version quotes with corner brackets
        expect(split_verse('耶稣醒了，斥责风，向海说：「住了吧！静了吧！」风就止住，大大地平静了。', 'zh',
            'after_first')).toEqual(['耶稣醒了，斥责风，向海说：「住了吧！静了吧！」', '风就止住，大大地平静了。'])
        expect(split_verse('यीशु ने उठकर आँधी को डाँटा। आँधी थम गई।', 'hi', 'after_first'))
            .toEqual(['यीशु ने उठकर आँधी को डाँटा। ', 'आँधी थम गई।'])
        expect(split_verse('ተነሥቶም ነፋሱን ገሠጸው። ነፋሱም ተወ።', 'am', 'after_first'))
            .toEqual(['ተነሥቶም ነፋሱን ገሠጸው። ', 'ነፋሱም ተወ።'])
    })

    it('falls back to the default rules for a language tag Intl rejects', () => {
        expect(split_verse('One. Two.', 'not a tag', 'after_first')).toEqual(['One. ', 'Two.'])
    })

})


describe('drop_first_sentence', () => {

    it('starts at a quotation that opens mid-sentence', () => {
        expect(drop_first_sentence(LUK_10_30, 'en')).toBe('“A man was going down from Jerusalem '
            + 'to Jericho when he fell into the hands of robbers. They stripped him, beat him, and '
            + 'went away, leaving him half dead. ')
        expect(drop_first_sentence('耶稣回答说：「有一个人从耶路撒冷下耶利哥去。」', 'zh'))
            .toBe('「有一个人从耶路撒冷下耶利哥去。」')
    })

    it('drops the first sentence when that comes before any quotation', () => {
        expect(drop_first_sentence(MRK_4_39, 'en')).toBe('“Silence!” He commanded. “Be still!” '
            + 'And the wind died down, and it was perfectly calm. ')
    })

    it('doesn\'t take a closer or a verse\'s opening quote for a quotation starting', () => {
        // German quotes close with “, straight after the words
        expect(drop_first_sentence('Geh nach Hause.“ Dann ging er. ', 'de')).toBe('Dann ging er. ')
        expect(drop_first_sentence('“Go home,” he said. Then he left. ', 'en'))
            .toBe('Then he left. ')
    })

    it('keeps a verse of one sentence whole', () => {
        expect(drop_first_sentence('He went away. ', 'en')).toBe('He went away. ')
    })

})


describe('slide_splits', () => {

    it('splits the verse one slide ends on and the next starts on, by the later slide\'s rule', () => {
        const slides = [slide(35, 39), slide(39, 41, 'before_last')]
        expect(slide_splits(slides, 0)).toEqual({start: null, end: 'before_last', drop_first: false})
        expect(slide_splits(slides, 1)).toEqual({start: 'before_last', end: null, drop_first: false})
    })

    it('leaves slides alone that don\'t share a verse', () => {
        const slides = [slide(35, 38), slide(39, 41)]
        expect(slide_splits(slides, 0)).toEqual({start: null, end: null, drop_first: false})
        expect(slide_splits(slides, 1)).toEqual({start: null, end: null, drop_first: false})
    })

    it('drops a first sentence only from a first verse the slide doesn\'t share', () => {
        const drop = {drop_first_sentence: true}
        expect(slide_splits([slide(30, 30, 'after_first', drop), slide(30, 31)], 0))
            .toEqual({start: null, end: 'after_first', drop_first: true})
        expect(slide_splits([slide(29, 30), slide(30, 31, 'after_first', drop)], 1).drop_first)
            .toBe(false)
    })

    it('ignores text slides, other books and whole-chapter references', () => {
        expect(slide_splits([slide(35, 39), slide(39, 41, 'after_first', {mode: 'text'})], 0).end)
            .toBe(null)
        expect(slide_splits([slide(35, 39), slide(39, 41, 'after_first', {book: 'luk'})], 0).end)
            .toBe(null)
        expect(slide_splits([slide(35, 39), slide(39, 41, 'after_first', {start_verse: null})], 0)
            .end).toBe(null)
    })

})


describe('split_slide_text', () => {

    const verses = (...texts:string[]) => texts.map((text, i) => ({chapter: 4, verse: 37 + i, text}))
    const cuts = (start:VerseSplit|null, end:VerseSplit|null, drop_first = false) =>
        ({start, end, drop_first})

    it('gives the earlier slide the first part and the later one the rest', () => {
        expect(split_slide_text(verses('A storm came. ', MRK_4_39), 'en', cuts(null, 'before_last')))
            .toBe('A storm came. Then Jesus got up and rebuked the wind and the sea. “Silence!” He '
                + 'commanded. “Be still!” ')
        expect(split_slide_text(verses(MRK_4_39, 'They were afraid. '), 'en',
            cuts('before_last', null)))
            .toBe('And the wind died down, and it was perfectly calm. They were afraid. ')
    })

    it('keeps a verse that can\'t split whole on the earlier slide, so nothing repeats', () => {
        const one = 'They dressed Him in a robe and crowned Him. '
        expect(split_slide_text(verses(one), 'en', cuts(null, 'after_first'))).toBe(one)
        expect(split_slide_text(verses(one), 'en', cuts('after_first', null))).toBe('')
    })

    it('drops the first sentence of the part a slide keeps of a verse it splits', () => {
        // The Good Samaritan's first slide: 10:30 up to its split, from the quotation
        expect(split_slide_text(verses(LUK_10_30), 'en', cuts(null, 'after_first', true)))
            .toBe('“A man was going down from Jerusalem to Jericho when he fell into the hands of '
                + 'robbers. ')
    })

})


describe('story_passage_text', () => {

    // A stand-in book returning the given verses, and a marker for the whole-passage call
    const book = {
        get_passage_from_ref: () => 'whole passage',
        get_list_from_ref: () => [
            {id: 1, chapter: 4, verse: 38, content: ['Wake up! ', {type: 'note', contents: 'x'}]},
            {id: 2, chapter: 4, verse: 39, content: [MRK_4_39]},
        ],
    } as unknown as BibleBookTxt
    const ref = {} as PassageReference

    it('uses the plain passage when no verse is cut', () => {
        expect(story_passage_text(book, ref, 'en', {start: null, end: null, drop_first: false}))
            .toBe('whole passage')
    })

    it('joins verses\' strings (dropping notes) and splits the shared one', () => {
        expect(story_passage_text(book, ref, 'en',
            {start: null, end: 'before_last', drop_first: false}))
            .toBe('Wake up! Then Jesus got up and rebuked the wind and the sea. “Silence!” He '
                + 'commanded. “Be still!” ')
    })

})
