
<template lang="pug">

//- Columns over ordered bins (one series), value on each cap and bin label beneath
.columns(role="table" :aria-label="label")
    .column(v-for="item in items" :key="item.key" role="row")
        .plot
            span.cap(role="cell") {{ item.count.toLocaleString('en') }}
            .bar(:style="{height: `${bar_percent(item.count)}%`}")
        .bin(role="rowheader") {{ item.key }}

</template>


<script setup lang="ts">

import {computed} from 'vue'

import type {Ranked} from '../aggregate.ts'


// Bins in display order, and an accessible name for the chart
const props = defineProps<{
    items:Ranked[]
    label:string
}>()

// The tallest column's count, which fills the plot
const max = computed(() => Math.max(1, ...props.items.map(item => item.count)))


function bar_percent(count:number):number{
    // A column's height as a percent of the plot (zero draws nothing)
    return count / max.value * 100
}

</script>


<style lang="sss" scoped>

.columns
    display: flex
    gap: 2px
    border-bottom: 1px solid var(--axis)
    padding-top: 18px

.column
    flex: 1
    min-width: 0
    display: flex
    flex-direction: column
    align-items: center
    &:hover .bar
        filter: brightness(1.12)

.plot
    height: 140px
    width: 100%
    display: flex
    flex-direction: column
    justify-content: flex-end
    align-items: center

.cap
    font-size: 12px
    font-variant-numeric: tabular-nums
    color: var(--text-secondary)
    margin-bottom: 2px

.bar
    width: min(24px, 70%)
    background: var(--series-1)
    border-radius: 4px 4px 0 0

.bin
    position: relative
    top: 6px
    height: 24px
    font-size: 11px
    color: var(--text-muted)
    white-space: nowrap

</style>
