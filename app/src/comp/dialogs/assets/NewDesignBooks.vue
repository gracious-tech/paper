
<template lang='pug'>

div
    //- An illustrated Bible's books are the ones its picture style illustrates, once known
    template(v-if='illustrated && (styles_loading || styles_failed)')
        v-progress-circular(v-if='styles_loading' indeterminate color='secondary' class='my-8')
        p(v-else class='text-body-small text-error my-4')
            | {{ $t("wizard.type.illustrated_failed") }}

    template(v-else-if='!draft_uses_passages(draft)')
        div.mode_switch
            p(class='text-body-medium text-medium-emphasis')
                | {{ $t("wizard.books.question") }}
            //- Illustrated Bibles are always whole books, since pictures go by section
            v-btn(v-if='!illustrated' size='small' variant='text'
                    @click='draft.book_mode = "passages"')
                | {{ $t("common.specify_passages") }}

        //- Warn when every book is selected — the app is meant for portions, and a whole Bible
        //- needs professional printing (and may still exceed some services' limits)
        v-alert(v-if='whole_bible' type='warning' variant='tonal' class='my-4')
            div(class='text-title-medium') {{ $t("wizard.books.whole_bible_h") }}
            div(class='text-body-medium') {{ $t("wizard.books.whole_bible_p") }}

        div.testaments
            section(v-for='group of groups' :key='group.label')
                div.head
                    strong {{ group.label }}
                    div.bulk
                        v-btn(size='small' variant='tonal' color='primary'
                            @click='select_all(group)') {{$t("common.all")}}
                        v-btn(size='small' variant='tonal' color='primary'
                            @click='select_none(group)') {{$t("common.none")}}
                v-list(density='compact' bg-color='transparent')
                    v-list-item(v-for='book of group.books' :key='book.id' density='compact'
                            :active='draft.books.includes(book.id)' color='primary'
                            @click='toggle(book.id)')
                        v-list-item-title {{ book_name(book.id) }}
                        template(#append)
                            app-icon(v-if='draft.books.includes(book.id)' name='check')

    template(v-else)
        NewDesignPassages(:draft='draft' :hint='passages_hint')
            template(#switch)
                v-btn(size='small' variant='text' @click='draft.book_mode = "books"')
                    | {{ $t("wizard.books.choose_books") }}

</template>


<script lang='ts' setup>

import {computed, ref, watch} from 'vue'
import {useI18n} from '@/services/i18n'

import {content, ensure_bible_books_loaded} from '@/services/content'
import {draft_uses_passages, draft_names_bible} from '@/services/new_design'
import {use_ui_book_names} from '@/services/ui_books'
import {fetch_illustration_styles} from '@/services/stories'
import {report_error} from '@/services/errors'
import NewDesignPassages from '@/comp/dialogs/assets/NewDesignPassages.vue'

import type {GetBooksItem} from '@gracious.tech/fetch-client'
import type {NewDesignDraft} from '@/services/new_design'
import type {IllustrationStyle} from '@/services/stories'


// Wizard step 2: pick which Bible books to include, either whole books (testament columns with
// select-all shortcuts) or a custom free-text list of specific passages. Books are listed in the
// UI's language (passages are typed in the draft's first translation's names, see
// NewDesignPassages). Only one of `draft.books`/`draft.passages` is used at build time (see `book_mode`), but
// both are kept so toggling between the two modes never loses what was already entered. An
// illustrated Bible offers only whole books, and only those its picture style illustrates
const props = defineProps<{draft:NewDesignDraft}>()
const draft = props.draft

const {t, locale} = useI18n()


// The draft's translation, which decides the books on offer, its local names loaded (they're
// English until then)
const names_bible = computed(() => draft_names_bible(draft))
watch(names_bible, bible => void ensure_bible_books_loaded(bible), {immediate: true})

// Books named in the UI's language, else the draft's translation's
const {book_name} = use_ui_book_names(locale, () => names_bible.value)


// All books (including any the translation lacks — the translations step and the editor already
// warn about mismatches)
const all_books = computed(() => Object.values(content.books[names_bible.value] ?? {}))


// Whether this is an illustrated Bible's books step
const illustrated = computed(() => draft.type === 'illustrated')


// The picture styles, loaded once an illustrated Bible's books step is shown (the type can change
// while this step stays mounted, so it's watched rather than loaded on mount)
const styles = ref<IllustrationStyle[]>([])
const styles_loading = ref(false)
const styles_failed = ref(false)
watch(illustrated, async is_illustrated => {
    if (!is_illustrated || styles.value.length){
        return
    }
    styles_loading.value = true
    styles_failed.value = false
    try {
        styles.value = await fetch_illustration_styles()
    } catch (error){
        styles_failed.value = true
        report_error('silent', error, {context: {stage: 'new_design_style_books'}})
    } finally {
        styles_loading.value = false
    }
}, {immediate: true})


// The books on offer: every book, or just those an illustrated Bible's style illustrates
const books = computed(() => {
    if (!illustrated.value){
        return all_books.value
    }
    const style = styles.value.find(item => item.id === draft.illustration_style)
    return all_books.value.filter(book => style?.books.includes(book.id))
})


// The two testament columns, leaving out one with nothing to offer (an illustrated style may
// cover only one testament)
const groups = computed(() => [
    {label: t("common.old_testament"), books: books.value.filter(book => book.ot)},
    {label: t("common.new_testament"), books: books.value.filter(book => book.nt)},
].filter(group => group.books.length))


// Whether the user has selected every book of the Bible
const whole_bible = computed(() => {
    return !illustrated.value && all_books.value.length > 0
        && draft.books.length >= all_books.value.length
})


// Hint passed to <NewDesignPassages> for the "specify exact passages" input
const passages_hint = computed(() => t('wizard.passages.hint'))


// Toggle a single book in/out of the selection
const toggle = (id:string) => {
    const index = draft.books.indexOf(id)
    if (index === -1){
        draft.books.push(id)
    } else {
        draft.books.splice(index, 1)
    }
}


// Select every book of a testament (keeping any existing selections from the other)
const select_all = (group:{books:GetBooksItem[]}) => {
    for (const book of group.books){
        if (!draft.books.includes(book.id)){
            draft.books.push(book.id)
        }
    }
}


// Deselect every book of a testament
const select_none = (group:{books:GetBooksItem[]}) => {
    const ids = new Set(group.books.map(book => book.id))
    draft.books.splice(0, draft.books.length, ...draft.books.filter(id => !ids.has(id)))
}


</script>


<style lang='sss' scoped>

.testaments
    display: grid
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)
    gap: 16px
    align-items: start

    .head
        display: flex
        flex-direction: row
        flex-wrap: wrap
        align-items: center
        margin-bottom: 8px

        .bulk
            display: flex
            gap: 4px
            margin-left: 12px

@media (max-width: 900px)
    .testaments
        gap: 0
        .v-list-item
            padding-left: 6px
            padding-right: 6px

.mode_switch
    display: flex
    align-items: center
    justify-content: space-between
    gap: 8px
    margin-bottom: 12px

    p
        margin: 0

</style>
