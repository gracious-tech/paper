// Which lines a contents page lists (toc.ts), for any content and overrides, with references
// described by a stub that just names the book and the chapter it starts at

import {describe, it, expect} from 'vitest'

import {toc_candidates, story_reference} from '../src/toc.js'

import type {PassageReference} from '@gracious.tech/fetch-client'
import type {ContentItem, ContentPassage, ContentToc} from '../src/types.js'


// The book and the chapter it starts at, e.g. "gen 3" (a whole book starts at 1)
const describe_ref = (ref:PassageReference) => `${ref.book} ${ref.start_chapter}`

const passage = (id:string, book:string, start_chapter:number|null = null,
        title:string|null = null):ContentPassage =>
    ({type: 'passage', id, book, start_chapter, start_verse: null, end_chapter: start_chapter,
        end_verse: null, title, title_subtitle: '', title_icon: null, image: null})

const title = (id:string, text:string):ContentItem =>
    ({type: 'title', id, title: text, title_subtitle: '', title_icon: null})

const custom = (id:string, name:string, text = ''):ContentItem =>
    ({type: 'custom', id, name, position: 'top', doc: {type: 'doc', content: [
        {type: 'paragraph', content: text ? [{type: 'text', text}] : []}]}})

const toc = (overrides:Partial<ContentToc> = {}):ContentToc =>
    ({type: 'toc', id: 'c', title: null, label: 'title', passages: true, include: {}, group: {},
        ...overrides})

// The listed lines as compact strings: "*" marks a group heading
const listed = (content:ContentItem[], contents = toc()) =>
    toc_candidates(content, contents, describe_ref).filter(line => line.listed)
        .map(line => `${line.group ? '*' : ''}${line.text}@${line.id}`)


describe('toc_candidates', () => {

    it('lists each passage under its title, else its reference', () => {
        expect(listed([passage('p1', 'gen', 1, 'Creation'), passage('p2', 'gen', 3),
            passage('p3', 'exo', null, '')]))
            .toEqual(['Creation@p1', 'gen 3@p2', 'exo 1@p3'])
    })

    it('lists passages and stories by reference when told to', () => {
        const story:ContentItem = {type: 'picture_story', id: 's1', title: 'Sower',
            title_subtitle: '', title_icon: null, slides: []}
        expect(listed([passage('p1', 'gen', 1, 'Creation'), story],
            toc({label: 'reference'})))
            .toEqual(['gen 1@p1', 'Sower@s1'])
    })

    it('lists titled title pages as group headings over the lines after them', () => {
        const content = [title('t1', 'Law'), passage('p1', 'gen'), title('t2', '  ')]
        expect(listed(content)).toEqual(['*Law@t1', 'gen 1@p1'])
    })

    it('numbers a title page with nothing listed under it', () => {
        // The Holy Bible page heads only the next title page; Prophets heads an unlisted passage
        const content = [title('t0', 'Holy Bible'), title('t1', 'Law'), passage('p1', 'gen'),
            title('t2', 'Prophets'), passage('p2', 'isa')]
        expect(listed(content, toc({include: {p2: false}})))
            .toEqual(['Holy Bible@t0', '*Law@t1', 'gen 1@p1', 'Prophets@t2'])
    })

    it('lists only title pages, as numbered lines, while passages aren\'t listed by default', () => {
        const story:ContentItem = {type: 'picture_story', id: 's1', title: 'Sower',
            title_subtitle: '', title_icon: null, slides: []}
        const content = [title('t1', 'Matthew'), passage('p1', 'mat', 1), story,
            title('t2', 'Mark'), passage('p2', 'mrk', 1), passage('p3', 'mrk', 2)]
        expect(listed(content, toc({passages: false}))).toEqual(['Matthew@t1', 'Mark@t2'])
        // Ticking a passage back in makes its title page head it again
        expect(listed(content, toc({passages: false, include: {p3: true}})))
            .toEqual(['Matthew@t1', '*Mark@t2', 'mrk 2@p3'])
    })

    it('makes a title page a heading or a numbered line when told to', () => {
        const content = [title('t1', 'Beginnings'), passage('p1', 'gen'), title('t2', 'End')]
        const contents = toc({group: {t1: false, t2: true}})
        expect(listed(content, contents)).toEqual(['Beginnings@t1', 'gen 1@p1', '*End@t2'])
        expect(toc_candidates(content, contents, describe_ref).find(line => line.id === 't1'))
            .toMatchObject({default_group: true, group: false})
    })

    it('forces lines in and out', () => {
        const content = [title('t1', 'Holy Bible'), passage('p1', 'gen'), passage('p2', 'exo'),
            custom('n1', '', 'Some notes here')]
        const contents = toc({include: {t1: false, p2: false, n1: true}})
        expect(listed(content, contents)).toEqual(['gen 1@p1', 'Some notes here@n1'])
        const lines = toc_candidates(content, contents, describe_ref)
        expect(lines.find(line => line.id === 'p2'))
            .toMatchObject({default_listed: true, listed: false})
    })

    it('offers custom pages, unlisted by default, under their label else opening words', () => {
        const long = 'word '.repeat(20).trim()
        const lines = toc_candidates([custom('n1', 'Preface'), custom('n2', '', long),
            custom('n3', '')], toc(), describe_ref)
        expect(lines.map(line => [line.text, line.listed]))
            .toEqual([['Preface', false], [`${'word '.repeat(12).trim()}…`, false]])
    })
})


describe('story_reference', () => {

    it('spans the passage slides, or is null without any', () => {
        const slide = (mode:'passage'|'text', book:string) => ({id: book, image: null, mode,
            book, start_chapter: 1, start_verse: null, end_chapter: 1, end_verse: null,
            doc: {type: 'doc' as const, content: []}})
        const refs:PassageReference[] = []
        const text = story_reference(
            [slide('text', 'x'), slide('passage', 'gen'), slide('passage', 'gen')], ref => {
                refs.push(ref)
                return 'Genesis 1'
            })
        expect(text).toBe('Genesis 1')
        expect(refs.map(ref => [ref.book, ref.start_chapter])).toEqual([['gen', 1]])
        expect(story_reference([slide('text', 'x')], () => 'never')).toBe(null)
    })
})
