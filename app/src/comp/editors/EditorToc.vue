<template lang='pug'>

v-card-title(class='d-flex justify-space-between align-center')
    | {{$t("editor.toc.edit")}}
    v-btn(@click='done' size='large' variant='text' color='secondary') {{$t("common.done")}}

v-divider

v-card-text(class='overflow-y-auto')
    div(class='mb-6 d-flex align-center ga-2')
        v-text-field(v-model='title_display' variant='underlined' :label='$t("common.title")'
            :disabled='title_auto' :placeholder='title_auto ? auto_title : undefined'
            persistent-placeholder)
        v-checkbox(v-model='title_auto' :label='$t("editor.passage.title_auto")'
            hide-details density='compact' class='flex-shrink-0')
    div(class='mb-4 d-flex align-center flex-wrap ga-3')
        span {{$t("editor.toc.label")}}
        v-btn-toggle(v-model='item.label' mandatory density='compact' variant='outlined')
            v-btn(value='title' size='small') {{$t("editor.toc.label_title")}}
            v-btn(value='reference' size='small') {{$t("editor.toc.label_reference")}}
    v-checkbox(v-model='item.passages' :label='$t("editor.toc.passages_default")' hide-details
        density='compact')
    h2(class='mt-6') {{$t("editor.toc.include")}}
    //- Every line it could list, ticked where it does: unticking or ticking one overrides what
    //- it would do by default. A listed title page can also be switched between a group heading
    //- and a numbered line
    div(v-for='line of lines' :key='line.id' class='d-flex align-center ga-2')
        v-checkbox(:model-value='line.listed' @update:model-value='value => set_listed(line, !!value)'
            hide-details density='compact' :class='{group: line.group}')
            template(#label)
                span {{ line.text }}
        v-btn-toggle(v-if='line.type === "title" && line.listed' :model-value='line.group'
            @update:model-value='value => set_group(line, !!value)' mandatory size='small'
            variant='outlined' class='flex-shrink-0')
            v-btn(:value='true') {{$t("editor.toc.group")}}
            v-btn(:value='false') {{$t("editor.toc.entry")}}

</template>


<script lang='ts' setup>

import {ref, computed, watch} from 'vue'
import {doc_language, doc_translator, toc_candidates} from 'paper-bible-typst'

import {blue, state} from '@/services/state'
import {content} from '@/services/content'
import {reference_label} from '@/services/blueprints'

import type {TocCandidate} from 'paper-bible-typst'
import type {ContentToc} from '@/services/types'


const props = defineProps<{item:ContentToc}>()


// The "Auto" checkbox: while ticked the title stays null and prints the book language's
// "Contents"; unticking reveals the last custom text typed, kept here so toggling never loses it
const title_auto = ref(props.item.title === null)
const custom_title = ref(props.item.title ?? '')

// What the auto title prints, shown as the field's placeholder
const auto_title = computed(() =>
    doc_translator(doc_language(blue, content.translations))('doc.contents'))

// Blank while auto (so the placeholder shows through), else the custom text
const title_display = computed({
    get: () => title_auto.value ? '' : custom_title.value,
    set: (value:string) => {
        custom_title.value = value
    },
})

// Write the title back to the item as it's edited
watch([title_auto, custom_title], () => {
    props.item.title = title_auto.value ? null : custom_title.value
})


// Every line the contents page could list, as the render works them out
const lines = computed(() => toc_candidates(blue.content, props.item,
    ref => reference_label(ref, blue.bibles[0])))


// Tick or untick a line, an override kept only while it differs from the default
const set_listed = (line:TocCandidate, listed:boolean) => {
    if (listed === line.default_listed){
        delete props.item.include[line.id]
    } else {
        props.item.include[line.id] = listed
    }
}


// Make a title page's line a group heading or a numbered line, an override kept only while it
// differs from the default
const set_group = (line:TocCandidate, group:boolean) => {
    if (group === line.default_group){
        delete props.item.group[line.id]
    } else {
        props.item.group[line.id] = group
    }
}


// Close the editor (edits are already applied)
const done = () => {
    state.editor = null
}

</script>


<style lang='sss' scoped>

.v-card-text
    padding-bottom: 30vh

h2
    font-size: 18px
    margin-bottom: 8px

.group :deep(label)
    font-weight: bold
</style>
