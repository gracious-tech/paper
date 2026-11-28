
<template lang='pug'>

v-card-title(class='d-flex justify-space-between align-center')
    | {{$t("common.advanced_options")}}
    v-btn(@click='done' size='large' variant='text' color='secondary') {{$t("common.done")}}

v-divider

v-card-text(class='overflow-y-auto')

    h2 {{$t("options.layout.margins")}}

    div(class='d-flex align-center')
        v-text-field(v-model.number='blue.margin_top' type='number' min='0' variant='underlined'
            density='compact' :label='$t("common.top")' class='mr-4')
        v-text-field(v-model.number='blue.margin_bottom' type='number' min='0' variant='underlined'
            density='compact' :label='$t("common.bottom")' class='mr-4')
        v-text-field(v-model.number='blue.margin_inner' type='number' min='0' variant='underlined'
            density='compact' :label='$t("options.layout.inner")' class='mr-4')
        v-text-field(v-model.number='blue.margin_outer' type='number' min='0' variant='underlined'
            density='compact' :label='$t("options.layout.outer")' class='mr-4')

    div(class='d-flex align-center mt-6 mb-2')
        v-text-field(v-model.number='blue.column_gap' type='number' min='0' variant='underlined'
            density='compact' :label='$t("options.layout.column_gap")' class='mr-4'
            style='max-width: 90px' :disabled='blue.columns === false')
        AppOptionToggle(v-model='margin_unit' :items='margin_unit_items' size='small' density='compact')

    v-checkbox(v-model='gutter_checked' :label='$t("editor.advanced.auto_gutter")'
        :disabled='!service_provides_gutter' hide-details)
    template(v-if='service_provides_gutter')
        p(class='hint') {{$t("editor.advanced.auto_gutter_note")}}
        p(v-if='gutter_amount' class='hint') {{ $t("editor.advanced.auto_gutter_amount", {amount: gutter_amount, unit: margin_unit_label, pages: gutter_pages}) }}
    p(v-else class='hint') {{$t("editor.advanced.auto_gutter_unavailable")}}

    v-divider(class='my-8')

    h2 {{$t("common.text")}}

    v-checkbox(v-model='blue.hyphenate' :label='$t("editor.advanced.hyphenate")' hide-details)
    p(class='hint') {{$t("editor.advanced.hyphenate_note")}}

    v-checkbox(v-model='blue.poetry_outdent' :label='$t("editor.advanced.poetry_outdent")' class='mt-4' hide-details)
    p(class='hint') {{$t("editor.advanced.poetry_outdent_note")}}

    //- Relative to font_size, same as text2_size — a minimum absolute point size is floored in
    //- when resolving the blueprint, so the low end of this range can't become illegible
    v-slider(v-model='blue.footnote_size' :label='$t("editor.advanced.footnote_size")' :min='0.5'
            :max='1' :step='0.01' thumb-label class='mt-4')
        template(#thumb-label='{modelValue}')
            | {{ Math.round(modelValue * 100) }}%
    p(class='hint') {{$t("editor.advanced.footnote_size_note")}}

    AppColor(v-model='blue.text_color' :label='$t("editor.advanced.text_color_label")')
    p(class='hint') {{$t("editor.advanced.big_text_note")}}

    v-checkbox(v-model='blue.show_wj' :disabled='!supports_wj' :label='wj_label' class='mt-4')
    div(v-if='blue.show_wj && supports_wj' class='wj_style')
        AppColor(v-model='blue.show_wj_color' :label='$t("options.features.wj_color_label")')
        v-checkbox(v-model='blue.show_wj_bold' :label='$t("common.bold")' density='compact' hide-details)
        v-checkbox(v-model='blue.show_wj_italic' :label='$t("common.italic")' density='compact' hide-details)

    v-checkbox(v-model='blue.show_markings' :label='$t("editor.advanced.markings")' class='mt-4'
        hide-details)
    p(class='hint') {{$t("editor.advanced.markings_note")}}

    template(v-if='blue.bibles.length > 1')

        v-divider(class='my-8')

        h2 {{$t("editor.advanced.second_translation")}}

        AppFontSelect(v-model='blue.font_text2' :label='$t("editor.advanced.text2_font")' auto
            example='verse' class='mb-4')

        //- Both sized/spaced relative to the main text (1 = match), not absolute values —
        //- leading already scales with text2_size automatically, so line_height2 only nudges
        //- beyond that for a script that reads better looser/tighter than that proportional
        //- default
        v-slider(v-model='blue.font_size2' :label='$t("editor.advanced.text2_size")' :min='0.5'
                :max='1.5' :step='0.01' thumb-label class='mt-4')
            template(#thumb-label='{modelValue}')
                | {{ Math.round(modelValue * 100) }}%

        v-slider(v-model='blue.line_height2' :label='$t("editor.advanced.text2_line_height")'
                :min='0.7' :max='1.5' :step='0.01' thumb-label class='mt-4')
            template(#thumb-label='{modelValue}')
                | {{ Math.round(modelValue * 100) }}%
        p(class='hint') {{$t("editor.advanced.text2_relative_note")}}

    v-divider(class='my-8')

    h2 {{$t("editor.advanced.running_heading")}}

    p(v-if='!blue.running_pages && !blue.running_headings' class='hint') {{$t("editor.advanced.running_disabled_note")}}

    AppOptionToggle(v-model='blue.running_position' :label='$t("common.position")'
        :items='running_position_items'
        :disabled='!blue.running_pages && !blue.running_headings' class='my-4')
    AppOptionToggle(v-model='blue.running_align' :label='$t("editor.advanced.page_num_align")'
        :items='running_align_items'
        :disabled='!blue.running_pages && !blue.running_headings' class='my-4')

    v-divider(class='my-8')

    h2 {{$t("common.chapter_numbers")}}

    v-select(v-model='blue.show_chapters_style' :items='chapter_styles'
        :disabled='!blue.show_chapters' :label='$t("common.style")' variant='outlined'
        :hint='chapter_style_hint' persistent-hint class='chapter-style-select')
        template(#selection='{item}')
            div(class='chapter-style-selection')
                ChapterStyleThumb(:style_id='item.value' :label='chapter_heading_sample')
                span {{ item.title }}
        template(#item='{internalItem: item, props: item_props}')
            v-list-item(v-bind='item_props')
                template(#prepend)
                    ChapterStyleThumb(:style_id='item.raw.value' :label='chapter_heading_sample'
                        class='me-4')

    v-checkbox(v-model='blue.show_chapters_first' :disabled='!blue.show_chapters'
        :label='$t("editor.advanced.chapter_first")' class='mt-4' hide-details)
    p(class='hint') {{$t("editor.advanced.chapter_first_note")}}

    v-divider(class='my-8')

    h2 {{$t("editor.advanced.headings")}}

    AppFontSelect(v-model='blue.font_headings' :label='$t("editor.advanced.headings_font")' auto
        example='heading' class='mb-4')

    v-slider(v-model='blue.show_headings_size' :label='$t("common.size")' :min='0.8' :max='2'
        :step='0.05' thumb-label class='mt-4')

    div(class='d-flex flex-wrap ga-6 mb-4')
        v-checkbox(v-model='blue.show_headings_bold' :label='$t("common.bold")' hide-details)
        v-checkbox(v-model='blue.show_headings_italic' :label='$t("common.italic")' hide-details)

    //- Unset, headings take the text's colour
    div(class='mb-4')
        AppColor(v-model='blue.show_headings_color' :label='$t("editor.advanced.text_color_label")')

    AppOptionToggle(v-model='blue.show_headings_align' :label='$t("editor.advanced.headings_align")'
        :items='headings_align_items' class='my-4')

    v-checkbox(v-model='blue.standard_headings' :disabled='!blue.show_headings'
        :label='$t("options.features.standard_headings")' hide-details)
    p(class='hint') {{$t("options.features.standard_headings_hint")}}

    v-divider(class='my-8')

    h2 {{$t("editor.advanced.title_pages")}}

    //- The chosen frame as a tile the size of the menu's, opening a grid of every frame plus
    //- "None" to remove it, with the frame's colour beside it
    div.frame-field(class='mb-6')
        label.frame-label {{$t("editor.advanced.frame")}}
        div.frame-row
            v-menu(location='bottom start')
                template(#activator='{props}')
                    button.frame-btn(v-bind='props' type='button'
                            :aria-label='$t("editor.advanced.frame")')
                        div.thumb(v-if='selected_frame' :style='selected_frame.style')
                        span(v-else) {{$t("common.none")}}
                        span.chevron
                            AppIcon(name='expand_more')
                v-card.frame-menu
                    div.frames
                        button.none(type='button' @click='blue.titlepage_frame = null'
                            :class='{active: blue.titlepage_frame === null}') {{$t("common.none")}}
                        button.frame(v-for='frame of frame_items' :key='frame.id' type='button'
                            :title='frame.id' @click='blue.titlepage_frame = frame.id'
                            :class='{active: blue.titlepage_frame === frame.id}')
                            div.thumb(:style='frame.style')
            AppColor(v-model='blue.titlepage_color_frame' :label='$t("editor.advanced.frame_color")')

    AppFontSelect(v-model='blue.titlepage_font' :label='$t("editor.advanced.titlepage_font")' auto
        example='title' class='mb-4')

    v-slider(v-model='blue.titlepage_text_size' :label='$t("editor.advanced.text_size")' :min='0.5' :max='2'
        :step='0.1' thumb-label class='my-4')

    v-slider(v-model='blue.titlepage_icon_size' :label='$t("common.icon_size")' :min='0.4' :max='2'
        :step='0.1' thumb-label class='my-4')

    div(class='mb-4')
        AppColor(v-model='blue.titlepage_color_text' :label='$t("editor.advanced.text_color_label")')
    div(class='mb-4')
        AppColor(v-model='blue.titlepage_color_icon' :label='$t("editor.advanced.icon_color")')

    AppOptionToggle(v-model='titlepage_always' :label='$t("editor.advanced.titlepage_side")'
        :items='titlepage_always_items' class='my-6')

    v-checkbox(v-model='blue.titlepage_blank_back'
        :label='$t("editor.advanced.titlepage_blank_back")' hide-details)
    p(class='hint') {{$t("editor.advanced.titlepage_blank_back_note")}}

    v-divider(class='my-8')

    h2 {{$t("common.images")}}

    AppOptionToggle(v-model='blue.image_style' :label='$t("editor.advanced.image_border")'
        :items='image_style_items')

    v-checkbox(v-model='blue.image_crop' :label='$t("editor.advanced.image_crop")' class='mt-4'
        hide-details)
    p(class='hint') {{$t("editor.advanced.image_crop_note")}}

    v-divider(class='my-8')

    h2 {{$t("editor.advanced.stories")}}

    AppOptionToggle(v-model='blue.story_layout' :label='$t("editor.advanced.images_per_page")'
        :items='story_layout_items' class='mb-2')

    v-checkbox(v-model='blue.story_alternate' :label='$t("editor.advanced.alt_image_side")' hide-details)
    p(class='hint') {{$t("editor.advanced.alt_image_side_note")}}

    v-checkbox(v-model='blue.story_emphasis' :label='$t("editor.advanced.emphasize_tone")' hide-details)
    p(class='hint') {{$t("editor.advanced.emphasis_note")}}

    AppColor(v-if='blue.story_emphasis' v-model='blue.story_emphasis_color'
        :label='$t("editor.advanced.emphasis_color")')

    template(v-if='blue.bibles.length > 1')
        AppOptionToggle(v-model='blue.story_text2' :label='$t("editor.advanced.second_translation")'
            :items='story_text2_items' class='mt-4 mb-2')
        p(v-if="blue.story_text2 === 'reference'" class='hint')
            | {{$t("editor.advanced.story_text2_note")}}

    v-divider(class='my-8')

    h2 {{$t("editor.advanced.blank_pages")}}

    AppOptionToggle(v-model='lines' :label='$t("editor.advanced.draw_lines")' :items='lines_items')

    v-divider(class='my-8')

    h2 {{$t("common.copyright")}}

    v-checkbox(v-model='blue.app_link' :label='$t(`editor.advanced.app_link`)' class='mt-4')

    v-checkbox(v-model='blue.design_link' :label='$t("editor.advanced.design_link")' class='mt-4')
    p(class='hint') {{$t("editor.advanced.design_link_note")}}

    v-checkbox(v-model='blue.public_domain' :label='$t("editor.advanced.dedicate_pd")' class='mt-4' hide-details)
    p(class='hint') {{$t("editor.advanced.pd_note")}} #[a(href='https://freely.giving/questions/public-domain' target='_blank' rel='noopener') {{$t('editor.advanced.pd_learn_more')}}]
    p(v-if='!blue.public_domain' class='text-error') {{$t("editor.advanced.design_link_warning")}}

    v-divider(class='my-8')

    h2 {{$t("editor.advanced.workarounds")}}

    v-switch(v-model='blue.booklet_portrait' color='primary' :label="$t(`editor.advanced.flip_edge`)" :disabled='!blue.booklet' hide-details)
    p(class='hint') {{$t("editor.advanced.flip_edge_note")}}

</template>


<script lang='ts' setup>

import {computed} from 'vue'
import {useI18n} from '@/services/i18n'
import {doc_language, doc_translator, resolve_binding_gutter} from 'paper-bible-typst'
import {BORDER_IDS} from 'bookcover-core'
import {BORDER_THUMBNAILS} from 'bookcover-core/border-thumbnails'

import {blue, state, page_count_guess, supports_wj} from '@/services/state'
import {content} from '@/services/content'
import {unit_label} from '@/services/blueprints'
import ChapterStyleThumb from './assets/ChapterStyleThumb.vue'

import type {LineRuling} from 'paper-bible-typst'

const {t} = useI18n()


// Close the editor
const done = () => {
    state.editor = null
}


// Measurement unit for the margin fields ("mm" is the same everywhere, "inch" isn't)
const margin_unit_items = computed(() => [
    {value: 'mm', title: 'mm'},
    {value: 'inch', title: t("common.unit_inch")},
])


// Where the running heading / page number sits, and how it's aligned across the page
const running_position_items = computed(() => [
    {value: 'footer', title: t("common.bottom")},
    {value: 'header', title: t("common.top")},
])
// Section headings at the start of the line, named for the side that is in the document's
// direction (right when its translations are all RTL, as the printed book reads), or centred
const headings_align_items = computed(() => {
    const rtl = blue.bibles.slice(0, 2)
        .every(bible => content.translations[bible]?.direction === 'rtl')
    return [
        {value: 'start', title: rtl ? t("common.right") : t("common.left")},
        {value: 'center', title: t("common.center")},
    ]
})
const running_align_items = computed(() => [
    {value: 'center', title: t("common.center")},
    {value: 'outer', title: t("editor.advanced.outer_edge")},
])


// Which side title pages are forced onto (null = either)
const titlepage_always_items = computed(() => [
    {value: 'null', title: t("editor.advanced.either_side")},
    {value: 'left', title: t("common.left")},
    {value: 'right', title: t("common.right")},
])


// Edge treatment for every passage image
const image_style_items = computed(() => [
    {value: 'borderless', title: t("editor.advanced.image_borderless")},
    {value: 'padded', title: t("editor.advanced.image_padded")},
    {value: 'painted', title: t("editor.advanced.image_painted")},
    {value: 'torn', title: t("editor.advanced.image_torn")},
])


// Handwriting lines on blank pages: none, or the spacing of standard ruled paper
const lines_items = computed(() => [
    {value: 'null', title: t("common.none")},
    {value: 'narrow', title: t("editor.advanced.lines_narrow")},
    {value: 'medium', title: t("editor.advanced.lines_medium")},
    {value: 'wide', title: t("editor.advanced.lines_wide")},
])


// Picture-story density: one image/passage per page, or a 2×2 grid of four
const story_layout_items = computed(() => [
    {value: 'single', title: t("editor.advanced.story_single")},
    {value: 'grid', title: t("editor.advanced.story_grid")},
])

const story_text2_items = computed(() => [
    {value: 'equal', title: t("editor.advanced.story_text2_equal")},
    {value: 'reference', title: t("editor.advanced.story_text2_reference")},
])


// Wrap margin_unit so switching mm/inches converts existing margin values rather than
// leaving the numbers as-is (which would otherwise become nonsensically small/large)
const margin_unit = computed({
    get: () => blue.margin_unit,
    set: value => {
        if (value === blue.margin_unit) {
            return
        }
        const factor = value === 'inch' ? 1 / 25.4 : 25.4
        const round = (num:number) => Math.round(num * 100) / 100
        blue.margin_top = round(blue.margin_top * factor)
        blue.margin_bottom = round(blue.margin_bottom * factor)
        blue.margin_inner = round(blue.margin_inner * factor)
        blue.margin_outer = round(blue.margin_outer * factor)
        blue.column_gap = round(blue.column_gap * factor)
        blue.margin_unit = value
    },
})


// Label for the words-of-Jesus toggle, flagging when no chosen translation supports it
const wj_label = computed(() => {
    return supports_wj.value
        ? t(`options.features.wj_color`)
        : t(`options.features.wj_color_na`)
})


// Page estimate the gutter preview is calculated against (a thicker book needs a deeper gutter)
const gutter_pages = computed(() => page_count_guess())


// The raw gutter the chosen printing service would add right now (in the current margin unit).
// May legitimately be 0 for a known reason — a lay-flat binding (coil/staple), or a book
// still too thin to need one — in which case auto-calc is simply quiet, not broken
const gutter_raw = computed(() => resolve_binding_gutter(blue, gutter_pages.value))


// Whether the chosen service can work a gutter out at all. False only when the user would have
// to size the inner margin themselves: home printing, the "custom" (unlisted service) mode,
// and listed services that never specify a gutter (Officeworks, Vistaprint). Stays true when
// the current gutter is 0 for a known reason (lay-flat binding / thin book) — probed by asking
// for a thick book on a perfect binding
const service_provides_gutter = computed(() => {
    if (blue.booklet || blue.service_id === 'home' || blue.service_id === 'custom'
            || blue.service_id === '') {
        return false
    }
    return ['hardcover', 'paperback'].some(binding_type => {
        return resolve_binding_gutter({...blue, binding_type}, 2000) > 0
    })
})


// Checkbox state: shows unticked whenever the option is disabled, whatever the stored value is
// (margin_gutter_auto defaults on, but is a no-op without a service that provides a gutter)
const gutter_checked = computed({
    get: () => service_provides_gutter.value && blue.margin_gutter_auto,
    set: value => {
        blue.margin_gutter_auto = value
    },
})


// Short form of the chosen unit, for sitting next to the gutter amount below
const margin_unit_label = computed(() => unit_label(blue.margin_unit))


// The gutter amount rounded for display: whole mm, or 2dp for the much smaller inch values
const gutter_amount = computed(() => {
    return blue.margin_unit === 'mm'
        ? Math.round(gutter_raw.value)
        : Math.round(gutter_raw.value * 100) / 100
})


// Chapter number style options, each pictured by a ChapterStyleThumb
const chapter_styles = computed(() => [
    {value: 'divider', title: t("editor.advanced.divider")},
    {value: 'pill', title: t("editor.advanced.badge")},
    {value: 'inline', title: t("editor.advanced.inline_number")},
    {value: 'inline_box', title: t("editor.advanced.inline_block")},
    {value: 'float', title: t("editor.advanced.margin_number")},
    {value: 'heading', title: t("editor.advanced.chapter_heading")},
    {value: 'titlepage', title: t("options.content.title_page")},
] as const)


// The heading style's "Chapter 2" as the book prints it, in its Bible's language, not the UI's
const chapter_heading_sample = computed(() => {
    return doc_translator(doc_language(blue, content.translations))('doc.chapter', {n: 2})
})


// The margin number hangs in the page margin, which a second column of text doesn't have, so
// two-column passages draw a divider instead (see gen_passage_inner in
// typst/src/content_passage.ts) — worth saying, since columns are set per-passage while the
// chapter style is document-wide, so the fallback can apply to only part of a design
const chapter_style_hint = computed(() => {
    return blue.show_chapters && blue.show_chapters_style === 'float'
        ? t("editor.advanced.margin_number_columns_note")
        : ''
})


// Swatches for the global title-page frame setting: each frame's corner thumbnail (a
// black-on-transparent mask) shown in the chosen frame colour
const frame_items = computed(() => BORDER_IDS.map(id => ({
    id,
    style: {
        backgroundColor: blue.titlepage_color_frame ?? '#000000',
        maskImage: `url(${BORDER_THUMBNAILS[id]})`,
    },
})))


// The chosen frame's swatch, shown on the button that opens the picker (undefined when none)
const selected_frame = computed(() => {
    return frame_items.value.find(frame => frame.id === blue.titlepage_frame)
})


// Wrap titlepage_always so the toggle can use string values (null isn't a valid option value)
const titlepage_always = computed({
    get: () => String(blue.titlepage_always),
    set: value => {
        blue.titlepage_always = value === 'null' ? null : (value as 'left'|'right')
    },
})


// Wrap lines so the toggle can use string values (null isn't a valid option value)
const lines = computed({
    get: () => String(blue.lines),
    set: value => {
        blue.lines = value === 'null' ? null : (value as LineRuling)
    },
})

</script>


<style lang='sss' scoped>

.v-card-text
    padding-bottom: 30vh


h2
    font-size: 18px
    margin-bottom: 16px


.wj_style
    display: flex
    align-items: center
    flex-wrap: wrap
    gap: 12px
    margin-top: 8px


//- The chosen chapter style, pictured as in its menu, its thumbnail flush with the field's edges
//- (the field's outline stands in for the thumbnail's own border)
.chapter-style-select :deep(.v-field__input)
    padding: 0
    min-height: 0

.chapter-style-selection
    display: flex
    align-items: center
    gap: 16px

    :deep(.paper)
        stroke: none


//- A frame's corner thumbnail, painted in the frame colour through its mask
.thumb
    mask-size: contain
    mask-repeat: no-repeat
    mask-position: center


//- Caption above the tile, styled as IconField's
.frame-label
    display: block
    font-size: 0.75rem
    font-weight: 600
    margin-bottom: 6px


//- The frame's tile with its colour field beside it (wrapping under it if too narrow)
.frame-row
    display: flex
    align-items: center
    flex-wrap: wrap
    gap: 16px 24px


//- The chosen frame: a tile the menu's size (its thumb drawn just as large), with a dropdown
//- badge in its corner so it reads as opening a choice
.frame-btn
    position: relative
    display: flex
    justify-content: center
    align-items: center
    width: 72px
    height: 72px
    padding: 9px
    border-radius: 6px
    border: thin solid rgb(var(--v-theme-on-surface), 0.22)
    background: none
    cursor: pointer

    &:hover
        background: rgb(var(--v-theme-on-surface), 0.06)

    .thumb
        width: 100%
        height: 100%

    .chevron
        position: absolute
        bottom: -8px
        inset-inline-end: -8px
        display: flex
        width: 22px
        height: 22px
        border-radius: 50%
        border: thin solid rgb(var(--v-theme-on-surface), 0.22)
        background: rgb(var(--v-theme-surface))

        :deep(.icon)
            width: 100%
            height: 100%


//- Menu content is teleported but keeps this component's scope attribute, so styles apply
.frame-menu
    padding: 8px
    overflow-y: auto
    max-height: min(560px, 70dvh)

    .frames
        display: grid
        grid-template-columns: repeat(4, 1fr)
        gap: 8px
        width: min(500px, 85vw)

        .frame, .none
            aspect-ratio: 1
            border-radius: 6px
            border: 2px solid transparent
            background: none
            cursor: pointer

            &:hover
                background: rgb(var(--v-theme-on-surface), 0.06)

            &.active
                border-color: rgb(var(--v-theme-secondary))

        .frame
            padding: 8px

            .thumb
                width: 100%
                height: 100%

</style>
