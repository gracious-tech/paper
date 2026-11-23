
<template lang='pug'>

div
    p(class='mb-3 text-body-medium text-medium-emphasis') {{ $t("wizard.type.question") }}
    div.grid
        template(v-for='item of types' :key='item.id')
            //- An illustrated Bible also needs a picture style, so its card opens a row of
            //- style cards beneath it rather than choosing the type straight away
            NewDesignCard(v-if='item.id === "illustrated"' :image='illustrated_image'
                :label='item.label'
                :subtitle='expanded ? $t("wizard.type.illustrated_pick") : item.subtitle'
                :selected='draft.type === item.id' :tint='item.tint' :class='{dimmed: expanded}'
                @select='expanded = !expanded')
            NewDesignCard(v-else :image='item.image' :label='item.label'
                :subtitle='item.subtitle' :selected='draft.type === item.id' :tint='item.tint'
                @select='select(item.id)')

        //- The picture styles, a card each, across the whole width under the type cards
        div.styles(v-if='expanded' ref='styles_el')
            v-progress-circular(v-if='styles_loading' indeterminate color='secondary')
            p(v-else-if='styles_failed' class='text-body-small text-error')
                | {{ $t("wizard.type.illustrated_failed") }}
            template(v-else)
                v-card.style(v-for='style of styles' :key='style.id' variant='outlined'
                        :class='{selected: is_chosen(style)}' @click='select_style(style)')
                    picture
                        source(:srcset='style.sample.thumb' type='image/avif')
                        img(:src='style.sample.fallback' alt='')
                    div.text
                        strong {{ style.title }}
                        div.subtitle
                            | {{ count_phrase(t, 'wizard.type.style_books', style.books.length) }}

</template>


<script lang='ts' setup>

import {computed, nextTick, onMounted, ref, watch} from 'vue'
import {useI18n, count_phrase} from '@/services/i18n'

import {TYPE_PRESETS, type_preset_image, wizard_type_label, follow_type_bible}
    from '@/services/new_design'
import {fetch_illustration_styles} from '@/services/stories'
import {report_error} from '@/services/errors'
import NewDesignCard from '@/comp/dialogs/assets/NewDesignCard.vue'

import type {NewDesignDraft, NewDesignType} from '@/services/new_design'
import type {IllustrationStyle} from '@/services/stories'


// Wizard step 1: pick the type of Bible (each maps to a preset diff over the blank defaults),
// and for an illustrated Bible the picture style it's illustrated in
const props = defineProps<{draft:NewDesignDraft}>()
const draft = props.draft
const emit = defineEmits<{select:[]}>()

const {t, locale} = useI18n()


// Whether the illustrated card is showing its picture styles (from the start once it's chosen)
const expanded = ref(draft.type === 'illustrated')


// The picture styles on offer, from the image collection
const styles = ref<IllustrationStyle[]>([])
const styles_loading = ref(false)
const styles_failed = ref(false)


// Load the picture styles. Loaded ahead on opening the step, for the card's picture, but a
// failure only matters to someone who wants an illustrated Bible, so it's reported (after one
// more try) only once its card is opened
const load_styles = async (report:boolean) => {
    styles_loading.value = true
    styles_failed.value = false
    try {
        styles.value = await fetch_illustration_styles()
    } catch (error){
        styles_failed.value = true
        if (report){
            report_error('silent', error, {context: {stage: 'new_design_styles'}})
        }
    } finally {
        styles_loading.value = false
    }
}
onMounted(() => load_styles(expanded.value))


// Bring the style cards into view as they open (they sit under the last row of types), retrying
// a load that failed ahead of time
const styles_el = ref<HTMLElement|null>(null)
watch(expanded, async is_expanded => {
    if (!is_expanded){
        return
    }
    if (styles_failed.value){
        void load_styles(true)
    }
    await nextTick()
    styles_el.value?.scrollIntoView({behavior: 'smooth', block: 'nearest'})
})


// The illustrated card's picture: the first style's sample, as a JPEG since any browser can show
// one (the style buttons offer the smaller AVIF to those that can)
const illustrated_image = computed(() => styles.value[0]?.sample.fallback)


// Set the chosen type and always notify the parent, even if re-selecting the same type
// (the parent auto-advances on this event rather than on a `draft.type` value change, since
// picking the same type twice in a row wouldn't otherwise trigger a watcher). A different type
// is offered different cover styles, so its cover is chosen again, and may start in a different
// translation (see follow_type_bible). The step stays mounted while
// the wizard moves on, so the illustrated card's style cards are closed here when another type is
// chosen, rather than still showing on coming back
const select = (id:NewDesignType) => {
    if (draft.type !== id){
        draft.cover = null
        follow_type_bible(draft, id)
    }
    draft.type = id
    expanded.value = id === 'illustrated'
    emit('select')
}


// Whether a style is the draft's current choice
const is_chosen = (style:IllustrationStyle):boolean => {
    return draft.type === 'illustrated' && draft.illustration_style === style.id
}


// Choose an illustrated Bible in the given style, dropping any chosen books it doesn't
// illustrate (they'd have no sections to build from), then move on as select() does
const select_style = (style:IllustrationStyle) => {
    draft.illustration_style = style.id
    draft.books.splice(0, draft.books.length,
        ...draft.books.filter(book => style.books.includes(book)))
    select('illustrated')
}


// Labels/subtitles per type (shared with the simple-mode summary row), joined with each
// preset's picture for the current locale. Picture designs are tinted apart from text ones
const types = computed(() => TYPE_PRESETS.map(preset => ({
    id: preset.id,
    image: type_preset_image(preset.image, locale.value),
    tint: ['picture_story', 'illustrated'].includes(preset.id)
        ? 'yellow' as const : 'blue' as const,
    ...wizard_type_label(preset.id, t),
})))


</script>


<style lang='sss' scoped>

.grid
    display: grid
    grid-template-columns: 1fr 1fr
    gap: 12px

// The illustrated card steps back while its style cards are showing, since one of those is the
// actual choice (it stays clickable, to close them again)
.dimmed
    filter: brightness(0.6)
    transition: filter 0.2s

// The picture styles: as many cards per row as fit, centred under the type cards
.styles
    grid-column: 1 / -1
    display: grid
    grid-template-columns: repeat(auto-fit, minmax(200px, 260px))
    justify-content: center
    gap: 12px

    .style
        cursor: pointer

        &.selected
            border-color: rgb(var(--v-theme-secondary))
            background-color: rgba(var(--v-theme-secondary), 0.08)

        img
            display: block
            width: 100%
            aspect-ratio: 4 / 3
            object-fit: cover

        .text
            padding: 6px 10px 8px 10px
            background-color: #fdf6d8

            strong
                display: block
                font-size: 0.85rem
                white-space: nowrap
                overflow: hidden
                text-overflow: ellipsis

            .subtitle
                font-size: 0.75rem
                opacity: 0.7

</style>
