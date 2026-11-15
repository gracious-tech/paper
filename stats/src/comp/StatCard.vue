
<template lang="pug">

//- A titled card holding one chart or a group of figures
section.card(:class="{wide}")
    header
        h3 {{ title }}
        p.subtitle(v-if="subtitle") {{ subtitle }}
    slot

</template>


<script setup lang="ts">

// A dashboard card: title, optional subtitle, content
defineProps<{
    title:string
    subtitle?:string
    wide?:boolean  // spans the whole grid row
}>()

</script>


<style lang="sss" scoped>

.card
    background: var(--surface)
    border: 1px solid var(--border)
    border-radius: 12px
    padding: 16px 20px 20px
    min-width: 0
    &.wide
        grid-column: 1 / -1

header
    margin-bottom: 12px

h3
    margin: 0
    font-size: 15px
    font-weight: 600

.subtitle
    margin: 2px 0 0
    color: var(--text-secondary)
    font-size: 13px

</style>
