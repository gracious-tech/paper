
// The named parts of the Bible a book can hold (the Pentateuch, the Gospels, Paul's letters...),
// and the title a book of several Bible books is given: the part's name in the document's
// language when its books are exactly one part, else the books' own names when there are two (or
// one name shared, "1 & 2 Peter"), else a stand-in ("Scripture") the user is expected to replace

import {books_ordered} from '@gracious.tech/fetch-client'

import {doc_translator, doc_has} from './doc_strings.js'


// A named part of the Bible
export type BookGroupId = 'bible'|'ot'|'nt'|'pentateuch'|'history'|'wisdom'|'prophets'
    |'major_prophets'|'minor_prophets'|'gospels'|'gospels_acts'|'paul'|'general_letters'|'letters'


// Each part as a canonical run of books, from its first book to its last. A part also known
// without its first book lists where that shorter run starts (the General Letters are counted
// with Hebrews or without it)
const GROUP_RUNS:{id:BookGroupId, first:string, last:string, also_from?:string}[] = [
    {id: 'bible', first: 'gen', last: 'rev'},
    {id: 'ot', first: 'gen', last: 'mal'},
    {id: 'nt', first: 'mat', last: 'rev'},
    {id: 'pentateuch', first: 'gen', last: 'deu'},
    {id: 'history', first: 'jos', last: 'est'},
    {id: 'wisdom', first: 'job', last: 'sng'},
    {id: 'prophets', first: 'isa', last: 'mal'},
    {id: 'major_prophets', first: 'isa', last: 'dan'},
    {id: 'minor_prophets', first: 'hos', last: 'mal'},
    {id: 'gospels', first: 'mat', last: 'jhn'},
    {id: 'gospels_acts', first: 'mat', last: 'act'},
    {id: 'paul', first: 'rom', last: 'phm'},
    {id: 'general_letters', first: 'heb', last: 'jud', also_from: 'jas'},
    {id: 'letters', first: 'rom', last: 'jud'},
]


// A book's place in the canonical order (books outside it, such as deuterocanonical ones, last)
function canonical_index(book:string):number{
    const index = books_ordered.indexOf(book)
    return index === -1 ? books_ordered.length : index
}


// The given books, once each, in canonical order
export function canonical_books(books:Iterable<string>):string[]{
    return [...new Set(books)].sort((a, b) => canonical_index(a) - canonical_index(b))
}


// The books from one book to another, inclusive, in canonical order
function run(first:string, last:string):string[]{
    return books_ordered.slice(canonical_index(first), canonical_index(last) + 1)
}


// The part of the Bible these books are exactly (in any order), or null for any other set
export function book_group(books:Iterable<string>):BookGroupId|null{
    const key = canonical_books(books).join(' ')
    for (const group of GROUP_RUNS){
        const runs = [run(group.first, group.last)]
        if (group.also_from){
            runs.push(run(group.also_from, group.last))
        }
        if (runs.some(books => books.join(' ') === key)){
            return group.id
        }
    }
    return null
}


// Book names that differ only by a leading number ("1 Peter", "2 Peter"; "1. Petrus") as one
// name ("1 & 2 Peter", "1, 2 & 3 John"), or null when they don't share a name that way
function shared_name(names:string[]):string|null{
    const parts = names.map(name => /^(\d+\.?)\s*(.+)$/.exec(name))
    const rest = parts[0]?.[2]
    if (!rest || parts.some(part => part?.[2] !== rest)){
        return null
    }
    const numbers = parts.map(part => part![1]!)
    if (new Set(numbers).size !== numbers.length){
        return null
    }
    return `${numbers.slice(0, -1).join(', ')} & ${numbers.at(-1)} ${rest}`
}


// The title a book holding several Bible books is given, in the document's language
// (`language`, see doc_language). `book_name` names a book in the book's own translation.
// A part of the Bible is named by its own name where the language has it, else (fetch.bible has
// far more languages than the document strings) by its first and last books, which every
// language can name. Other books are named outright when there are two, or share a name; any
// more are "Scripture" where the language has it, else named by the first book, since English
// would be out of place on the cover
export function books_title(books:Iterable<string>, language:string|undefined,
        book_name:(book:string) => string):string{
    const ordered = canonical_books(books)
    const t = doc_translator(language)
    const group = book_group(ordered)
    if (group){
        const key = `doc.books.${group}` as const
        return doc_has(language, key) ? t(key)
            : `${book_name(ordered[0]!)} – ${book_name(ordered.at(-1)!)}`
    }
    const names = ordered.map(book_name)
    const shared = shared_name(names)
    if (shared){
        return shared
    }
    if (names.length === 2 && doc_has(language, 'doc.books.two')){
        return t('doc.books.two', {first: names[0]!, second: names[1]!})
    }
    if (names.length > 2 && doc_has(language, 'doc.books.many')){
        return t('doc.books.many')
    }
    return names[0] ?? ''
}
