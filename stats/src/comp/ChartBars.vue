
<template lang="pug">

//- Ranked horizontal bars, one series, value at each tip (so the rows are their own table)
.bars
    p.empty(v-if="!items.length") Nothing in this range
    .row(v-for="item in visible" :key="item.key")
        .name
            span.label {{ item.label }}
            span.sub(v-if="item.sub") {{ item.sub }}
        .track
            .bar(:style="{width: `${bar_percent(item.count)}%`}")
        .value
            strong {{ item.count.toLocaleString('en') }}
            span.share {{ format_percent(item.count, total) }}
    button.more(v-if="items.length > limit" @click="expanded = !expanded")
        | {{ expanded ? 'Show fewer' : `Show all ${items.length}` }}

</template>


<script setup lang="ts">

import {computed, ref} from 'vue'

import {format_percent} from '../labels.ts'


// One ranked row
export interface BarItem {
    key:string
    label:string
    sub?:string
    count:number
}

// Rows (already ranked), the total each share is of, and how many show before "Show all"
const props = withDefaults(defineProps<{
    items:BarItem[]
    total:number
    limit?:number
}>(), {limit: 8})

// Whether every row is showing
const expanded = ref(false)

// The rows on screen
const visible = computed(() => expanded.value ? props.items : props.items.slice(0, props.limit))

// The longest bar's count, which fills the track
const max = computed(() => Math.max(1, ...props.items.map(item => item.count)))


function bar_percent(count:number):number{
    // A bar's length as a percent of the track (never so short it vanishes)
    return Math.max(1, count / max.value * 100)
}

</script>


<style lang="sss" scoped>

// Name and value on one line, the bar full width beneath them
.row
    display: grid
    grid-template-columns: 1fr auto
    align-items: end
    gap: 2px 12px
    padding: 5px 6px
    margin: 0 -6px
    border-radius: 6px
    &:hover
        background: var(--hover)

.name
    min-width: 0
    display: flex
    flex-direction: column

.label
    overflow-wrap: anywhere

.sub
    color: var(--text-muted)
    font-size: 12px
    overflow-wrap: anywhere

.track
    grid-column: 1 / -1
    grid-row: 2
    height: 10px

.bar
    height: 100%
    background: var(--series-1)
    border-radius: 0 4px 4px 0

.value
    text-align: right
    font-variant-numeric: tabular-nums
    white-space: nowrap
    strong
        font-weight: 600

.share
    display: inline-block
    width: 3.2em
    color: var(--text-muted)
    font-size: 12px

.more
    margin-top: 8px
    padding: 4px 0
    border: none
    background: none
    color: var(--text-secondary)
    text-decoration: underline
    cursor: pointer

.empty
    color: var(--text-muted)
    margin: 0

</style>
