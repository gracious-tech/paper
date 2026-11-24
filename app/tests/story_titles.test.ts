// Picture stories' cover titles laid out in lines (story_titles.ts): which layout a story's
// heading gets, the fallback to English and to one line, and that every stored layout keeps the
// rules they were made by

import {describe, it, expect, beforeEach} from 'vitest'

import {reset_content, set_translations} from './stubs/content'
import {story_title_lines, join_title_lines} from '@/services/story_titles'
import english from '@/services/story_titles/eng.json'

import type {StoryTitleLine} from '@/services/story_titles'


// Every language's layouts, read straight off the files
const LAYOUTS = import.meta.glob<Record<string, StoryTitleLine[]>>(
    '../src/services/story_titles/*.json', {import: 'default', eager: true})


beforeEach(() => {
    reset_content()
    set_translations(['eng_bsb', 'spa_rvr'])
})


describe('story_title_lines', () => {

    // The Greatest in the Kingdom: lead-in and tail small, the distinctive word big
    const greatest = {id: 'mrk_9:33-41', heading: 'The Greatest in the Kingdom'}

    it('lays out a story\'s heading from its language\'s layouts', async () => {
        expect(await story_title_lines(greatest, 'eng_bsb')).toEqual([
            {text: 'The', small: true}, {text: 'Greatest'}, {text: 'in the Kingdom', small: true}])
    })

    it('takes the English layout for a language with none, as its heading is English',
        async () => {
            expect(await story_title_lines(greatest, 'spa_rvr'))
                .toEqual(await story_title_lines(greatest, 'eng_bsb'))
            expect(await story_title_lines(greatest, undefined))
                .toEqual(await story_title_lines(greatest, 'eng_bsb'))
        })

    it('lays out a heading in another language from that language\'s layouts', async () => {
        set_translations(['vie_bib'])
        const shepherds = {id: 'luk_2:8-20', heading: 'Mục Đồng và Thiên Sứ'}
        expect(await story_title_lines(shepherds, 'vie_bib')).toEqual([
            {text: 'Mục Đồng'}, {text: 'và', small: true}, {text: 'Thiên Sứ'}])
        // whitespace aside, as scripts written without spaces break lines where none is
        expect(await story_title_lines({...shepherds, heading: 'MụcĐồngvàThiênSứ'}, 'vie_bib'))
            .not.toBe(null)
    })

    it('leaves a heading without a layout that reads as it on one line', async () => {
        // Reworded since its layout was made
        expect(await story_title_lines({...greatest, heading: 'Who Is the Greatest?'}, 'eng_bsb'))
            .toBe(null)
        // No layout at all
        expect(await story_title_lines({id: 'gen_1:1-31', heading: 'Creation'}, 'eng_bsb'))
            .toBe(null)
    })
})


describe('stored layouts', () => {

    it('has a file for English at least', () => {
        expect(Object.keys(english).length).toBeGreaterThan(100)
    })

    // One to three lines (bookcover has three), each with text, never two of one size: a
    // title of several lines mixes big and small, so its distinctive words read first
    for (const [file, layouts] of Object.entries(LAYOUTS)){
        it(`keeps the layout rules in ${file.split('/').pop()}`, () => {
            for (const [id, lines] of Object.entries(layouts)){
                expect(lines.length, id).toBeGreaterThanOrEqual(1)
                expect(lines.length, id).toBeLessThanOrEqual(3)
                for (const line of lines){
                    expect(line.text, id).toBe(line.text.trim())
                    expect(line.text, id).not.toBe('')
                }
                expect(lines.some(line => !line.small), id).toBe(true)
                if (lines.length > 1){
                    expect(lines.some(line => line.small), id).toBe(true)
                }
                expect(join_title_lines(lines), id).not.toMatch(/ {2}/)
            }
        })
    }
})
