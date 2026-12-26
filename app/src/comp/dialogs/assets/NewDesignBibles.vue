
<template lang='pug'>

p(class='mb-3 text-body-medium text-medium-emphasis')
    | {{ $t("wizard.bibles.question") }}
//- Each chosen translation is a bordered field with a dropdown arrow, like a select, while the
//- empty second slot is a dashed "add" button instead, so the two don't read as one list
v-list.slots(bg-color='transparent')
    v-list-item.slot(@click='picking = 0' rounded='lg')
        v-list-item-title {{ primary_title }}
        v-list-item-subtitle.description(v-if='descriptions[0]') {{ descriptions[0] }}
        template(#append)
            //- With two translations either can be removed — removing the first promotes
            //- the second into its place
            v-btn(v-if='removable' icon variant='text' @click.stop='rm_bible(0)')
                app-icon(name='close')
            app-icon(name='expand_more')
    v-list-item.slot(@click='picking = 1' rounded='lg' :class='{empty: !draft.bibles[1]}'
            :base-color='draft.bibles[1] ? undefined : "primary"')
        template(v-if='!draft.bibles[1]' #prepend)
            app-icon(name='add')
        v-list-item-title {{ secondary_title }}
        v-list-item-subtitle.description(v-if='descriptions[1]') {{ descriptions[1] }}
        template(v-if='draft.bibles[1]' #append)
            v-btn(v-if='removable' icon variant='text' @click.stop='rm_bible(1)')
                app-icon(name='close')
            app-icon(name='expand_more')
p(v-if='duplicate' class='hint text-error')
    | {{$t("wizard.bibles.must_differ")}}
div(v-if='warnings.length' class='hint text-error')
    div(v-for='warning of warnings') {{ warning }}

//- The translation picker sits in its own dialog so switching wizard steps while it's open
//- can't leave the wizard (whose stepper header is always clickable) in a half-open state
v-dialog(:model-value='picking !== null' @update:model-value='picking = null'
        max-width='800' scrollable :fullscreen='is_mobile')
    v-card(v-if='picking !== null')
        BiblePicker(:model-value='draft.bibles[picking] ?? draft.bibles[0] ?? null'
                @update:model-value='select')
            template(#actions)
                v-btn(icon variant='text' @click='picking = null')
                    app-icon(name='close')

</template>


<script lang='ts' setup>

import {computed, ref, watch} from 'vue'
import {useI18n} from '@/services/i18n'

import {content, ensure_bible_books_loaded, ensure_bible_descriptions} from '@/services/content'
import {bible_description, has_bible_details} from '@/services/bible_details'
import {missing_book_warnings} from '@/services/blueprints'
import {use_is_mobile} from '@/services/display'
import BiblePicker from '@/comp/reuseable/BiblePicker.vue'

import {draft_uses_passages, wizard_default_bible} from '@/services/new_design'

import type {NewDesignDraft} from '@/services/new_design'


// Wizard step 3: choose one or two translations (a second sets them side by side, with smaller
// text and no footnotes whatever the type — see TWO_TRANSLATIONS in new_design.ts). The picker itself opens in
// its own dialog (see template)
const props = defineProps<{draft:NewDesignDraft}>()
const draft = props.draft

const {t} = useI18n()

// Fullscreen on mobile (scrollable picker)
const is_mobile = use_is_mobile()


// Default the primary slot to the user's usual translation for the type (see
// wizard_default_bible) on first reaching this step (rather than in get_default_draft(), so the
// step isn't marked complete until actually viewed)
if (!draft.bibles.length){
    draft.bibles.push(wizard_default_bible(draft.type))
}


// Auto-load book availability for each selected translation — `draft.bibles` isn't the open
// design's `blue.bibles`, so the app-wide watcher in watchers.ts never fetches it, and the
// missing-books warning below would otherwise stay empty forever. Descriptions likewise, for
// the same languages as BiblePicker
watch(() => draft.bibles, bibles => {
    for (const bible of bibles){
        void ensure_bible_books_loaded(bible)
        const language = bible.split('_')[0]!
        if (has_bible_details(language)){
            void ensure_bible_descriptions(language)
        }
    }
}, {deep: true, immediate: true})


// Which slot (0/1) is currently being picked, null when the picker dialog is closed
const picking = ref<number|null>(null)


// Display names for the two slots
const primary_title = computed(() => {
    const trans = content.translations[draft.bibles[0]!]!
    return trans.name_local || trans.name_english
})
const secondary_title = computed(() => {
    if (!draft.bibles[1]){
        return t("common.add_translation")
    }
    const trans = content.translations[draft.bibles[1]]!
    return trans.name_local || trans.name_english
})


// fetch.bible's description of each slot's translation (empty if none or not yet fetched)
const descriptions = computed(() => {
    return draft.bibles.map(id => {
        return bible_description(content.descriptions[id.split('_')[0]!]?.[id])
    })
})


// Whether both slots hold the same translation (blocks proceeding via step validation)
const duplicate = computed(() => {
    return !!draft.bibles[1] && draft.bibles[0] === draft.bibles[1]
})


// Whether a translation can be removed — only once a second one exists
const removable = computed(() => {
    return !!draft.bibles[1]
})


// Books referenced by whichever of the previous step's two modes is active
const referenced_books = computed(() => {
    if (!draft_uses_passages(draft)){
        return draft.books
    }
    return draft.passages
        .map(passage => passage.book)
        .filter((book):book is string => book !== null)
})


// Warn if either chosen translation doesn't include one of the referenced books
const warnings = computed(() => {
    return missing_book_warnings(referenced_books.value, draft.bibles, t)
})


// Methods

const select = (id:string) => {
    draft.bibles[picking.value!] = id
    picking.value = null
}

const rm_bible = (index:number) => {
    draft.bibles.splice(index, 1)
}


</script>


<style lang='sss' scoped>

.slots
    display: flex
    flex-direction: column
    gap: 12px

.slot
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity))
    padding-block: 10px
    &.empty
        border-style: dashed
        border-color: rgb(var(--v-theme-primary))

// Descriptions (up to 100 characters) wrap rather than being cut off at one line, as in
// BiblePicker
.v-list-item-subtitle.description
    -webkit-line-clamp: 3
    margin-top: 2px

</style>
