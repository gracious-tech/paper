
<template lang='pug'>

div
    v-progress-circular(v-if='loading' indeterminate color='secondary' class='my-8')
    p(v-else-if='error' class='text-body-small text-error my-4') {{ error }}
    template(v-else)
        p(class='mb-3 text-body-medium text-medium-emphasis')
            | {{ $t("wizard.stories.question") }}
        v-text-field(v-model='search' :placeholder='$t("common.search")' density='compact'
                hide-details clearable class='mb-2')
            template(#prepend-inner)
                app-icon(name='search')
        v-list(density='compact' bg-color='transparent')
            v-list-subheader.group-heading(v-if='significant.length')
                | {{$t("common.significant_stories")}}
            v-list-item(v-for='story of significant' :key='"sig_" + story.id' density='compact'
                    :active='draft.stories.includes(story.id)' color='primary'
                    @click='toggle(story.id)')
                template(#prepend)
                    img.thumb(v-if='thumbs[story.id]' :src='thumbs[story.id]' alt='' loading='lazy')
                v-list-item-title {{ story.heading }}
                v-list-item-subtitle {{ story_reference_label(story) }}
                template(#append)
                    app-icon(v-if='draft.stories.includes(story.id)' name='check')
            template(v-for='book of book_order' :key='book')
                v-list-subheader.group-heading(class='mt-2') {{ book_name(book) }}
                v-list-item(v-for='story of by_book[book]' :key='story.id' density='compact'
                        :active='draft.stories.includes(story.id)' color='primary'
                        @click='toggle(story.id)')
                    template(#prepend)
                        img.thumb(v-if='thumbs[story.id]' :src='thumbs[story.id]' alt=''
                            loading='lazy')
                    v-list-item-title {{ story.heading }}
                    v-list-item-subtitle {{ story_reference_label(story) }}
                    template(#append)
                        app-icon(v-if='draft.stories.includes(story.id)' name='check')

</template>


<script lang='ts' setup>

import {ref, computed, onMounted} from 'vue'
import {useI18n} from '@/services/i18n'
import {books_ordered} from '@gracious.tech/fetch-client'

import {content} from '@/services/content'
import {default_bible} from '@/services/blueprints'
import {report_error} from '@/services/errors'
import {STORY_COLLECTION, fetch_stories, fetch_story_sections, fetch_image_credits,
    fetch_section_images, get_story_significance, story_reference_label, story_canonical_cmp,
    story_thumb} from '@/services/stories'

import type {NewDesignDraft} from '@/services/new_design'
import type {Story} from '@/services/stories'


// Wizard step 2 for the picture_story type: pick from the predefined illustrated stories (each
// already comes with its own images). There's no free-text passage list as the text types have,
// since only the predefined stories come with pictures
const props = defineProps<{draft:NewDesignDraft}>()
const draft = props.draft

const {t} = useI18n()


// Loaded data (fetched once per mount; the wizard resets on every open so no need to cache
// across opens the way DialogPictureStoryPicker does)
const loading = ref(true)
const error = ref('')
const stories = ref<Story[]>([])
const significance = ref(new Map<string, {importance:number, popularity:number}>())
// Each story's thumbnail URL by story id (absent for a story with no picture)
const thumbs = ref<Record<string, string>>({})

onMounted(async () => {
    try {
        // Credits too, so a story picked here can credit its images straight away
        const [fetched_stories, sections, section_images] = await Promise.all(
            [fetch_stories(), fetch_story_sections(), fetch_section_images(STORY_COLLECTION),
                fetch_image_credits()])
        stories.value = fetched_stories
        thumbs.value = Object.fromEntries(fetched_stories
            .map(story => [story.id, story_thumb(story, STORY_COLLECTION, section_images)])
            .filter((entry):entry is [string, string] => entry[1] !== null))
        significance.value = new Map(fetched_stories.map(
            story => [story.id, get_story_significance(story, sections)]))
    } catch (err){
        error.value = t("common.story_list_failed")
        report_error('silent', err, {context: {stage: 'new_design_stories'}})
    } finally {
        loading.value = false
    }
})


// The text typed into the search field (null once cleared)
const search = ref<string|null>('')

// The search text normalised for matching, empty when not searching
const query = computed(() => (search.value ?? '').trim().toLowerCase())


// Stories with both min importance and min popularity of 4, sorted chronologically. Hidden while
// searching, as its stories would otherwise show twice in the results
const significant = computed(() => {
    if (query.value){
        return []
    }
    return stories.value
        .filter(story => {
            const sig = significance.value.get(story.id)
            return sig && sig.importance >= 4 && sig.popularity >= 4
        })
        .sort(story_canonical_cmp)
})


// Stories matching the search by the heading each row displays (book names aren't searched)
const matching = computed(() => {
    if (!query.value){
        return stories.value
    }
    return stories.value.filter(story => story.heading.toLowerCase().includes(query.value))
})


// Every matching story (including significant ones again), grouped per book, each sorted
// chronologically
const by_book = computed(() => {
    const groups:Record<string, Story[]> = {}
    for (const story of matching.value){
        (groups[story.book] ??= []).push(story)
    }
    for (const group of Object.values(groups)){
        group.sort(story_canonical_cmp)
    }
    return groups
})


// Books that actually have stories, in canonical Bible order
const book_order = computed(() => {
    return books_ordered.filter(book => by_book.value[book]?.length)
})


// Localized book name for a group's subheader
const book_name = (book:string):string => {
    const books = content.collection.get_books(
        default_bible(), {object: true, whole: true})
    return books[book]?.name ?? book
}


// Toggle a single story in/out of the selection
const toggle = (id:string) => {
    const index = draft.stories.indexOf(id)
    if (index === -1){
        draft.stories.push(id)
    } else {
        draft.stories.splice(index, 1)
    }
}


</script>


<style lang='sss' scoped>

// Rows sit close together, so the thumbnails stack with only a 4px gap between them
.v-list-item
    padding-block: 2px

// Group headings stand out from the rows, matching the designs list's group headings
.group-heading
    font-size: 1rem
    font-weight: 700
    opacity: 1
    color: rgb(var(--v-theme-on-surface))

.thumb
    display: block
    height: 60px
    aspect-ratio: 16 / 9
    object-fit: cover
    margin-right: 12px

</style>
