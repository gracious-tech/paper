
<template lang='pug'>

v-dialog(v-model='open' max-width='780' scrollable :fullscreen='is_mobile')
    v-card
        v-card-title(class='px-6 pt-4 text-center') {{ $t("options.paper.choose_service") }}
        v-card-text(class='px-6 pt-2')
            section(v-for='section of sections' :key='section.title ?? ""')
                h3(v-if='section.title' class='text-primary') {{ section.title }}
                //- Only a choice can be changed, not undone, but there may be none to begin with
                v-tabs(v-if='section.tabs.length' v-model='country' mandatory hide-slider
                        density='compact' class='mb-3')
                    v-tab(v-for='tab of section.tabs' :key='tab.title ?? ""' :value='tab.country'
                            :variant='tab.country === country ? "flat" : "tonal"' color='primary'
                            class='me-2')
                        | {{ tab.title }}
                div.option(v-for='option of section.options' :key='option.id'
                        :class='{selected: option.id === blue.service_id}')
                    //- Picture, bindings, then the rest, as the bindings say most about a service.
                    //- The name comes before the bindings in the page, for screen readers
                    div.summary(:class='{unbound: !option.bindings.length}')
                        img(v-if='option.image' :src='option.image' alt='' :class='{logo: option.logo}'
                            :style='option.background ? {backgroundColor: option.background} : undefined')
                        div.no_image(v-else)
                            AppIcon(:name='option.id === "custom" ? "straighten" : "menu_book"')
                        div.text
                            strong(:id='`service_name_${option.id}`') {{ option.name }}
                            span.recommended(v-if='option.recommended') {{ $t("options.paper.service_recommended") }}
                            div {{ option.description }}
                            div.facts(v-if='option.facts.length') {{ option.facts.join(" · ") }}
                            div.note(v-if='notes[option.id]')
                                AppIcon(name='info')
                                | {{ notes[option.id] }}
                        div.bindings(v-if='option.bindings.length')
                            v-chip(v-for='binding of option.bindings' :key='binding' size='small'
                                variant='tonal' label) {{ binding }}
                    //- Only the buttons act, so the website can be visited without choosing it. Each
                    //- is named with its service ("Select Lulu") for screen readers
                    div.actions
                        v-btn(v-if='option.website' :href='option.website' target='_blank'
                                variant='text' size='small')
                            | {{ $t("options.paper.service_website") }}
                            template(#append)
                                AppIcon(name='open_in_new' class='small_icon')
                        v-spacer
                        v-btn(v-if='option.id === blue.service_id' variant='tonal' size='small'
                                color='secondary' @click='open = false' :id='`service_btn_${option.id}`'
                                :aria-labelledby='`service_btn_${option.id} service_name_${option.id}`')
                            template(#prepend)
                                AppIcon(name='check' class='small_icon')
                            | {{ $t("options.paper.service_selected") }}
                        v-btn(v-else @click='choose(option.id)' variant='flat' size='small'
                                color='primary' :id='`service_btn_${option.id}`'
                                :aria-labelledby='`service_btn_${option.id} service_name_${option.id}`')
                            | {{ $t("options.paper.service_select") }}
        v-card-actions(class='px-6 pb-4')
            v-spacer
            v-btn(@click='open = false' variant='tonal') {{ $t("common.close") }}

</template>


<script lang='ts' setup>

// Chooses the open design's printing service: what each makes, what it's good for, and what
// moving this design to it would change

import {computed, ref, watch} from 'vue'

import {useI18n} from '@/services/i18n'
import {blue, estimated_pages} from '@/services/state'
import {use_is_mobile} from '@/services/display'
import {apply_service, service_groups, service_note, starting_country}
    from '@/services/printing_services'


const open = defineModel<boolean>({required: true})

const {t, locale} = useI18n()


// Fullscreen on mobile (a long list of cards)
const is_mobile = use_is_mobile()


// The service-less modes, then services grouped by where they print
const groups = computed(() => service_groups(t, locale.value))


// The country whose services are shown, chosen afresh each time the dialog opens
const country = ref<string|null>(null)
watch(open, () => {
    if (open.value){
        country.value = starting_country(blue.service_id)
    }
}, {immediate: true})


// The groups as headed sections, those for one country sharing a section with a tab for each, as
// they're no use to anyone living elsewhere
const sections = computed(() => {
    const local = groups.value.filter(group => group.country)
    return [
        ...groups.value.filter(group => !group.country).map(group => ({...group, tabs: []})),
        {
            title: t("options.paper.services_local"),
            tabs: local,
            options: local.find(group => group.country === country.value)?.options ?? [],
        },
    ]
})


// What to know before moving this design to each service, by service id
const notes = computed(() => Object.fromEntries(groups.value.flatMap(group => group.options)
    .map(option => [option.id, service_note(blue, option.id, estimated_pages.value, t)])))


// Move the design to a service and close
function choose(service_id:string):void{
    apply_service(blue, service_id, estimated_pages.value)
    open.value = false
}

</script>


<style lang='sss' scoped>

// Bigger than anything in the cards, so each kind of service is easy to spot while scrolling
h3
    margin: 36px 0 12px 0
    padding-bottom: 6px
    border-bottom: 2px solid rgb(var(--v-theme-primary))
    font-size: 1.35rem
    font-weight: 700
    line-height: 1.3

.option
    position: relative
    padding: 12px
    margin-bottom: 10px
    border: 1px solid rgba(var(--v-border-color), 0.3)
    border-radius: 8px

    &.selected
        border-color: rgb(var(--v-theme-secondary))
        background-color: rgba(var(--v-theme-secondary), 0.08)

    .summary
        display: grid
        grid-template-columns: 120px 140px 1fr
        grid-template-areas: 'image bindings text'
        gap: 16px
        align-items: start

        // The service-less modes have no bindings to list, so their text takes that column too
        &.unbound
            grid-template-areas: 'image text text'

    img, .no_image
        grid-area: image
        width: 120px
        height: 80px
        border-radius: 4px

    img
        object-fit: cover

        // Shown whole on white (unless it has a colour of its own), as a logo is meant to be seen,
        // rather than cropped like a photo
        &.logo
            object-fit: contain
            padding: 12px
            background-color: white
            border: 1px solid rgba(var(--v-border-color), 0.12)

    .no_image
        display: flex
        align-items: center
        justify-content: center
        color: rgb(var(--v-theme-primary))
        background-color: rgba(var(--v-theme-primary), 0.08)

        .icon
            width: 48px
            height: 48px

    .text
        grid-area: text
        font-size: 0.875rem

    // A tab in the card's top corner, over its border
    .recommended
        position: absolute
        top: -1px
        inset-inline-end: -1px
        padding: 2px 10px
        border-start-end-radius: 8px
        border-end-start-radius: 8px
        font-size: 0.7rem
        font-weight: 500
        color: rgb(var(--v-theme-on-secondary))
        background-color: rgb(var(--v-theme-secondary))

    .bindings
        grid-area: bindings
        display: flex
        flex-direction: column
        align-items: flex-start
        gap: 6px

    .facts
        margin-top: 6px
        font-size: 0.8rem
        opacity: 0.7

    .note
        display: flex
        align-items: center
        gap: 6px
        margin-top: 4px
        font-size: 0.8rem
        font-weight: 500

        .icon
            flex: 0 0 18px
            height: 18px

    .actions
        display: flex
        align-items: center
        gap: 8px
        margin-top: 8px

    .small_icon
        width: 18px
        height: 18px

// Too narrow for three columns: the bindings go in a row beneath
@media (max-width: 600px)
    .option
        .summary
            grid-template-columns: 72px 1fr
            grid-template-areas: 'image text' 'bindings bindings'
            gap: 12px

            &.unbound
                grid-template-areas: 'image text'

        img, .no_image
            width: 72px
            height: 72px

        .bindings
            flex-direction: row
            flex-wrap: wrap

</style>
