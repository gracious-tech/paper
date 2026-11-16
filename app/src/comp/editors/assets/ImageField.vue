<template lang='pug'>

//- Passage image field: choose an external URL or upload an image, shown as a thumbnail with a
//- clear button once set — mirrors IconField.vue's compact trigger+thumbnail pattern
div.image-field
    label.image-label {{$t("common.image")}}
    div.image-body
        div.image-row
            template(v-if='image')
                img.thumb(:src='image.preview_url ?? image.url ?? ""' alt='')
                span(class='text-body-small text-medium-emphasis') {{ status_text }}
                v-btn(icon variant='text' size='small' :aria-label='$t("editor.image.remove")'
                    @click='clear')
                    AppIcon(name='close')
            template(v-else)
                v-btn-toggle(v-model='mode' mandatory density='compact' variant='outlined')
                    v-btn(value='upload' size='small') {{$t("common.upload")}}
                    v-btn(value='url' size='small') {{$t("editor.image.url")}}
                label.upload-btn(v-if='mode === "upload"' :class='{uploading}')
                    AppIcon(name='upload')
                    span {{ uploading ? $t("editor.image.uploading") : $t("editor.image.choose_file") }}
                    input(type='file' accept='image/jpeg,image/png,image/webp' class='d-none'
                        :disabled='uploading' @change='on_file_select')
                v-text-field(v-else-if='mode === "url"' v-model='url_input'
                    :label='$t("editor.image.url_label")' hide-details density='compact'
                    @keyup.enter='apply_url' @blur='apply_url')
        p(v-if='error' class='hint text-error') {{ error }}

</template>


<script lang='ts' setup>

import {computed, ref} from 'vue'
import {useI18n} from '@/services/i18n'

import {upload_passage_image} from '@/services/content_images'
import {current_design_id} from '@/services/designs'
import {request_reconcile} from '@/services/design_assets'
import {collection_image} from '@/services/stories'
import {report_error} from '@/services/errors'
import AppIcon from '@/comp/global/AppIcon.vue'

import type {ContentPassageImage} from '@/services/types'


// Two-way binding: the chosen image config (null = none)
const image = defineModel<ContentPassageImage|null>('image', {required: true})

const {t} = useI18n()


// Source picker (only shown while no image is set yet)
const mode = ref<'upload'|'url'>(image.value?.source ?? 'upload')
const url_input = ref(image.value?.source === 'url' ? (image.value.url ?? '') : '')
const uploading = ref(false)
const error = ref('')


// Short label under the thumbnail, so it's clear where the current image came from
const status_text = computed(() => {
    return image.value?.source === 'url' ? t("editor.image.from_url") : t("editor.image.uploaded")
})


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


// Commit the typed URL as the image config (empty = no image). A URL into the image collection
// is upgraded once that's known (see use_collection_copies)
function apply_url():void {
    const url = url_input.value.trim()
    const previous = image.value?.path ?? null
    image.value = url ? {source: 'url', url, path: null, hash: null, original: null} : null
    release_previous(previous)
    if (url){
        void use_collection_copies(url)
    }
}


// Point an image at this URL's collection copies (the full-size one for the book, the smaller
// one for previews) with the collection's credit, whichever variant was pasted, unless it was
// replaced meanwhile
async function use_collection_copies(url:string):Promise<void> {
    try {
        const found = await collection_image(url)
        if (found && image.value?.source === 'url' && image.value.url === url){
            image.value = {...image.value, ...found}
        }
    } catch (err){
        report_error('silent', err, {context: {stage: 'image_credit'}})
    }
}


// Clear the current image and reset back to the picker
function clear():void {
    const previous = image.value?.path ?? null
    image.value = null
    url_input.value = ''
    mode.value = 'upload'
    release_previous(previous)
}

</script>


<style lang='sss' scoped>

.image-field
    display: flex
    align-items: center
    gap: 12px
    margin: 6px 0

    .image-label
        flex-shrink: 0
        font-size: 0.75rem
        font-weight: 600

    .image-body
        flex-grow: 1

    .image-row
        display: flex
        align-items: center
        gap: 8px

        .thumb
            width: 40px
            height: 40px
            object-fit: cover
            border-radius: 4px

    .upload-btn
        display: flex
        align-items: center
        gap: 6px
        padding: 6px 12px
        border: 1px dashed rgb(var(--v-theme-on-surface), 0.3)
        border-radius: 6px
        cursor: pointer
        font-size: 0.8rem

        &:hover
            background: rgb(var(--v-theme-on-surface), 0.06)

        &.uploading
            opacity: 0.6
            cursor: default

</style>
