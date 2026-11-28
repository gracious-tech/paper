<template lang='pug'>

//- Passage image field: upload an image, pick one from the image collection, or take the
//- collection's suggestion for the passage, shown as a thumbnail with a clear button once set —
//- mirrors IconField.vue's compact trigger+thumbnail pattern. The label sits beside the buttons,
//- or above them while a suggestion is offered, so the suggestion fits in their row
div.image-field(:class='{stacked: !image && suggestion}')
    label.image-label {{$t("common.image")}}
    div.image-body
        div.image-row
            template(v-if='image')
                img.thumb(:src='image.preview_url ?? image.url ?? ""' alt='')
                span(v-if='status_text' class='text-body-small text-medium-emphasis') {{ status_text }}
                //- Swap for another picture from the collection, starting from this one
                button.pick-btn(type='button' @click='chooser_open = true')
                    AppIcon(name='photo_library')
                    span {{$t("editor.image.bible_images")}}
                v-btn(icon variant='text' size='small' :aria-label='$t("editor.image.remove")'
                    @click='clear')
                    AppIcon(name='close')
            template(v-else)
                label.pick-btn(:class='{uploading}')
                    AppIcon(name='upload')
                    span {{ uploading ? $t("editor.image.uploading") : $t("common.upload") }}
                    input(type='file' accept='image/jpeg,image/png,image/webp' class='d-none'
                        :disabled='uploading' @change='on_file_select')
                //- Browse the image collection, starting from the passage's pictures
                button.pick-btn(type='button' @click='chooser_open = true')
                    AppIcon(name='photo_library')
                    span {{$t("editor.image.bible_images")}}
                //- The image collection's picture for this passage, offered only when there is one
                button.pick-btn.suggest-btn(v-if='suggestion' type='button' @click='use_suggestion')
                    img.suggest-thumb(:src='suggestion.thumb' alt='')
                    span {{$t("editor.image.suggested")}}
        p(v-if='error' class='hint text-error') {{ error }}
    DialogImageChooser(v-model='chooser_open' :reference='reference' :current='current_choice'
        :busy='choosing' @choose='use_chosen')

</template>


<script lang='ts' setup>

import {computed, ref, watch} from 'vue'
import {useI18n} from '@/services/i18n'

import {blue} from '@/services/state'
import {upload_passage_image} from '@/services/content_images'
import {current_design_id} from '@/services/designs'
import {request_reconcile} from '@/services/design_assets'
import {collection_image_id, fetch_collection_image, fetch_suggested_image}
    from '@/services/stories'
import {report_error} from '@/services/errors'
import AppIcon from '@/comp/global/AppIcon.vue'
import DialogImageChooser from '@/comp/dialogs/DialogImageChooser.vue'

import type {ContentPassageImage} from '@/services/types'
import type {CollectionImageId, SectionReference, SuggestedImage} from '@/services/stories'


// Two-way binding: the chosen image config (null = none)
const image = defineModel<ContentPassageImage|null>('image', {required: true})

// The passage the image is for, if any, so the image collection's picture for it can be offered
const props = defineProps<{reference?:SectionReference|null}>()

const {t} = useI18n()


// The image collection's picture for the passage, preferring collections the design's pictures
// already come from (see fetch_suggested_image). Refetched as the reference changes; a fetch
// overtaken by a newer one is dropped, and a failure just offers nothing
const suggestion = ref<SuggestedImage|null>(null)
let suggestion_request = 0
// Watched by value, since a parent may build the reference afresh on every render
const reference_key = computed(() => {
    const reference = props.reference
    return reference?.book ? [reference.book, reference.start_chapter, reference.start_verse,
        reference.end_chapter, reference.end_verse].join(' ') : null
})
watch(reference_key, async () => {
    const request = ++suggestion_request
    suggestion.value = null
    const reference = props.reference
    if (!reference?.book){
        return
    }
    try {
        const found = await fetch_suggested_image(reference, blue)
        if (request === suggestion_request){
            suggestion.value = found
        }
    } catch (err){
        // A suggestion is only a nicety, so a collection that can't be reached (offline, say:
        // fetch() rejects with a TypeError) just goes without one. A bad response still reports
        if (!(err instanceof TypeError)){
            report_error('silent', err, {context: {stage: 'image_suggestion'}})
        }
    }
}, {immediate: true})


// Use the suggested picture as the image
function use_suggestion():void {
    if (suggestion.value){
        image.value = {...suggestion.value.image}
    }
}


const uploading = ref(false)
const error = ref('')


// Short label beside the thumbnail, so it's clear where the current image came from: the
// collection's name for one of its pictures (the only images given by URL)
const status_text = computed(() => {
    if (image.value?.credit){
        return image.value.credit.attribution
    }
    return image.value?.source === 'upload' ? t("editor.image.uploaded") : ''
})


// Whether the image collection's chooser is open, and whether a picture chosen in it is being
// fetched
const chooser_open = ref(false)
const choosing = ref(false)

// The collection picture in use, for the chooser to start from. A painted or torn picture's url
// is its masked copy, so it's read from the original
const current_choice = computed(() =>
    collection_image_id(image.value?.original?.url ?? image.value?.url))


// Use the picture chosen in the chooser, credited, closing it once it's set
async function use_chosen(choice:CollectionImageId):Promise<void> {
    choosing.value = true
    try {
        const previous = image.value?.path ?? null
        image.value = await fetch_collection_image(choice)
        error.value = ''
        release_previous(previous)
        chooser_open.value = false
    } catch (err){
        report_error('silent', err, {context: {stage: 'image_chooser'}})
        error.value = t("editor.image.collection_failed")
        chooser_open.value = false
    } finally {
        choosing.value = false
    }
}


// Read the chosen file and upload it, replacing the model with the resulting image config
async function on_file_select(event:Event):Promise<void> {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file){
        return
    }
    uploading.value = true
    error.value = ''
    try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const previous = image.value?.path ?? null
        image.value = await upload_passage_image(current_design_id.value!, bytes, file.type)
        release_previous(previous)
    } catch (err){
        console.error(err)
        error.value = t("editor.image.upload_failed")
    } finally {
        uploading.value = false
    }
}


// Whatever upload this field was showing is now unreferenced as far as this design knows, so
// ask the server to check. It re-reads the design (seeing co-editors' changes this client may
// not have yet) before removing anything — see request_reconcile
function release_previous(previous:string|null):void {
    if (previous && current_design_id.value){
        request_reconcile(current_design_id.value)
    }
}


// Clear the current image, back to the source buttons
function clear():void {
    const previous = image.value?.path ?? null
    image.value = null
    release_previous(previous)
}

</script>


<style lang='sss' scoped>

.image-field
    display: flex
    align-items: center
    gap: 12px
    margin: 6px 0

    &.stacked
        flex-direction: column
        align-items: flex-start
        gap: 6px

        .image-body
            width: 100%

    .image-label
        flex-shrink: 0
        font-size: 0.75rem
        font-weight: 600

    .image-body
        flex-grow: 1

    .image-row
        display: flex
        flex-wrap: wrap
        align-items: center
        gap: 8px

        .thumb
            width: 40px
            height: 40px
            object-fit: cover
            border-radius: 4px

    .pick-btn
        display: flex
        align-items: center
        gap: 6px
        padding: 6px 12px
        color: inherit
        border: 1px dashed rgb(var(--v-theme-on-surface), 0.3)
        border-radius: 6px
        cursor: pointer
        font-size: 0.8rem

        &:hover
            background: rgb(var(--v-theme-on-surface), 0.06)

        &.uploading
            opacity: 0.6
            cursor: default

        // The suggestion's thumbnail fills the button's start edge, the label padded after it
        &.suggest-btn
            padding: 0 12px 0 0
            gap: 10px
            overflow: hidden

            .suggest-thumb
                width: 40px
                height: 40px
                object-fit: cover

</style>
