
import {describe, it, expect} from 'vitest'
import {books_ordered} from '@gracious.tech/fetch-client'

import {book_group, books_title} from '../src/book_groups.js'


// Books from one to another in canonical order
const run = (first:string, last:string) =>
    books_ordered.slice(books_ordered.indexOf(first), books_ordered.indexOf(last) + 1)

// A book's name as an English Bible prints it (a few, enough for these tests)
const NAMES:Record<string, string> = {gen: 'Genesis', deu: 'Deuteronomy', rut: 'Ruth',
    est: 'Esther', jon: 'Jonah', '1pe': '1 Peter', '2pe': '2 Peter', '1jn': '1 John',
    '2jn': '2 John', '3jn': '3 John', mat: 'Matthew', jhn: 'John'}
const name = (book:string) => NAMES[book] ?? book


describe('book_group', () => {

    it('names the exact books of a part of the Bible, in any order', () => {
        expect(book_group(books_ordered)).toBe('bible')
        expect(book_group(run('gen', 'mal'))).toBe('ot')
        expect(book_group(['jhn', 'mat', 'luk', 'mrk'])).toBe('gospels')
        expect(book_group(run('rom', 'phm'))).toBe('paul')
    })

    it('counts the General Letters with or without Hebrews', () => {
        expect(book_group(run('heb', 'jud'))).toBe('general_letters')
        expect(book_group(run('jas', 'jud'))).toBe('general_letters')
    })

    it('is null for any other set of books', () => {
        expect(book_group(['mat', 'mrk', 'luk'])).toBe(null)
        expect(book_group([...run('gen', 'deu'), 'jos'])).toBe(null)
        expect(book_group(['gen'])).toBe(null)
    })
})


describe('books_title', () => {

    it('names a part of the Bible in its own name', () => {
        expect(books_title(run('mat', 'jhn'), 'eng', name)).toBe('The Gospels')
        expect(books_title(books_ordered, 'eng', name)).toBe('Holy Bible')
    })

    it('names a part by its first and last books in a language without its name', () => {
        expect(books_title(run('gen', 'deu'), 'xyz', name)).toBe('Genesis – Deuteronomy')
    })

    it('names two books, or books sharing a name, outright', () => {
        expect(books_title(['est', 'rut'], 'eng', name)).toBe('Ruth and Esther')
        expect(books_title(['2pe', '1pe'], 'eng', name)).toBe('1 & 2 Peter')
        expect(books_title(['1jn', '2jn', '3jn'], 'xyz', name)).toBe('1, 2 & 3 John')
        expect(books_title(['1. Petrus', '2. Petrus'], 'deu', book => book))
            .toBe('1. & 2. Petrus')
    })

    it('stands in "Scripture" for more books, else the first book in another language', () => {
        expect(books_title(['rut', 'est', 'jon'], 'eng', name)).toBe('Scripture')
        expect(books_title(['rut', 'est', 'jon'], 'xyz', name)).toBe('Ruth')
        expect(books_title(['rut', 'est'], 'xyz', name)).toBe('Ruth')
    })
})
