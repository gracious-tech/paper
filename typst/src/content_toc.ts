
import {escape_typst_str} from 'typst-utils'

import {escape_typst} from './helpers.js'
import {gen_detected_dir_arg} from './lang.js'

import type {TypstToc, TypstTocEntry} from './types.js'


// A short contents page (up to this many lines) is spaced at least MIN_SHORT_LINE_HEIGHT times
// the text size, so a handful of lines doesn't sit cramped at the top of an otherwise empty page
const SHORT_TOC_LINES = 15
const MIN_SHORT_LINE_HEIGHT = 1.5


// How wide the page-number column is, in body em. Fixed rather than fitted to the numbers, so the
// first compile (no numbers yet, just to learn the page count) lays out exactly like the second
// (see TypstToc): nothing on a line depends on its number. Room for four digits
const NUMBER_WIDTH = '2.5em'


// Generate Typst markup for a contents page: an optional heading in the title-page font, then one
// paragraph per line, with dot leaders out to its page number — group headings bold, unnumbered.
// Lines keep the document's line pitch (the preamble's paragraph spacing is a whole line, since
// it zeroes each line's own height), opened up on a short one. They take the document's
// direction (bidi keeps an RTL name in an LTR book reading right), and their numbers sit at the
// end of the line whichever side that is
export function gen_toc(
    toc:TypstToc, title_font:string, font_size:string, line_height:number, spacing = 1,
):string {
    const gap = (ems:number) => `${Number((ems * spacing).toFixed(3))}em`
    const parts = [
        '#set par(justify: false, first-line-indent: 0pt)',
        '#set text(hyphenate: false)',
    ]

    // Line pitch is leading and paragraph spacing together (see the preamble), so both rise
    if (toc.entries.length <= SHORT_TOC_LINES && line_height < MIN_SHORT_LINE_HEIGHT) {
        const pitch = `${MIN_SHORT_LINE_HEIGHT} * ${font_size}`
        parts.push(`#set par(leading: ${pitch}, spacing: ${pitch})`)
    }

    if (toc.title) {
        parts.push(`#align(center, text(font: "${escape_typst_str(title_font)}", weight: 700, `
            + `size: 1.6 * ${font_size}${gen_detected_dir_arg(toc.title)})`
            + `[${escape_typst(toc.title)}])`)
        parts.push(`#v(${gap(1.5)})`)
    }

    for (const [index, entry] of toc.entries.entries()) {
        parts.push(gen_toc_line(entry, toc.numbers, index === 0, gap))
    }

    return `#[\n${parts.join('\n\n')}\n]`
}


// One line of the contents page. A group heading is a bold subheading with no page number (the
// first line under it gives the page), and extra space above it (unless it's the first line)
// so it reads as starting a new group
function gen_toc_line(
    entry:TypstTocEntry, numbers:Record<string, number>|undefined, first:boolean,
    gap:(ems:number) => string,
):string {
    if (entry.group) {
        const above = first ? '' : `#v(${gap(0.8)})\n`
        return `${above}#text(weight: 700)[${escape_typst(entry.text)}]`
    }
    // "?" where the page isn't known: its item was dropped from a preview window (or this is the
    // first, unnumbered layout, which never shows)
    const number = numbers?.[entry.target] ?? '?'
    const leaders = '#box(width: 1fr, repeat(gap: 0.3em)[.])'
    return `${escape_typst(entry.text)} ${leaders} `
        + `#box(width: ${NUMBER_WIDTH}, align(end)[${number}])`
}
