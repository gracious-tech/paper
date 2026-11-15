
<template lang="pug">

//- Counts over time, one line per series on one shared axis, with a crosshair readout
.lines
    .legend
        span.key(v-for="item in series" :key="item.name")
            svg(width="16" height="8" aria-hidden="true")
                line(x1="1" y1="4" x2="15" y2="4" :stroke="item.color" stroke-width="2"
                    stroke-linecap="round")
            | {{ item.name }}
    .plot(ref="plot_el")
        svg(:width="width" :height="HEIGHT" role="img" :aria-label="aria_label" tabindex="0"
                @pointermove="on_pointer" @pointerleave="hover = null" @keydown="on_key"
                @blur="hover = null")
            //- Gridlines and y ticks
            g(v-for="tick in ticks" :key="tick")
                line(:x1="LEFT" :x2="width - RIGHT" :y1="y(tick)" :y2="y(tick)"
                    :stroke="tick === 0 ? 'var(--axis)' : 'var(--grid)'" stroke-width="1")
                text.tick(:x="LEFT - 8" :y="y(tick) + 4" text-anchor="end") {{ tick.toLocaleString('en') }}
            //- X labels
            text.tick(v-for="i in x_label_indexes" :key="i" :x="x(i)" :y="HEIGHT - 6"
                :text-anchor="i === 0 ? 'start' : i === starts.length - 1 ? 'end' : 'middle'")
                | {{ short_date(starts[i] ?? 0) }}
            //- The lines
            path(v-for="item in series" :key="item.name" :d="path(item.values)" fill="none"
                :stroke="item.color" stroke-width="2" stroke-linejoin="round"
                stroke-linecap="round")
            //- Crosshair and markers at the hovered bucket
            g(v-if="hover !== null")
                line(:x1="x(hover)" :x2="x(hover)" :y1="TOP" :y2="HEIGHT - BOTTOM"
                    stroke="var(--axis)" stroke-width="1")
                circle(v-for="item in series" :key="item.name" :cx="x(hover)"
                    :cy="y(item.values[hover] ?? 0)" r="4" :fill="item.color"
                    stroke="var(--surface)" stroke-width="2")
        .tooltip(v-if="hover !== null" :style="tooltip_style")
            .when {{ long_date(starts[hover] ?? 0) }}
            .row(v-for="item in series" :key="item.name")
                svg(width="12" height="8" aria-hidden="true")
                    line(x1="1" y1="4" x2="11" y2="4" :stroke="item.color" stroke-width="2"
                        stroke-linecap="round")
                strong {{ (item.values[hover] ?? 0).toLocaleString('en') }}
                span {{ item.name }}
    button.toggle(@click="show_table = !show_table")
        | {{ show_table ? 'Hide table' : 'Show table' }}
    .table_wrap(v-if="show_table")
        table
            thead
                tr
                    th {{ unit === 'day' ? 'Day' : 'Week of' }}
                    th(v-for="item in series" :key="item.name") {{ item.name }}
            tbody
                tr(v-for="(start, i) in starts" :key="start")
                    td {{ short_date(start) }}
                    td(v-for="item in series" :key="item.name") {{ item.values[i] ?? 0 }}

</template>


<script setup lang="ts">

import {computed, onBeforeUnmount, onMounted, ref} from 'vue'

import type {BucketUnit} from '../aggregate.ts'


// One line
export interface LineSeries {
    name:string
    color:string
    values:number[]
}

// Bucket start times, how long a bucket is, and a value per bucket for each series
const props = defineProps<{
    starts:number[]
    unit:BucketUnit
    series:LineSeries[]
}>()

// Plot geometry (px): total height and the margins holding ticks and labels
const HEIGHT = 240
const TOP = 12
const BOTTOM = 26
const LEFT = 40
const RIGHT = 12

// Measured width, the hovered bucket and whether the table view is open
const plot_el = ref<HTMLElement|null>(null)
const width = ref(640)
const hover = ref<number|null>(null)
const show_table = ref(false)

// Track the container's width so the SVG fills it
let observer:ResizeObserver|null = null
onMounted(() => {
    observer = new ResizeObserver(entries => {
        width.value = Math.max(240, Math.floor(entries[0]?.contentRect.width ?? 640))
    })
    if (plot_el.value){
        observer.observe(plot_el.value)
    }
})
onBeforeUnmount(() => observer?.disconnect())

// Round y ticks: about four steps of 1, 2 or 5 × a power of ten, reaching past the top value
const ticks = computed(() => {
    const top = Math.max(1, ...props.series.flatMap(item => item.values))
    const raw_step = top / 4
    const power = 10 ** Math.floor(Math.log10(raw_step))
    const step = Math.max(1, [1, 2, 5, 10].map(m => m * power).find(s => s >= raw_step) ?? power)
    const list:number[] = []
    for (let tick = 0; tick < top + step; tick += step){
        list.push(tick)
    }
    return list
})

// Which buckets get an x label: about one per 110px, always the first and last
const x_label_indexes = computed(() => {
    const count = props.starts.length
    const wanted = Math.max(2, Math.floor(width.value / 110))
    const every = Math.max(1, Math.ceil(count / wanted))
    const list = props.starts.map((_, i) => i).filter(i => i % every === 0)
    if (count > 1 && list.at(-1) !== count - 1){
        // Drop a label too close to the last one rather than let them collide
        if ((list.at(-1) ?? 0) > count - 1 - every / 2){
            list.pop()
        }
        list.push(count - 1)
    }
    return list
})

// The chart's accessible summary
const aria_label = computed(() => {
    return props.series.map(item => {
        return `${item.name}: ${item.values.reduce((a, b) => a + b, 0)} in total`
    }).join('; ') + '. Use the arrow keys to read each bucket, or open the table.'
})

// Where the tooltip sits: beside the crosshair, on whichever side has room
const tooltip_style = computed(() => {
    const at = x(hover.value ?? 0)
    return at > width.value / 2
        ? {right: `${width.value - at + 12}px`}
        : {left: `${at + 12}px`}
})


function x(index:number):number{
    // A bucket's x position
    const count = props.starts.length
    const plot_width = width.value - LEFT - RIGHT
    return count > 1 ? LEFT + index * plot_width / (count - 1) : LEFT + plot_width / 2
}


function y(value:number):number{
    // A value's y position
    const top_tick = ticks.value.at(-1) ?? 1
    return TOP + (HEIGHT - TOP - BOTTOM) * (1 - value / top_tick)
}


function path(values:number[]):string{
    // A series' line
    return values.map((value, i) => `${i ? 'L' : 'M'}${x(i)},${y(value)}`).join('')
}


function on_pointer(event:PointerEvent):void{
    // Snap the crosshair to the bucket nearest the pointer
    const count = props.starts.length
    const plot_width = width.value - LEFT - RIGHT
    const left = (event.currentTarget as Element).getBoundingClientRect().left
    const index = count > 1
        ? Math.round((event.clientX - left - LEFT) / plot_width * (count - 1)) : 0
    hover.value = Math.min(count - 1, Math.max(0, index))
}


function on_key(event:KeyboardEvent):void{
    // Step the crosshair with the arrow keys
    const count = props.starts.length
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft'){
        event.preventDefault()
        const step = event.key === 'ArrowRight' ? 1 : -1
        hover.value = Math.min(count - 1, Math.max(0, (hover.value ?? (step > 0 ? -1 : count))
            + step))
    }
}


function short_date(time:number):string{
    // An axis/table date, e.g. "15 Nov"
    return new Date(time).toLocaleDateString('en-GB', {day: 'numeric', month: 'short'})
}


function long_date(time:number):string{
    // A tooltip date, e.g. "Sat 15 Nov" or "Week of 10 Nov"
    return props.unit === 'day'
        ? new Date(time).toLocaleDateString('en-GB',
            {weekday: 'short', day: 'numeric', month: 'short'})
        : `Week of ${short_date(time)}`
}

</script>


<style lang="sss" scoped>

.legend
    display: flex
    gap: 16px
    margin-bottom: 8px
    font-size: 13px
    color: var(--text-secondary)

.key
    display: inline-flex
    align-items: center
    gap: 6px

.plot
    position: relative

svg
    display: block
    outline: none
    &:focus-visible
        outline: 2px solid var(--series-1)
        outline-offset: 2px
        border-radius: 4px

.tick
    font-size: 11px
    fill: var(--text-muted)
    font-variant-numeric: tabular-nums

.tooltip
    position: absolute
    top: 8px
    pointer-events: none
    background: var(--surface)
    border: 1px solid var(--border)
    border-radius: 8px
    padding: 8px 10px
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12)
    font-size: 12px
    white-space: nowrap

.when
    color: var(--text-secondary)
    margin-bottom: 4px

.row
    display: flex
    align-items: center
    gap: 6px
    strong
        font-size: 13px
        min-width: 2em
    span
        color: var(--text-secondary)

.toggle
    margin-top: 8px
    padding: 4px 0
    border: none
    background: none
    color: var(--text-secondary)
    text-decoration: underline
    cursor: pointer

.table_wrap
    overflow-x: auto
    max-height: 320px
    margin-top: 8px

table
    border-collapse: collapse
    font-variant-numeric: tabular-nums
    font-size: 13px

th, td
    padding: 4px 16px 4px 0
    text-align: left
    border-bottom: 1px solid var(--grid)

th
    color: var(--text-secondary)
    font-weight: 500

</style>
