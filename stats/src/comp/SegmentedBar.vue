
<template lang="pug">

//- One whole split into parts: a tall segmented bar with shares inside, names in the legend
.segmented
    .label {{ label }}
    .bar(v-if="total" role="img" :aria-label="aria_label")
        .part(v-for="(part, i) in parts" :key="part.label" v-show="part.value > 0"
                :style="{flex: part.value, background: color(i)}"
                :title="`${part.label}: ${part.value.toLocaleString('en')} (${share(part.value)})`")
            span(v-if="part.value / total >= MIN_LABEL_SHARE") {{ share(part.value) }}
    p.empty(v-else) Nothing in this range
    .legend(v-if="total")
        span.key(v-for="(part, i) in parts" :key="part.label")
            span.swatch(:style="{background: color(i)}")
            | {{ part.label }}
            span.count {{ part.value.toLocaleString('en') }}

</template>


<script setup lang="ts">

import {computed} from 'vue'

import {format_percent} from '../labels.ts'


// A part of the whole
export interface Part {
    label:string
    value:number
}

// The bar's name and its parts (up to three, the categorical slots validated all-pairs)
const props = defineProps<{
    label:string
    parts:Part[]
}>()

// Below this share a block is too narrow for its percentage, which stays in the legend/tooltip
const MIN_LABEL_SHARE = 0.12

// The whole
const total = computed(() => props.parts.reduce((sum, part) => sum + part.value, 0))

// Every part's name, amount and share, for screen readers
const aria_label = computed(() => {
    return `${props.label}: ` + props.parts.map(part => {
        return `${part.label} ${part.value} (${share(part.value)})`
    }).join(', ')
})


function share(value:number):string{
    // A part's share of the whole
    return format_percent(value, total.value)
}


function color(index:number):string{
    // A part's categorical slot, in fixed order
    return `var(--series-${index + 1})`
}

</script>


<style lang="sss" scoped>

.segmented
    margin-bottom: 16px
    &:last-child
        margin-bottom: 0

.label
    color: var(--text-secondary)
    font-size: 13px
    margin-bottom: 6px

.bar
    display: flex
    gap: 2px
    height: 28px

.part
    min-width: 2px
    border-radius: 4px
    display: flex
    align-items: center
    padding-left: 8px
    color: #ffffff
    font-size: 12px
    font-weight: 600
    overflow: visible
    white-space: nowrap

.legend
    display: flex
    flex-wrap: wrap
    gap: 4px 16px
    margin-top: 6px
    font-size: 12px
    color: var(--text-secondary)

.key
    display: inline-flex
    align-items: center
    gap: 6px

.swatch
    width: 10px
    height: 10px
    border-radius: 2px

.count
    color: var(--text-muted)
    font-variant-numeric: tabular-nums

.empty
    color: var(--text-muted)
    margin: 0

</style>
