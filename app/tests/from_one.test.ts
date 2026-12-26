
// Receiving a sheet from paper.bible/one (from_one.ts): what's accepted from the address, which
// anyone can write, and the design it becomes. The wizard's build and design creation are
// stand-ins

import {describe, it, expect, beforeEach, vi} from 'vitest'

import {reset_content, set_translations} from './stubs/content'

import type {NewDesignDraft} from '@/services/new_design'
import type {Blueprint} from '@/services/types'


const mocks = vi.hoisted(() => ({
    create_design: vi.fn(async (_blueprint:unknown, _draft?:unknown) => 'design_new'),
}))

vi.mock('@/services/cover', () => ({}))  // Which would start Firebase
vi.mock('@/services/designs', () => ({create_design: mocks.create_design}))
vi.mock('@/services/new_design', async importOriginal => ({
    ...await importOriginal<typeof import('@/services/new_design')>(),
    // Its passages in order after a contents page, as the wizard's own build may add
    build_new_blueprint: async (draft:NewDesignDraft) => ({content: [{type: 'toc', id: 'toc'},
        ...draft.passages.map(passage => ({type: 'passage', id: passage.id, book: passage.book}))]}),
}))


import {create_design_from_one, read_one_sheet} from '@/services/from_one'
import {string_to_utf8, buffer_to_url64} from '@/services/utils'


const PASSAGE = {id: 'p1', type: 'passage', book: 'jhn', start_chapter: 3, start_verse: null,
    end_chapter: null, end_verse: null}
const QUESTIONS = {id: 'q1', type: 'text', title: 'Questions', questions: true, space: true,
    text: '1. What?\n2) Why – 世界?\n\n'}

// A sheet as paper.bible/one sends it
function to_hash(sheet:Record<string, unknown>):string{
    return '#' + buffer_to_url64(string_to_utf8(JSON.stringify(
        {title: '', bible: 'eng_bsb', paper: 'letter', verse_nums: true, headings: true,
            blocks: [PASSAGE], ...sheet}))).replaceAll('~', '')
}


// What the last design was created from
function created():{blueprint:Blueprint, draft:NewDesignDraft|undefined}{
    const [blueprint, draft] = mocks.create_design.mock.lastCall!
    return {blueprint: blueprint as Blueprint, draft: draft as NewDesignDraft|undefined}
}


beforeEach(() => {
    reset_content()
    set_translations(['eng_bsb'])
    mocks.create_design.mockClear()
})


describe('read_one_sheet', () => {

    it('reads a sheet, whatever its script', () => {
        const sheet = read_one_sheet(to_hash({title: '世界', blocks: [PASSAGE, QUESTIONS]}))
        expect(sheet?.title).toBe('世界')
        expect(sheet?.blocks).toHaveLength(2)
    })

    it.each([
        ['nothing', ''],
        ['junk', '#%%%'],
        ['something else', '#' + buffer_to_url64(string_to_utf8('{"a":1}'))],
        ['no blocks', to_hash({blocks: []})],
        ['a book id that isn\'t one', to_hash({blocks: [{...PASSAGE, book: '../x'}]})],
        ['far too many blocks', to_hash({blocks: Array.from({length: 61}, () => PASSAGE)})],
    ])('refuses %s', (_name, hash) => {
        expect(read_one_sheet(hash)).toBe(null)
    })
})


describe('create_design_from_one', () => {

    it('keeps a design of passages alone in simple mode', async () => {
        await create_design_from_one(read_one_sheet(to_hash({title: 'Week 3'}))!)
        const {draft} = created()
        expect(draft).toMatchObject({type: 'regular', book_mode: 'passages', title: 'Week 3',
            bibles: ['eng_bsb'], service_id: 'home', size_id: 'us_letter'})
        expect(draft!.passages[0]).toMatchObject({book: 'jhn', start_chapter: 3})
    })

    it('puts questions where they were among the passages, as a numbered list', async () => {
        const second = {...PASSAGE, book: 'rom'}
        await create_design_from_one(
            read_one_sheet(to_hash({blocks: [PASSAGE, QUESTIONS, second]}))!)
        const {blueprint, draft} = created()
        // Simple mode has no pages of the user's own
        expect(draft).toBeUndefined()
        expect(blueprint.content.map(item => item.type))
            .toEqual(['toc', 'passage', 'custom', 'passage'])
        const page = JSON.stringify(blueprint.content[2])
        expect(page).toContain('orderedList')
        expect(page).toContain('"text":"What?"')
        expect(page).toContain('"text":"Why – 世界?"')
    })

    it('carries over hidden verse numbers, which takes the full editor', async () => {
        await create_design_from_one(read_one_sheet(to_hash({verse_nums: false}))!)
        const {blueprint, draft} = created()
        expect(blueprint.show_verses).toBe(false)
        expect(draft).toBeUndefined()
    })
})
