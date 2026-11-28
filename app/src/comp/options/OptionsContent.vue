
<template lang='pug'>

//- Capped in height (scrolls past that) so a long book list doesn't push the rest of the
//- options far down; dragging near its edge scrolls it (see AppDraggableList)
v-list(bg-color='transparent' class='content_list')
    AppDraggableList(:list='blue.content' :item_key='i => i.id' handle='.handle')
        template(#item='{element}')
            v-list-item(@click='() => edit(element)')
                template(#prepend)
                    v-chip(class='mr-3' variant='tonal') {{ type_label[element.type] }}
                template(#append)
                    v-btn(icon variant='text' class='handle')
                        app-icon(name='drag_indicator')
                    v-btn(icon variant='text' @click='rm_content(element)')
                        app-icon(name='close')
                v-list-item-title {{ gen_content_name(element) }}

div.add(class='d-flex align-center flex-wrap')
    app-icon(name='add')
    v-btn(@click='add_custom' size='small' variant='flat') {{$t("common.text")}}
    v-btn(@click='add_passage' size='small' variant='flat') {{$t("common.passage")}}
    v-btn(@click='picker_open = true' size='small' variant='tonal') {{$t("options.content.picture_story")}}
    v-btn(@click='add_title' size='small' variant='tonal') {{$t("options.content.title_page")}}
    v-btn(:disabled='has_toc' @click='add_toc' size='small' variant='tonal')
        | {{$t("options.content.contents_page")}}
    v-btn(:disabled='has_interior_copyright' @click='add_copyright' size='small' variant='tonal')
        | {{$t("common.copyright")}}

div.warnings(v-if='warnings' class='hint')
    div(v-for='warning of warnings') {{ warning }}

DialogPictureStoryPicker(v-model='picker_open' @select-story='add_picture_story_from'
    @select-custom='add_picture_story')

</template>


<script lang='ts' setup>

import {reactive, computed, ref} from 'vue'
import {useI18n} from '@/services/i18n'

import {blue, state, has_copyright, has_interior_copyright, requires_copyright} from '@/services/state'
import {gen_content_name, new_toc_item} from '@/services/blueprints'
import {generate_token} from '@/services/utils'
import {STORY_COLLECTION, fetch_image_credits, fetch_hidden_images, story_to_slides, story_in,
    story_subtitle} from '@/services/stories'
import DialogPictureStoryPicker from '@/comp/dialogs/DialogPictureStoryPicker.vue'
import AppDraggableList from '@/comp/global/AppDraggableList.vue'

import type {ContentItem, ContentTitle, ContentToc, ContentPictureStory} from '@/services/types'
import type {Story} from '@/services/stories'


const {t} = useI18n()


const type_label = computed<Record<string, string>>(() => ({
    passage: t("common.passage"),
    custom: t("common.text"),
    title: t("options.content.title_page"),
    picture_story: t("options.content.picture_story"),
    toc: t("options.content.contents"),
}))


// A design has at most one contents page (see clean_content_items)
const has_toc = computed(() => blue.content.some(item => item.type === 'toc'))


const warnings = computed(() => {
    const items:string[] = []
    if (requires_copyright.value && !has_copyright.value){
        items.push(t("options.content.copyright_required"))
    }
    return items
})


const add_passage = () => {
    state.editor = {
        component: 'EditorPassage',
        props: {
            item: null,
        },
    }
}


const add_custom = () => {
    state.editor = {
        component: 'EditorCustom',
        props: {
            item: null,
        },
    }
}


const add_title = () => {
    const new_title:ContentTitle = reactive({
        id: generate_token(),
        type: 'title',
        title: '',
        title_subtitle: "",
        title_icon: null,
    })
    blue.content.push(new_title)
    state.editor = {
        component: 'EditorTitle',
        props: {
            item: new_title,
        },
    }
}


// Add the contents page where books usually have one: before the first passage or story (after
// any title and copyright pages), else at the end
const add_toc = () => {
    const new_toc:ContentToc = reactive(new_toc_item())
    const first_text = blue.content.findIndex(
        item => item.type === 'passage' || item.type === 'picture_story')
    blue.content.splice(first_text === -1 ? blue.content.length : first_text, 0, new_toc)
    state.editor = {
        component: 'EditorToc',
        props: {
            item: new_toc,
        },
    }
}


// Open the picture-story picker rather than creating one directly
const picker_open = ref(false)


// Push a new picture-story item to the content list and open it for editing
const open_picture_story_editor = (new_story:ContentPictureStory) => {
    blue.content.push(new_story)
    state.editor = {
        component: 'EditorPictureStory',
        props: {
            item: new_story,
        },
    }
}


const add_picture_story = () => {
    open_picture_story_editor(reactive({
        id: generate_token(),
        type: 'picture_story',
        title: null,
        title_subtitle: "",
        title_icon: null,
        slides: [],
    }))
}


// Pre-fill a picture story from a predefined story (still fully editable afterward), headed for
// the design's first translation as the wizard heads them (see story_in). The picker already
// fetched the image credits before offering any story
const add_picture_story_from = async (picked:Story) => {
    const bible = blue.bibles[0]
    const [credits, hidden, story] = await Promise.all([fetch_image_credits(),
        fetch_hidden_images(), story_in(picked, bible)])
    open_picture_story_editor(reactive({
        id: generate_token(),
        type: 'picture_story',
        title: story.heading,
        title_subtitle: story_subtitle(story, bible),
        title_icon: null,
        slides: story_to_slides(story, STORY_COLLECTION, credits, hidden),
    }))
}


const add_copyright = () => {
    blue.content.push(reactive({
        type: 'custom',
        id: generate_token(),
        name: t("common.copyright"),
        doc: {type: 'doc', content: [
            {type: 'paragraph', content: [{type: 'text', text: 'AUTO-COPYRIGHT'}]},
        ]},
        position: 'middle',
    }))
}


const rm_content = (item_to_remove:ContentItem) => {
    const index = blue.content.findIndex(item => item === item_to_remove)
    if (index !== -1){
        blue.content.splice(index, 1)
    }
}

const edit = (item:ContentItem) => {

    const components:Record<string, string> = {
        passage: 'EditorPassage',
        title: 'EditorTitle',
        custom: 'EditorCustom',
        picture_story: 'EditorPictureStory',
        toc: 'EditorToc',
    }

    state.editor = {
        component: components[item.type]!,
        props: {
            item,
        },
    }
}

</script>


<style lang='sss' scoped>

.content_list
    max-height: 50vh
    overflow-y: auto

.handle
    cursor: move

.v-chip
    cursor: pointer
    font-weight: bold
    width: 100px
    justify-content: center

.v-list-item
    padding-inline: 0 !important

.add
    gap: 6px
    padding-top: 12px

.warnings
    color: hsl(33, 100%, 35%)

</style>
