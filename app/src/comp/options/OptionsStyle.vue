
<template lang='pug'>

AppFontSelect(v-model='blue.font_text' :label='$t("options.style.text_font")' example='verse'
    class='mb-4')

//- NOTE Allow large font for users with poor eyesight
v-slider(v-model='blue.font_size' :label='$t("common.font_size")' :min='6' :max='26' thumb-label
    class='mt-4')
p(v-if='blue.font_size > 15' class='hint text-error') {{ $t("options.style.large_font_note") }}

//- Picture-story text is fitted to its slides, so font_size barely moves it; this floors it
template(v-if='has_picture_story')
    v-slider(v-model='blue.story_min_font_size' :label='$t("options.style.story_min_font_size")'
        :min='6' :max='40' :step='1' thumb-label class='mt-4')
    p(class='hint') {{ $t("options.style.story_min_font_size_note") }}

v-slider(v-model='blue.line_height' :label='$t("options.style.line_height")' :min='1' :max='4' thumb-label
    class='my-4')

//- The gaps around headings, chapter breaks, passage titles and images (not line height)
AppOptionToggle(v-model='blue.spacing' :label='$t("options.style.spacing")' :items='spacing_items'
    class='mt-4')

AppOptionToggle(v-model='justify' :label='$t("options.style.justify")' :items='justify_items'
    class='mt-4')
p(class='hint') {{$t("options.style.justify_auto_note")}}

</template>


<script lang='ts' setup>

import {computed} from 'vue'
import {useI18n} from '@/services/i18n'

import {blue} from '@/services/state'


const {t} = useI18n()


// Whether the design has a picture story, whose fitted text the minimum size applies to
const has_picture_story = computed(() => blue.content.some(item => item.type === 'picture_story'))


// How roomy the layout's gaps are (see Blueprint.spacing)
const spacing_items = computed(() => [
    {value: 'compact', title: t("options.style.spacing_compact")},
    {value: 'normal', title: t("options.style.spacing_normal")},
    {value: 'relaxed', title: t("options.style.spacing_relaxed")},
    {value: 'spacious', title: t("options.style.spacing_spacious")},
])


// Justify options — string-valued so the toggle can carry the null ("auto") choice
const justify_items = computed(() => [
    {value: 'null', title: t("common.auto")},
    {value: 'true', title: t("common.yes")},
    {value: 'false', title: t("common.no")},
])


// Wrap justify so the toggle works with string values (null isn't a valid option value)
const justify = computed({
    get: () => String(blue.justify),
    set: value => {
        blue.justify = value === 'null' ? null : (value === 'true')
    },
})

</script>


<style lang='sss' scoped>



</style>
