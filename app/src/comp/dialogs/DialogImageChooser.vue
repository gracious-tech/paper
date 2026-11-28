<template lang='pug'>

//- The image collection's chooser in a dialog, over everything (the cover editor included).
//- Full screen on a phone, where there's no room to spare around the pictures
v-dialog(v-model='open' :fullscreen='mobile' max-width='1100' :height='mobile ? undefined : "90vh"'
        :z-index='3100')
    v-card.chooser(class='d-flex flex-column')
        v-card-title(class='d-flex align-center')
            | {{ $t("dialog.image_chooser.title") }}
            v-spacer
            v-btn(icon variant='text' size='small' :aria-label='$t("common.close")'
                    @click='open = false')
                AppIcon(name='close')
        div.frame_wrap
            //- Keyed by attempt, so Retry loads the chooser afresh
            iframe(v-if='open' ref='frame' :key='attempt' :src='src'
                :title='$t("dialog.image_chooser.title")')
            //- Hides the chooser until it's ready, and while the parent fetches the chosen image
            div.overlay(v-if='!ready || busy' :role='failed ? "alert" : "status"')
                template(v-if='failed')
                    div {{ $t("dialog.image_chooser.load_failed") }}
                    v-btn(@click='retry' color='primary' variant='flat') {{ $t("common.try_again") }}
                v-progress-circular(v-else indeterminate color='primary')

</template>


<script lang='ts' setup>

import {computed, ref, watch, onUnmounted} from 'vue'
import {useDisplay} from 'vuetify'
import {useI18n} from '@/services/i18n'

import AppIcon from '@/comp/global/AppIcon.vue'
import {hidden_image_tags} from '@/services/images_of_god'
import {IMAGE_CHOOSER_ORIGIN, image_chooser_src, image_chooser_config, is_chooser_ready,
    read_chooser_choice} from '@/services/image_chooser'

import type {CollectionImageId, SectionReference} from '@/services/stories'


// Whether the dialog is open
const open = defineModel<boolean>({required: true})

const props = defineProps<{
    // The passage the image is for, so its pictures are shown first
    reference?:SectionReference|null|undefined
    // The collection image in use now, highlighted and shown first
    current?:CollectionImageId|null
    // Covers the chooser with a spinner while the parent deals with a choice
    busy?:boolean
}>()

const emit = defineEmits<{
    // The user picked an image (the dialog stays open for the parent to close)
    choose:[image:CollectionImageId]
}>()

const {locale} = useI18n()
const {smAndDown: mobile} = useDisplay()


// The chooser iframe, while open
const frame = ref<HTMLIFrameElement|null>(null)

// Whether this load's chooser has said it's ready (and been sent its config)
const ready = ref(false)

// Whether the chooser never said it was ready (offline, or not deployed)
const failed = ref(false)

// Which load of the chooser this is, bumped by Retry to remount the iframe
const attempt = ref(0)

// Longest wait for the chooser to say it's ready, before offering Retry
const READY_TIMEOUT_MS = 20 * 1000
let ready_timer:ReturnType<typeof setTimeout>|undefined

// The chooser's address, in the UI's language, leaving out any images the user hides
const src = computed(() => image_chooser_src(locale.value, hidden_image_tags()))


// Start a fresh load: not ready until it says so, and failed if it never does
const start_load = ():void => {
    clearTimeout(ready_timer)
    ready.value = false
    failed.value = false
    ready_timer = setTimeout(() => { failed.value = true }, READY_TIMEOUT_MS)
}


// Load the chooser again after it failed to arrive
const retry = ():void => {
    attempt.value += 1
    start_load()
}


// Handle the chooser's messages — only from its origin AND this dialog's own iframe, since any
// frame could post a choice
const on_message = (event:MessageEvent):void => {
    const frame_window = frame.value?.contentWindow
    if (event.origin !== IMAGE_CHOOSER_ORIGIN || !frame_window || event.source !== frame_window){
        return
    }
    if (is_chooser_ready(event.data)){
        clearTimeout(ready_timer)
        failed.value = false
        ready.value = true
        frame_window.postMessage(image_chooser_config(props.reference, props.current ?? null),
            IMAGE_CHOOSER_ORIGIN)
        return
    }
    const choice = read_chooser_choice(event.data)
    if (choice && !props.busy){
        emit('choose', choice)
    }
}


// Listen only while open, with a fresh handshake each time
watch(open, is_open => {
    if (is_open){
        start_load()
        window.addEventListener('message', on_message)
    } else {
        clearTimeout(ready_timer)
        window.removeEventListener('message', on_message)
    }
}, {immediate: true})

onUnmounted(() => {
    clearTimeout(ready_timer)
    window.removeEventListener('message', on_message)
})

</script>


<style lang='sss' scoped>

.chooser
    height: 100%

    // The iframe fills what's left under the title, with the overlay laid exactly over it
    .frame_wrap
        position: relative
        flex-grow: 1
        min-height: 0

        iframe
            display: block
            width: 100%
            height: 100%
            border: none

        .overlay
            position: absolute
            inset: 0
            display: flex
            flex-direction: column
            align-items: center
            justify-content: center
            gap: 16px
            padding: 24px
            text-align: center
            background-color: rgb(var(--v-theme-surface))

</style>
