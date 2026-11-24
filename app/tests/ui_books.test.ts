// Book names in the UI's language (ui_books.ts): read from fetch.bible's preferred translation for
// the UI locale, else the translation the list falls back on

import {describe, it, expect, afterEach} from 'vitest'
import {ref} from 'vue'

import {content, reset_content, set_books} from './stubs/content'
import {use_ui_book_names} from '@/services/ui_books'


afterEach(() => {
    reset_content()
})


describe('use_ui_book_names', () => {

    it('names books in the UI\'s translation, else the fallback\'s where it lacks them', () => {
        // The Vietnamese UI's translation has only the New Testament
        content.collection.get_preferred_resource = (([locale]:string[]) =>
            ({id: locale === 'vi' ? 'vie_nt' : 'eng_bsb'})) as unknown as
            typeof content.collection.get_preferred_resource
        set_books('vie_nt', {gen: {available: false, name: 'Genesis'},
            mrk: {available: true, name: 'Mác'}})
        set_books('spa_rvr', {gen: {available: true, name: 'Génesis'},
            mrk: {available: true, name: 'Marcos'}})
        set_books('eng_bsb', {mrk: {available: true, name: 'Mark'}})
        const locale = ref('vi')
        const {names_bible, book_name} = use_ui_book_names(locale, () => 'spa_rvr')
        expect([names_bible.value, book_name('mrk'), book_name('gen'), book_name('xyz')])
            .toEqual(['vie_nt', 'Mác', 'Génesis', 'xyz'])
        // following the UI's language as it changes
        locale.value = 'en'
        expect(book_name('mrk')).toBe('Mark')
    })
})
