
<template lang="pug">

.page
    header.top
        div
            h1 Paper Bible stats
            p.meta(v-if="snapshot")
                | {{ snapshot.project }} · data as of {{ fetched_label }}
        button.refresh(:disabled="loading" @click="load(true)")
            | {{ loading ? 'Fetching…' : 'Refresh data' }}

    //- The one filter row, scoping everything below it
    nav.filters(v-if="snapshot" aria-label="Date range")
        button(v-for="option in PRESETS" :key="option.id" :aria-pressed="preset === option.id"
                @click="preset = option.id")
            | {{ option.label }}
        span.range {{ range_label }}

    p.error(v-if="error" role="alert") {{ error }}
    p.loading(v-if="!snapshot && loading") Fetching from Firestore…

    main(v-if="snapshot && now && prev_now" :class="{stale: loading}")

        //- Headline figures
        section.tiles
            StatTile(hero label="Designs created" :value="format_count(now.designs)"
                :delta="delta(now.designs, prev_now.designs)")
            StatTile(label="Designers" :value="format_count(now.designers)"
                :delta="delta(now.designers, prev_now.designers)")
            StatTile(label="PDFs built" :value="format_count(now.builds)"
                :delta="delta(now.builds, prev_now.builds)")
            StatTile(label="Pages built" :value="format_count(now.pages_built)"
                :delta="delta(now.pages_built, prev_now.pages_built)")
            StatTile(label="Build success"
                :value="format_percent(now.builds, now.builds + now.builds_failed)"
                :note="`${now.builds_failed.toLocaleString('en')} failed`")

        .grid

            StatCard(wide title="Activity" :subtitle="`Per ${range.unit}`")
                ChartLines(:starts="series.starts" :unit="range.unit" :series="lines")

            StatCard(title="Languages"
                    :subtitle="`${now.languages.length} languages · a bilingual design counts for both`")
                ChartBars(:items="language_items" :total="now.designs")

            StatCard(title="Translations" :subtitle="`${now.translations.length} translations`")
                ChartBars(:items="translation_items" :total="now.designs")

            StatCard(title="Design types" subtitle="As chosen in the new-design wizard")
                ChartBars(:items="type_items" :total="now.designs")

            StatCard(title="Design choices")
                SegmentedBar(v-for="split in choice_splits" :key="split.label"
                    :label="split.label" :parts="split.parts")

            StatCard(title="Printing" subtitle="Where each design is set up to be printed")
                ChartBars(:items="service_items" :total="now.designs")

            StatCard(title="Book sizes")
                ChartBars(:items="size_items" :total="now.designs")

            StatCard(title="Engagement" subtitle="Of the designs and designers in this range")
                .figures
                    StatTile(label="Designs built at least once"
                        :value="format_percent(now.designs_built, now.designs)"
                        :note="`${now.designs_built.toLocaleString('en')} of ${now.designs.toLocaleString('en')}`")
                    StatTile(label="Designers who made another"
                        :value="format_percent(now.repeat_designers, now.designers)"
                        :note="`${now.repeat_designers.toLocaleString('en')} people`")
                    StatTile(label="Shared with a co-editor" :value="format_count(now.shared_designs)"
                        :delta="delta(now.shared_designs, prev_now.shared_designs)")
                    StatTile(label="Copies kept of others' PDFs" :value="format_count(now.copies)"
                        :delta="delta(now.copies, prev_now.copies)")

            StatCard(title="Pages per PDF" subtitle="Published builds in this range")
                ChartColumns(:items="now.page_bins" label="Published PDFs by page count")

            StatCard(title="Compiling" subtitle="Interior compiles, from compile_stats")
                SegmentedBar(v-for="split in compile_splits" :key="split.label"
                    :label="split.label" :parts="split.parts")
                .figures
                    StatTile(label="Browser, median / p90"
                        :value="`${format_seconds(now.browser.median_ms)} / ${format_seconds(now.browser.p90_ms)}`"
                        :note="`${format_percent(now.browser.failed, now.browser.count)} failed`")
                    StatTile(label="Server, median / p90"
                        :value="`${format_seconds(now.server.median_ms)} / ${format_seconds(now.server.p90_ms)}`"
                        :note="`${format_percent(now.server.failed, now.server.count)} failed`")

            StatCard(title="Server load")
                .figures
                    StatTile(label="PDFs the server built" :value="format_count(now.builds_by_server)"
                        :note="`${format_percent(now.builds_by_server, now.builds)} of PDFs`")
                    StatTile(label="Server previews" :value="format_count(now.previews)"
                        :note="`${format_percent(now.previews_failed, now.previews)} failed`")
                .switches(v-if="now.mode_switches.length")
                    h4 Devices switched to server compiles
                    ChartBars(:items="switch_items" :total="switch_total" :limit="5")
                    p.note(v-if="now.mode_reverts")
                        | {{ now.mode_reverts }} later switched back to the browser

</template>


<script setup lang="ts">

import {computed, onMounted, ref} from 'vue'

import ChartBars, {type BarItem} from './comp/ChartBars.vue'
import ChartColumns from './comp/ChartColumns.vue'
import ChartLines, {type LineSeries} from './comp/ChartLines.vue'
import SegmentedBar, {type Part} from './comp/SegmentedBar.vue'
import StatCard from './comp/StatCard.vue'
import StatTile from './comp/StatTile.vue'
import {activity, make_range, summarise, type RangePreset, type Ranked} from './aggregate.ts'
import {make_delta} from './deltas.ts'
import {format_count, format_percent, format_reason, format_seconds, language_label,
    service_label, size_label, translation_label, type_label} from './labels.ts'
import type {Snapshot} from './types.ts'


// The date-range presets, as the filter row lists them
const PRESETS:{id:RangePreset, label:string, period:string}[] = [
    {id: '7d', label: 'Last 7 days', period: 'prior 7 days'},
    {id: '30d', label: 'Last 30 days', period: 'prior 30 days'},
    {id: '90d', label: 'Last 90 days', period: 'prior 90 days'},
    {id: 'all', label: 'All time', period: ''},
]

// Loaded data, request state and the chosen range
const snapshot = ref<Snapshot|null>(null)
const loading = ref(false)
const error = ref<string|null>(null)
const preset = ref<RangePreset>('30d')

// The range resolved against the snapshot's own fetch time (so figures are as of the data)
const range = computed(() => {
    const data = snapshot.value
    const earliest = Math.min(...(data?.designs.map(row => row.created) ?? []), Date.now())
    return make_range(preset.value, data?.fetched ?? Date.now(), earliest)
})

// Figures for the range, and for the period before it ("all time" has none, so deltas hide)
const now = computed(() => {
    return snapshot.value ? summarise(snapshot.value, range.value.start, range.value.end) : null
})
const prev_now = computed(() => {
    const prev = range.value.prev
    if (!snapshot.value){
        return null
    }
    return prev ? summarise(snapshot.value, prev.start, prev.end) : now.value
})

// The activity chart's buckets
const series = computed(() => {
    return snapshot.value ? activity(snapshot.value, range.value)
        : {starts: [], designs: [], builds: []}
})
const lines = computed<LineSeries[]>(() => [
    {name: 'Designs created', color: 'var(--series-1)', values: series.value.designs},
    {name: 'PDFs built', color: 'var(--series-2)', values: series.value.builds},
])

// Ranked lists with display names
const language_items = computed(() => named(now.value?.languages, key => {
    return snapshot.value ? language_label(snapshot.value, key) : {label: key, sub: ''}
}))
const translation_items = computed(() => named(now.value?.translations, key => {
    return snapshot.value ? translation_label(snapshot.value, key) : {label: key, sub: ''}
}))
const type_items = computed(() => named(now.value?.types, key => ({label: type_label(key)})))
const service_items = computed(() => {
    return named(now.value?.services, key => ({label: service_label(key)}))
})
const size_items = computed(() => named(now.value?.sizes, key => ({label: size_label(key)})))
const switch_items = computed(() => {
    return named(now.value?.mode_switches, key => ({label: format_reason(key)}))
})
const switch_total = computed(() => {
    return (now.value?.mode_switches ?? []).reduce((sum, item) => sum + item.count, 0)
})

// Two-way splits of the range's designs, and of its compiles
const choice_splits = computed<{label:string, parts:Part[]}[]>(() => {
    const figures = now.value
    if (!figures){
        return []
    }
    return [
        {label: 'Editor', parts: [
            {label: 'Simple', value: figures.simple_mode},
            {label: 'Full', value: figures.designs - figures.simple_mode},
        ]},
        {label: 'Format', parts: [
            {label: 'Bound book', value: figures.designs - figures.booklets},
            {label: 'Folded booklet', value: figures.booklets},
        ]},
        {label: 'Bibles', parts: [
            {label: 'One', value: figures.designs - figures.bilingual},
            {label: 'Two (bilingual)', value: figures.bilingual},
        ]},
    ]
})
const compile_splits = computed<{label:string, parts:Part[]}[]>(() => {
    const figures = now.value
    if (!figures){
        return []
    }
    return [
        {label: 'Engine', parts: [
            {label: 'Browser', value: figures.browser.count},
            {label: 'Server', value: figures.server.count},
        ]},
        {label: 'Device', parts: [
            {label: 'Desktop', value: figures.compiles_with_device - figures.compiles_mobile},
            {label: 'Phone or tablet', value: figures.compiles_mobile},
        ]},
    ]
})

// The selected range in words
const range_label = computed(() => {
    const format = (time:number) => new Date(time).toLocaleDateString('en-GB',
        {day: 'numeric', month: 'short', year: 'numeric'})
    return `${format(range.value.start)} – ${format(range.value.end)}`
})

// When the data was fetched
const fetched_label = computed(() => {
    return snapshot.value ? new Date(snapshot.value.fetched).toLocaleString('en-GB',
        {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : ''
})


function named(items:Ranked[]|undefined, name:(key:string) => {label:string, sub?:string})
        :BarItem[]{
    // Ranked rows with their display names attached
    return (items ?? []).map(item => ({...item, ...name(item.key)}))
}


function delta(current:number, previous:number){
    // A tile's change on the previous period (none for "all time")
    const period = PRESETS.find(option => option.id === preset.value)?.period ?? ''
    return range.value.prev ? make_delta(current, previous, period) : null
}


async function load(refresh:boolean):Promise<void>{
    // Get the cached snapshot, or refetch it from Firestore
    loading.value = true
    error.value = null
    try {
        const response = await fetch('/api/snapshot', refresh
            ? {method: 'POST', headers: {'x-stats-refresh': '1'}} : {})
        const body = await response.json() as Snapshot|{error:string}
        if ('error' in body){
            throw new Error(body.error)
        }
        snapshot.value = body
    } catch (caught){
        error.value = caught instanceof Error ? caught.message : String(caught)
    } finally {
        loading.value = false
    }
}


// Load the cached snapshot on open
onMounted(() => void load(false))

</script>


<style lang="sss" scoped>

.page
    max-width: 1280px
    margin: 0 auto
    padding: 24px 16px 48px

.top
    display: flex
    flex-wrap: wrap
    justify-content: space-between
    align-items: flex-start
    gap: 12px

h1
    margin: 0
    font-size: 22px
    font-weight: 600

.meta
    margin: 2px 0 0
    color: var(--text-secondary)

.refresh
    padding: 8px 14px
    border-radius: 8px
    border: 1px solid var(--border)
    background: var(--surface)
    cursor: pointer
    &:disabled
        opacity: 0.6
        cursor: default

.filters
    display: flex
    flex-wrap: wrap
    align-items: center
    gap: 6px
    margin: 20px 0
    button
        padding: 6px 12px
        border-radius: 999px
        border: 1px solid var(--border)
        background: var(--surface)
        cursor: pointer
        &:hover
            background: var(--hover)
        &[aria-pressed="true"]
            background: var(--text-primary)
            color: var(--surface)
            border-color: var(--text-primary)

.range
    margin-left: 8px
    color: var(--text-muted)
    font-size: 13px

.error
    padding: 12px 16px
    border-radius: 8px
    border: 1px solid var(--critical)
    color: var(--critical)

.loading
    color: var(--text-secondary)

main
    transition: opacity 0.2s
    &.stale
        opacity: 0.5

.tiles
    display: flex
    flex-wrap: wrap
    align-items: flex-end
    gap: 20px 48px
    margin-bottom: 24px

.grid
    display: grid
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr))
    gap: 16px

.figures
    display: grid
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr))
    gap: 16px
    margin-top: 16px
    &:first-child
        margin-top: 0

.switches
    margin-top: 20px
    h4
        margin: 0 0 8px
        font-size: 13px
        font-weight: 500
        color: var(--text-secondary)

.note
    margin: 8px 0 0
    color: var(--text-muted)
    font-size: 12px

</style>
