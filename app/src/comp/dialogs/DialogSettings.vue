
<template lang='pug'>

v-dialog(v-model='state.settings' max-width='520' scrollable)
    v-card
        v-card-title {{ $t("app.settings") }}
        v-card-text(class='px-0 pb-0 flex-0-0')
            v-list
                v-list-item(@click='state.language = true')
                    template(#prepend)
                        AppIcon(name='translate')
                    v-list-item-title {{ $t("app.language") }}
                    v-list-item-subtitle {{ LOCALES[locale]?.name }}
                //- Whenever the browser itself can install the app, even once the designs
                //- list's notice about it is dismissed (see install.ts)
                v-list-item(v-if='can_install' @click='install_app')
                    template(#prepend)
                        AppIcon(:name='is_mobile ? "install_mobile" : "install_desktop"')
                    v-list-item-title {{ $t("app.install") }}
        v-divider
        v-card-text(class='px-0 py-0 flex-0-0')
            v-expansion-panels(flat tile)
                v-expansion-panel
                    v-expansion-panel-title
                        | {{ $t("dialog.settings.hide_god") }}
                        span(class='status') {{ hide_god_images ? $t("common.yes") : $t("common.no") }}
                    v-expansion-panel-text
                        v-checkbox(:model-value='hide_god_images'
                            @update:model-value='toggle_hide_god'
                            :label='$t("dialog.settings.hide_god")' hide-details)
                        p(class='hint') {{ $t("dialog.settings.hide_god_hint") }}
                        v-text-field(:model-value='HIDE_GOD_LINK' readonly density='compact'
                                hide-details class='mt-4 mb-2' @focus='select_all')
                            template(#append-inner)
                                v-btn(@click='copy_link' variant='text' size='small')
                                    | {{ copied ? $t("common.copied") : $t("common.copy") }}
                        p(class='hint') {{ $t("dialog.settings.hide_god_link_hint") }}
        v-divider
        v-card-actions
            v-spacer
            v-btn(@click='state.settings = false') {{ $t("common.close") }}

</template>


<script lang='ts' setup>

import {ref} from 'vue'

import AppIcon from '@/comp/global/AppIcon.vue'
import {LOCALES, locale} from '@/services/i18n'
import {state} from '@/services/state'
import {use_is_mobile} from '@/services/display'
import {can_install, install_app} from '@/services/install'
import {hide_god_images, set_hide_god_images, HIDE_GOD_LINK} from '@/services/images_of_god'


// The app's own settings, which belong to this browser rather than to any design
const is_mobile = use_is_mobile()


// Feedback flash for the copy button
const copied = ref(false)


// Turn hiding images of God on or off (Vuetify's checkbox emits null for indeterminate)
const toggle_hide_god = (value:boolean|null) => {
    set_hide_god_images(!!value)
}


// Copy the share link to the clipboard with brief feedback
const copy_link = async () => {
    await navigator.clipboard.writeText(HIDE_GOD_LINK)
    copied.value = true
    setTimeout(() => {
        copied.value = false
    }, 2000)
}


// Select the whole link when its field is focused (easy manual copy)
const select_all = (event:FocusEvent) => {
    (event.target as HTMLInputElement).select()
}

</script>


<style lang='sss' scoped>

// Current state of the setting, beside the panel's expand arrow
.status
    margin-left: auto
    margin-right: 12px
    opacity: 0.7

</style>
