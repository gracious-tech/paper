
<template lang='pug'>

//- A 16:9 sketch of a page using one chapter number style: grey bars stand in for the text, so
//- it reads the same in every language, while the marker itself is drawn as the book prints it.
//- The title page style is a spread instead, the chapter before ending opposite its page
svg(viewBox='0 0 160 90' class='chapter-thumb' role='img' :aria-label='label')
    rect(x='0.5' y='0.5' width='159' height='89' rx='4' class='paper')
    line(v-if='style_id === "titlepage"' x1='80' y1='1' x2='80' y2='89' class='fold')

    //- The previous chapter's last lines
    rect(v-for='bar of before' :key='bar.y' :x='bar.x' :y='bar.y' :width='bar.width'
        height='3' rx='1.5' class='bar')

    template(v-if='style_id === "divider"')
        line(x1='50' y1='34' x2='71' y2='34' class='rule')
        text(x='80' y='34' class='num') 2
        line(x1='89' y1='34' x2='110' y2='34' class='rule')

    template(v-else-if='style_id === "pill"')
        line(x1='48' y1='34' x2='71' y2='34' class='rule')
        rect(x='71' y='28' width='18' height='12' rx='6' class='ink')
        line(x1='89' y1='34' x2='112' y2='34' class='rule')
        text(x='80' y='34' class='num knockout') 2

    template(v-else-if='style_id === "float"')
        text(x='33' y='43' class='num big') 2

    template(v-else-if='style_id === "inline"')
        text(x='14' y='28.5' class='num lead') 2

    template(v-else-if='style_id === "inline_box"')
        rect(x='14' y='21.5' width='12' height='12' rx='1.1' class='ink')
        text(x='20' y='27.5' class='num knockout') 2

    template(v-else-if='style_id === "titlepage"')
        text(x='120' y='45' class='heading centred') {{ label }}

    template(v-else)
        text(x='14' y='37' class='heading') {{ label }}

    //- The new chapter's opening lines
    rect(v-for='bar of after' :key='bar.y' :x='bar.x' :y='bar.y' :width='bar.width'
        height='3' rx='1.5' class='bar')

</template>


<script lang='ts' setup>

import {computed} from 'vue'


const props = defineProps<{
    style_id:'divider'|'pill'|'inline'|'inline_box'|'float'|'heading'|'titlepage'
    label:string  // The heading style's "Chapter 2", in the language the book prints in
}>()


// A text bar's position and length, in the 160 x 90 viewBox
interface Bar {
    x:number
    y:number
    width:number
}


// Full-measure bars from `top` to `right`, every 8 units, the last one shortened like a
// paragraph's end
function bars(top:number, count:number, x = 14, last_width = 70, right = 146):Bar[] {
    return Array.from({length: count}, (_, i) => ({
        x,
        y: top + i * 8,
        width: i === count - 1 ? last_width : right - x,
    }))
}


// The margin and inline numbers take no line of their own, so their chapter follows straight on:
// the margin number hangs in a wider left margin beside the text, an inline one (plain or in a
// box) opens its first line. A title page leaves the chapter before to end on the facing page.
// Every other style takes a line between the chapters for its marker
const is_float = computed(() => props.style_id === 'float')
const left = computed(() => is_float.value ? 38 : 14)
const before = computed(() => {
    return props.style_id === 'titlepage' ? bars(8, 6, 10, 30, 70) : bars(8, 2, left.value, 60)
})
const after = computed(() => {
    if (props.style_id === 'titlepage'){
        return []
    }
    if (is_float.value){
        return bars(26, 7, left.value, 70)
    }
    if (props.style_id === 'inline' || props.style_id === 'inline_box'){
        const lines = bars(26, 7, left.value, 70)
        const x = props.style_id === 'inline_box' ? 29 : 25
        return [{...lines[0]!, x, width: 146 - x}, ...lines.slice(1)]
    }
    return bars(props.style_id === 'heading' ? 47 : 49, 4, left.value, 90)
})

</script>


<style lang='sss' scoped>

.chapter-thumb
    display: block
    width: 112px
    height: 63px
    flex-shrink: 0

.paper
    fill: #fff
    stroke: #ccc

.bar
    fill: #d6d6d6

.ink
    fill: #000

.rule
    stroke: #000
    stroke-width: 1.1

.fold
    stroke: #ccc

.num
    font-family: serif
    font-size: 11px
    font-weight: bold
    fill: #000
    text-anchor: middle
    dominant-baseline: central

.knockout
    font-size: 9px
    fill: #fff

.big
    font-size: 24px
    text-anchor: end
    dominant-baseline: auto

//- Sits on its line's baseline, opening the line
.lead
    font-size: 11px
    text-anchor: start
    dominant-baseline: auto

.heading
    font-family: serif
    font-size: 11px
    font-weight: bold
    fill: #000

.centred
    text-anchor: middle
    dominant-baseline: central

</style>
