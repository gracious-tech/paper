
<template lang='pug'>

div.examples(:class='{inline}')

    h2 {{ $t("display.examples.heading") }}
    p.intro {{ $t("display.examples.intro") }}

    //- Inline (within the mobile designs list) the navbar's "New" is already right there
    div.new(v-if='!inline')
        v-btn(@click='create_new' variant='flat' color='secondary' size='large')
            | {{ $t("display.examples.create_new") }}

    div.grid
        div.card(v-for='example of cards' :key='example.id' @click='create(example.id)'
                :class='{creating: creating === example.id}')
            h3(v-if='example.pill') {{ example.pill }}
            img(:src='example.image' alt='')
            div.blurb {{ example.blurb }}
            v-progress-circular(v-if='creating === example.id' indeterminate color='secondary')

</template>


<script lang='ts' setup>

import {computed, ref} from 'vue'
import {useI18n} from '@/services/i18n'
import {useRouter} from 'vue-router'

import {create_example_design} from '@/services/examples'
import {EXAMPLE_DESIGNS, example_label, example_at_home} from '@/services/example_designs'
import {example_image} from '@/services/example_images'
import {hide_god_images} from '@/services/images_of_god'
import {state, report_failure} from '@/services/state'


// Example designs the empty preview pane offers — clicking one creates and opens a real design
// pre-filled to match (see services/examples.ts). Shown whenever the designs list itself is
// showing (not just when it's empty) so existing users can discover them too. On mobile, where
// there's no preview pane, ViewDesigns embeds them `inline` at the bottom of the list instead
defineProps<{inline?:boolean}>()

const {t, locale} = useI18n()
const router = useRouter()


// The example cards (a picture of the cover with its title in the UI's language, and the
// translated blurb shown below it), the print-at-home booklets first. The first of each kind
// carries a pill naming how it's printed, which stays above that card wherever the row wraps
const cards = computed(() => {
    const home = EXAMPLE_DESIGNS.filter(example_at_home)
    const pro = EXAMPLE_DESIGNS.filter(example => !example_at_home(example))
    return [...home, ...pro].map(example => ({
        id: example.id,
        image: example_image(example.id, locale.value, hide_god_images.value),
        ...example_label(example.id, t),
        pill: example === home[0] ? t("options.paper.service_home")
            : example === pro[0] ? t("display.examples.print_professionally") : null,
    }))
})


// Which example is currently being created (disables the rest while in flight)
const creating = ref(null as string|null)


// Start from scratch instead — opens the new-design wizard (same entry point as the navbar's
// "New" button; the wizard creates the design and routes to it itself on finish)
const create_new = () => {
    state.new_design = true
}


// Create and open the clicked example
const create = async (id:string) => {
    if (creating.value){
        return
    }
    creating.value = id
    try {
        const design_id = await create_example_design(id, t)
        await router.push({name: 'design', params: {id: design_id}})
    } catch (error){
        report_failure(error, t("common.create_design_failed"))
    } finally {
        creating.value = null
    }
}

</script>


<style lang='sss' scoped>

.examples
    width: 100%
    height: 100%
    overflow: auto
    padding: 48px
    // Cards size to this pane, not the viewport (the app column beside it has a fixed width)
    container: examples / inline-size
    color: rgb(var(--v-theme-on-surface))
    background-color: rgb(var(--v-theme-surface))

h2
    margin-bottom: 12px
    text-align: center

.intro
    color: rgba(var(--v-theme-on-surface), 0.7)
    margin-bottom: 24px
    text-align: center

.new
    display: flex
    justify-content: center
    margin-bottom: 24px

// A quiet pill naming how the cards from here on are printed, not a heading competing with the
// page's own. It sits in the row gap above its card (so every row's cards stay level, whichever
// card it lands on), centred over that card. Its tint is laid over the surface colour, so the
// card's hover highlight can't show through where it overlaps the card
h3
    position: absolute
    z-index: 1
    bottom: calc(100% - 6px)
    left: 50%
    transform: translateX(-50%)
    padding: 4px 12px
    white-space: nowrap
    border-radius: 999px
    font-size: 0.8rem
    font-weight: 500
    letter-spacing: 0.08em
    text-transform: uppercase
    color: rgba(var(--v-theme-on-surface), 0.7)
    background: linear-gradient(rgba(var(--v-theme-on-surface), 0.06),
        rgba(var(--v-theme-on-surface), 0.06)), rgb(var(--v-theme-surface))

// One, two or three columns of cards as the pane widens (never more), each column at most 360px
// wide and the whole grid centred. Every row gap, and the space above the first row, has room
// for a pill (see h3)
.grid
    display: grid
    grid-template-columns: minmax(0, 360px)
    justify-content: center
    gap: 40px 16px
    padding-top: 28px

    @container examples (min-width: 640px)
        grid-template-columns: repeat(2, minmax(0, 360px))

    @container examples (min-width: 980px)
        grid-template-columns: repeat(3, minmax(0, 360px))

.card
    position: relative
    cursor: pointer
    border-radius: 8px
    transition: transform 0.15s ease
    padding: 12px

    &:hover
        background-color: rgba(var(--v-theme-primary), 0.08)

    &.creating
        pointer-events: none

    img
        display: block
        width: 100%
        aspect-ratio: 6 / 9
        object-fit: cover

    .blurb
        padding: 16px 12px 24px
        font-size: 1.2rem
        text-align: center
        opacity: 0.8
        line-height: 1.2

    .v-progress-circular
        position: absolute
        top: 50%
        left: 50%
        transform: translate(-50%, -50%)

// Embedded in the mobile designs list: flows with the list's own scroll rather than filling a
// pane, one card at a time whatever the screen's width
.examples.inline
    height: auto
    overflow: visible
    padding: 24px 12px
    background-color: transparent

    .grid
        grid-template-columns: minmax(0, 360px)

</style>
