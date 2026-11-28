
<template lang='pug'>

//- Predefined picture-story picker: a "write your own" escape hatch pinned at the top, then the
//- featured stories, then every story grouped per book (chronological), with thumbnails and the
//- same search as the new design wizard's story list
v-dialog(:model-value='modelValue' @update:model-value='close' max-width='520'
        :fullscreen='is_mobile' scrollable)
    v-card
        v-card-title {{$t("dialog.story_picker.choose")}}
        v-divider
        v-card-text(class='py-0')
            v-progress-circular(v-if='loading' indeterminate color='secondary' class='my-8')
            p(v-else-if='error' class='text-body-small text-error my-4') {{ error }}
            template(v-else)
                v-text-field(v-model='search' :placeholder='$t("common.search")'
                        density='compact' hide-details clearable class='mt-4 mb-2')
                    template(#prepend-inner)
                        app-icon(name='search')
                v-list(density='compact' bg-color='transparent')
                    v-list-item(@click='select_custom' color='primary' density='compact')
                        template(#prepend)
                            app-icon(name='edit')
                        v-list-item-title {{$t("dialog.story_picker.write_own")}}
                    v-list-subheader.group-heading(v-if='featured.length' class='mt-2')
                        | {{$t("common.significant_stories")}}
                    v-list-item(v-for='story of featured' :key='"sig_" + story.id'
                            density='compact' @click='select_story(story)')
                        template(#prepend)
                            img.thumb(v-if='thumbs[story.id]' :src='thumbs[story.id]' alt=''
                                loading='lazy')
                        v-list-item-title {{ heading(story) }}
                        v-list-item-subtitle {{ story_reference_label(story, names_bible) }}
                    template(v-for='group of groups' :key='group.book')
                        v-list-subheader.group-heading(class='mt-2') {{ book_name(group.book) }}
                        v-list-item(v-for='story of group.stories' :key='story.id'
                                density='compact' @click='select_story(story)')
                            template(#prepend)
                                img.thumb(v-if='thumbs[story.id]' :src='thumbs[story.id]'
                                    alt='' loading='lazy')
                            v-list-item-title {{ heading(story) }}
                            v-list-item-subtitle {{ story_reference_label(story, names_bible) }}
        v-card-actions
            v-spacer
            v-btn(@click='close') {{$t("common.cancel")}}

</template>


<script lang='ts' setup>

import {ref, computed, watch} from 'vue'
import {useI18n} from '@/services/i18n'

import {default_bible} from '@/services/blueprints'
import {blue} from '@/services/state'
import {ensure_bible_books_loaded} from '@/services/content'
import {report_error} from '@/services/errors'
import {STORY_COLLECTION, fetch_stories, fetch_image_credits, fetch_section_images,
    fetch_hidden_images, story_reference_label, story_thumb, story_list_headings}
    from '@/services/stories'
import {hide_god_images} from '@/services/images_of_god'
import {featured_stories, story_query, search_stories, stories_by_book}
    from '@/services/story_list'
import {use_is_mobile} from '@/services/display'
import {use_ui_book_names} from '@/services/ui_books'

import type {Story} from '@/services/stories'


// modelValue-controlled dialog (mirrors DialogShareVersion.vue), plus a choice made by the user
const props = defineProps<{modelValue:boolean}>()
const emit = defineEmits<{
    (event:'update:modelValue', value:boolean):void
    (event:'select-story', story:Story):void
    (event:'select-custom'):void
}>()

const {t, locale} = useI18n()

// Fullscreen on mobile (scrollable picker)
const is_mobile = use_is_mobile()


// Loaded data (fetched once per dialog open, cached across opens by the service module)
const loading = ref(false)
const error = ref('')
const stories = ref<Story[]>([])
// Each story's thumbnail URL by story id (absent for a story with no picture)
const thumbs = ref<Record<string, string>>({})
// Whether images of God were hidden when the thumbnails were picked, so they're picked again
// once that changes
let thumbs_hid_god = false

// The text typed into the search field (null once cleared)
const search = ref<string|null>('')


// Fetch the story list + thumbnails whenever the dialog opens, and start each open unsearched
watch(() => props.modelValue, async open => {
    if (!open){
        return
    }
    search.value = ''
    if (stories.value.length && thumbs_hid_god === hide_god_images.value){
        return
    }
    loading.value = true
    error.value = ''
    try {
        // Credits too, so a story picked here can credit its images straight away
        thumbs_hid_god = hide_god_images.value
        const [fetched_stories, section_images, hidden] = await Promise.all([fetch_stories(),
            fetch_section_images(STORY_COLLECTION), fetch_hidden_images(), fetch_image_credits()])
        thumbs.value = Object.fromEntries(fetched_stories
            .map(story => [story.id, story_thumb(story, STORY_COLLECTION, section_images, hidden)])
            .filter((entry):entry is [string, string] => entry[1] !== null))
        stories.value = fetched_stories
    } catch (err){
        error.value = t("common.story_list_failed")
        report_error('silent', err, {context: {stage: 'picture_story_list'}})
    } finally {
        loading.value = false
    }
}, {immediate: true})


// Each story's heading in the UI's language where there is one (see story_list_headings), by id.
// The story picked is still the stored one, headed in its book's language once it's added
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


// The design's first translation (what a picked story is headed in), whose names a reference may
// be typed in, its local names loaded
const design_bible = computed(() => blue.bibles[0] ?? default_bible())
watch(design_bible, bible => void ensure_bible_books_loaded(bible), {immediate: true})

// Books named in the UI's language, which a reference may be typed in too
const {names_bible, book_name} = use_ui_book_names(locale, () => design_bible.value)


// The search text normalised for matching
const query = computed(() => story_query(search.value))

// The featured stories, hidden while searching as they'd otherwise show twice in the results
const featured = computed(() => query.value ? [] : featured_stories(stories.value))

// Every matching story (including featured ones again), grouped per book
const groups = computed(() => stories_by_book(search_stories(stories.value, query.value, heading,
    [names_bible.value, design_bible.value])))


// Methods

const select_story = (story:Story) => {
    emit('select-story', story)
    emit('update:modelValue', false)
}

const select_custom = () => {
    emit('select-custom')
    emit('update:modelValue', false)
}

const close = () => {
    emit('update:modelValue', false)
}

</script>


<style lang='sss' scoped>

// Sized as the new design wizard's story list: rows sit close together, so the thumbnails stack
// with only a 4px gap between them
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
