
// Bible terms in the UI's language, for lists the user picks from (books, stories): taken from
// fetch.bible's preferred translation for the UI locale, which every UI language has. What a book
// prints is still in its own translation's words; these are interface text

import {computed, watch} from 'vue'

import {content, ensure_bible_books_loaded} from '@/services/content'

import type {ComputedRef, Ref} from 'vue'
import type {GetResourcesItem} from '@gracious.tech/fetch-client'


// The translation a UI locale (a browser tag, e.g. 'vi', 'zh-Hant') reads Bible terms from
export function ui_bible(locale:string):GetResourcesItem {
    return content.collection.get_preferred_resource([locale])
}


// Book names in the UI's language, falling back to `fallback_bible`'s for a book the UI's
// translation lacks (one with only a New Testament, say), its names loaded as the locale changes
export function use_ui_book_names(locale:Ref<string>, fallback_bible:() => string)
        :{names_bible:ComputedRef<string>, book_name:(book:string) => string} {
    const names_bible = computed(() => ui_bible(locale.value).id)
    watch(names_bible, bible => void ensure_bible_books_loaded(bible), {immediate: true})
    const book_name = (book:string):string => {
        const own = content.books[names_bible.value]?.[book]
        return own?.available ? own.name : content.books[fallback_bible()]?.[book]?.name ?? book
    }
    return {names_bible, book_name}
}
