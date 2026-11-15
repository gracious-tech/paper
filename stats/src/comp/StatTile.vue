
<template lang="pug">

//- One figure: label, value, and optionally its change on the previous period
.tile(:class="{hero}")
    .label {{ label }}
    .value {{ value }}
    .delta(v-if="delta" :class="delta.tone")
        span.arrow(aria-hidden="true") {{ arrow }}
        | {{ delta.text }}
    .note(v-else-if="note") {{ note }}

</template>


<script setup lang="ts">

import {computed} from 'vue'

import type {Delta} from '../deltas.ts'


// A stat tile, the dashboard's one hero figure when `hero` is set
const props = defineProps<{
    label:string
    value:string
    delta?:Delta|null
    note?:string
    hero?:boolean
}>()

// The direction marker, so a change never reads by color alone
const arrow = computed(() => {
    const direction = props.delta?.direction
    return direction === 'up' ? '▲ ' : direction === 'down' ? '▼ ' : ''
})

</script>


<style lang="sss" scoped>

.tile
    min-width: 0

.label
    color: var(--text-secondary)
    font-size: 13px

.value
    font-size: 26px
    font-weight: 600
    line-height: 1.2
    margin-top: 2px

.hero .value
    font-size: 52px

.delta, .note
    margin-top: 2px
    font-size: 12px
    color: var(--text-muted)

.delta.good
    color: var(--good-text)

.delta.bad
    color: var(--critical)

.arrow
    font-size: 10px

</style>
