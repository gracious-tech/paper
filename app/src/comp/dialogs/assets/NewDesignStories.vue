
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
                v-list-item-title {{ heading(story) }}
                v-list-item-subtitle {{ story_reference_label(story, ui_names_bible) }}
                template(#append)
                    app-icon(v-if='draft.stories.includes(story.id)' name='check')
            template(v-for='group of groups' :key='group.book')
                v-list-subheader.group-heading(class='mt-2') {{ book_name(group.book) }}
                v-list-item(v-for='story of group.stories' :key='story.id' density='compact'
                        :active='draft.stories.includes(story.id)' color='primary'
                        @click='toggle(story.id)')
                    template(#prepend)
                        img.thumb(v-if='thumbs[story.id]' :src='thumbs[story.id]' alt=''
                            loading='lazy')
                    v-list-item-title {{ heading(story) }}
                    v-list-item-subtitle {{ story_reference_label(story, ui_names_bible) }}
                    template(#append)
                        app-icon(v-if='draft.stories.includes(story.id)' name='check')

</template>


<script lang='ts' setup>

import {ref, computed, onMounted, watch} from 'vue'
import {useI18n} from '@/services/i18n'
import {ensure_bible_books_loaded} from '@/services/content'
import {draft_names_bible} from '@/services/new_design'
import {use_ui_book_names} from '@/services/ui_books'
import {report_error} from '@/services/errors'
import {STORY_COLLECTION, fetch_stories, fetch_image_credits, fetch_section_images,
    fetch_hidden_images, story_reference_label, story_thumb, story_list_headings}
    from '@/services/stories'
import {featured_stories, story_query, search_stories, stories_by_book}
    from '@/services/story_list'

import type {NewDesignDraft} from '@/services/new_design'
import type {Story} from '@/services/stories'


// Wizard step 2 for the picture_story type: pick from the predefined illustrated stories (each
// already comes with its own images). There's no free-text passage list as the text types have,
// since only the predefined stories come with pictures
const props = defineProps<{draft:NewDesignDraft}>()
const draft = props.draft

const {t, locale} = useI18n()


// Loaded data (fetched once per mount; the wizard resets on every open so no need to cache
// across opens the way DialogPictureStoryPicker does)
const loading = ref(true)
const error = ref('')
const stories = ref<Story[]>([])
// Each story's thumbnail URL by story id (absent for a story with no picture)
const thumbs = ref<Record<string, string>>({})

onMounted(async () => {
    try {
        // Credits too, so a story picked here can credit its images straight away
        const [fetched_stories, section_images, hidden] = await Promise.all([fetch_stories(),
            fetch_section_images(STORY_COLLECTION), fetch_hidden_images(), fetch_image_credits()])
        stories.value = fetched_stories
        thumbs.value = Object.fromEntries(fetched_stories
            .map(story => [story.id, story_thumb(story, STORY_COLLECTION, section_images, hidden)])
            .filter((entry):entry is [string, string] => entry[1] !== null))
    } catch (err){
        error.value = t("common.story_list_failed")
        report_error('silent', err, {context: {stage: 'new_design_stories'}})
    } finally {
        loading.value = false
    }
})


// Each story's heading in the UI's language where there is one (see story_list_headings), by id
const headings = ref<Record<string, string>>({})
watch([stories, locale], async ([list, loc]) => {
    const fetched = await story_list_headings(list, loc)
    // Only the latest, should the language change while an earlier one loads
    if (list === stories.value && loc === locale.value){
        headings.value = fetched
    }
}, {immediate: true})

// A story's heading as listed
const heading = (story:Story):string => headings.value[story.id] ?? story.heading


// The draft's translation, whose names a reference may be typed in, its local names loaded
const names_bible = computed(() => draft_names_bible(draft))
watch(names_bible, bible => void ensure_bible_books_loaded(bible), {immediate: true})

// Books are listed in the UI's language, which a reference may be typed in too
const {names_bible: ui_names_bible, book_name} = use_ui_book_names(locale, () => names_bible.value)


// The text typed into the search field (null once cleared)
const search = ref<string|null>('')

// The search text normalised for matching
const query = computed(() => story_query(search.value))

// The featured stories, hidden while searching as they'd otherwise show twice in the results
const significant = computed(() => query.value ? [] : featured_stories(stories.value))

// Every matching story (including featured ones again), grouped per book. A reference may be
// typed in the UI's book names or the translation's
const groups = computed(() => stories_by_book(search_stories(stories.value, query.value, heading,
    [ui_names_bible.value, names_bible.value])))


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
