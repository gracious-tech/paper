<template lang='pug'>

v-dialog(:model-value='!!state.alert' max-width='420' @update:model-value='val => !val && dismiss()')
    //- Light red card for warnings (the binding page-limit explanation, or a version's compile
    //- failure with its own "Try again" + "Contact us"), a plain one for `info`
    v-card(v-if='state.alert' :class='{"bg-error-lighten-2": !state.alert.info}')
        v-card-text.message
            app-icon.message_icon(:name='state.alert.info ? "info" : "error"'
                :class='{info: state.alert.info}')
            span {{ state.alert.message }}
        v-card-actions
            v-spacer
            v-btn(v-if='state.alert.contact_url' :href='state.alert.contact_url' target='_blank'
                    variant='tonal' :color='button_color') {{$t("display.version.contact")}}
            v-btn(v-if='state.alert.action' @click='act' variant='tonal' :color='button_color')
                | {{ state.alert.action }}
            v-btn(@click='dismiss' variant='flat' :color='button_color')
                | {{$t("common.dismiss")}}

</template>


<script lang='ts' setup>

import {computed} from 'vue'

import {state} from '@/services/state'


// White buttons stand out on the red card, the app's own colour on the plain one
const button_color = computed(() => state.alert?.info ? 'primary' : 'white')

// Resolve the pending alert request as "action button clicked" and close the dialog
const act = () => {
    state.alert?.resolve(true)
    state.alert = null
}

// Resolve the pending alert request as plain dismissal (also covers backdrop/esc dismissal)
const dismiss = () => {
    state.alert?.resolve(false)
    state.alert = null
}

</script>


<style lang='sss' scoped>

// Icon sitting alongside the message, top-aligned so it stays with the first line of longer text
.message
    display: flex
    align-items: flex-start
    gap: 12px

.message_icon
    flex-shrink: 0
    height: 32px
    width: 32px
    color: rgb(var(--v-theme-error-darken-2))
    &.info
        color: rgb(var(--v-theme-primary))

</style>
