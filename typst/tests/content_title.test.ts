
import {describe, it, expect} from 'vitest'

import {gen_title, frame_insets, frame_text_width, BORDERS_TYPST_FILE}
    from '../src/content_title.js'
import type {BorderId} from 'bookcover-core'
import {TEST_PAGE, make_title} from './fixtures.js'


// Default params matching TEST_TITLEPAGE, for tests that only vary one argument
const DEFAULTS = {
    font: 'Dancing Script',
    frame: null as BorderId|null,
    color_text: '#333333',
    color_frame: '#666666',
    text_size: 1,
    icon_size: 1,
}


describe('gen_title', () => {

    it('renders title text with Dancing Script font', () => {
        const result = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, DEFAULTS.frame,
            DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('font: "Dancing Script"')
        expect(result).toContain('Holy Bible')
    })

    it('renders subtitle', () => {
        const result = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, DEFAULTS.frame,
            DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('New International Version')
    })

    it('applies text color to title/subtitle', () => {
        const result = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, DEFAULTS.frame,
            '#ff0000', DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('fill: rgb("#ff0000")')
    })

    it('escapes special characters in title', () => {
        const result = gen_title(make_title({title: 'The #1 Bible'}), TEST_PAGE, DEFAULTS.font,
            DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('\\#')
    })

    it('embeds icon SVG as an image when provided', () => {
        const result = gen_title(make_title({icon: '<svg><circle/></svg>'}), TEST_PAGE,
            DEFAULTS.font, DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame,
            DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('#image.decode(bytes(')
        expect(result).toContain('<svg><circle/></svg>')
    })

    it('omits icon section when icon is null', () => {
        const result = gen_title(make_title({icon: null}), TEST_PAGE, DEFAULTS.font,
            DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).not.toContain('#image.decode(')
    })

    it('scales icon width by the size multiplier', () => {
        // Base width is page_width / 4 = 148mm / 4 = 37mm; doubled at size 2
        const result = gen_title(make_title({icon: '<svg/>'}), TEST_PAGE, DEFAULTS.font,
            DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, 2)
        expect(result).toContain('width: 74.00mm')
    })

    it('scales title and subtitle point size together by the text-size multiplier', () => {
        // TEST_PAGE is 210mm tall → base 30pt / 15pt; halved at 0.5x
        const base = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, DEFAULTS.frame,
            DEFAULTS.color_text, DEFAULTS.color_frame, 1, DEFAULTS.icon_size)
        expect(base).toContain('size: 30.0pt')
        expect(base).toContain('size: 15.0pt')
        const scaled = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, DEFAULTS.frame,
            DEFAULTS.color_text, DEFAULTS.color_frame, 0.5, DEFAULTS.icon_size)
        expect(scaled).toContain('size: 15.0pt')
        expect(scaled).toContain('size: 7.5pt')
        // Icon width is unaffected by the text multiplier
        expect(scaled).not.toContain('size: 30.0pt')
    })

    it('draws the frame from the borders module, in the frame colour', () => {
        const result = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, 'vine',
            DEFAULTS.color_text, '#aabbcc', DEFAULTS.text_size, DEFAULTS.icon_size)
        // Imported inside its own block, so the module's names stay out of the document's scope
        expect(result).toContain(`#context {\n    import "${BORDERS_TYPST_FILE}": border\n`)
        expect(result).toContain('border("vine", color: rgb("#aabbcc"), scale: 1)')
        // Placed out into the margins, by the inside or outside amount depending on the side
        expect(result).toContain('if pb-inside-left()')
    })

    it('puts the frame halfway out into the margins, no nearer the trim than 6mm', () => {
        const page = {...TEST_PAGE, margin_top: '20mm', margin_bottom: '10mm', margin_left: '16mm',
            margin_right: '4mm'}
        // Halfway into 20mm and 16mm; 6mm from the trim in 10mm and in 4mm (2mm into the text box)
        expect(frame_insets(page)).toEqual({top: '10.00', bottom: '4.00', inside: '8.00',
            outside: '-2.00'})
    })

    it('keeps the frame clear of the binding gutter, halfway out into the rest', () => {
        const page = {...TEST_PAGE, margin_left: '25mm', margin_right: '15mm', gutter: '10mm'}
        // 10mm of the 25mm is gutter, so halfway into the other 15mm: 17.5mm from the trim
        expect(frame_insets(page).inside).toBe('7.50')
        expect(frame_insets(page).outside).toBe('7.50')
        // Inches convert, and a gutter as deep as the margin puts the frame 6mm past it, into
        // the text box
        expect(frame_insets({...TEST_PAGE, margin_left: '1in', gutter: '1in'}).inside)
            .toBe('-6.00')
    })

    it('narrows the text column to clear a frame that reaches far in', () => {
        // A5 with 15mm margins: the frame's area is 133×195mm, panels reach 12.8% of 133mm in
        // and the gap is 5% more, so the column is 133mm less 2×23.67mm
        expect(frame_text_width(TEST_PAGE, 'panels')).toBeCloseTo(85.65, 1)
        const panels = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, 'panels',
            DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(panels).toContain('#block(width: 85.65mm)[')
        // A thin line leaves the usual 2/3-of-the-trim column
        const line = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, 'line',
            DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(line).toContain('#block(width: 98.67mm)[')
    })

    it('draws no frame when there is none', () => {
        const result = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, null,
            DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).not.toContain('border(')
        expect(result).not.toContain(BORDERS_TYPST_FILE)
    })

    it('centers content', () => {
        const result = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, DEFAULTS.frame,
            DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('align(center')
    })

    it('vertically centers the title group as one block when there is no icon', () => {
        const result = gen_title(make_title({icon: null}), TEST_PAGE, DEFAULTS.font,
            DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('#block(width: 100%, height: 100%, place(center + horizon, dy: ')
        // Only the title/subtitle gap remains — no fixed top spacer pushing the group down
        expect((result.match(/#v\(/g) || []).length).toBe(1)
    })

    it('omits the subtitle run and its gap entirely when the subtitle is empty', () => {
        const result = gen_title(make_title({icon: null, subtitle: ''}), TEST_PAGE, DEFAULTS.font,
            DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        // No spacer at all — a lone title sits at true page centre
        expect(result).not.toContain('#v(')
        // Only the title's text run is emitted
        expect((result.match(/#text\(/g) || []).length).toBe(1)
    })

    it('drops the empty subtitle gap in the icon layout too', () => {
        const result = gen_title(make_title({icon: '<svg/>', subtitle: ''}), TEST_PAGE,
            DEFAULTS.font, DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame,
            DEFAULTS.text_size, DEFAULTS.icon_size)
        // Only the icon gap remains — no title/subtitle gap
        expect((result.match(/#v\(/g) || []).length).toBe(1)
        expect((result.match(/#text\(/g) || []).length).toBe(1)
    })

    it('caps the text column at 2/3 of the trim width', () => {
        // 148mm trim → 2/3 = 98.67mm, narrower than the 118mm content area
        const result = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, DEFAULTS.frame,
            DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('#block(width: 98.67mm)[')
    })

    it('never widens the text column past the live content area', () => {
        // 60mm side margins leave a 28mm content area — well under 2/3 of the trim
        const narrow = {...TEST_PAGE, margin_left: '60mm', margin_right: '60mm'}
        const result = gen_title(make_title(), narrow, DEFAULTS.font, DEFAULTS.frame,
            DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('#block(width: 28.00mm)[')
    })

    it('sets a fixed ~1.4x title leading and disables justification + hyphenation', () => {
        const result = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, DEFAULTS.frame,
            DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('#set par(leading: 1.4em, justify: false)')
        expect(result).toContain('#set text(hyphenate: false)')
    })

    it('centres title, subtitle and icon together as one group', () => {
        const result = gen_title(make_title({icon: '<svg/>'}), TEST_PAGE, DEFAULTS.font,
            DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('#block(width: 100%, height: 100%, place(center + horizon, dy: ')
        // Title, subtitle, then icon in order — no leading top spacer
        expect(result.indexOf('Holy Bible')).toBeLessThan(result.indexOf('New International Version'))
        expect(result.indexOf('New International Version'))
            .toBeLessThan(result.indexOf('#image.decode('))
        // title/subtitle gap + icon gap
        expect((result.match(/#v\(/g) || []).length).toBe(2)
    })

    it('spaces the icon below the text by 6% of the trim height', () => {
        // TEST_PAGE height is 210mm → 12.60mm
        const result = gen_title(make_title({icon: '<svg/>'}), TEST_PAGE, DEFAULTS.font,
            DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('#v(12.60mm)')
    })

    it('centres a lone icon on the page when there is no title or subtitle', () => {
        const result = gen_title(make_title({icon: '<svg/>', title: '', subtitle: ''}), TEST_PAGE,
            DEFAULTS.font, DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame,
            DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('#block(width: 100%, height: 100%, place(center + horizon, dy: ')
        // No text runs and no spacers to pull the icon off centre
        expect(result).not.toContain('#text(')
        expect(result).not.toContain('#v(')
        expect(result).toContain('#image.decode(')
        // A lone icon has a true box — no optical nudge
        expect(result).toContain('place(center + horizon, dy: 0.0pt)')
    })

    it('nudges the group down to optically centre it when text leads', () => {
        // TEST_PAGE 210mm tall → title 30pt → nudge 30 * 0.35 = 10.5pt
        const result = gen_title(make_title(), TEST_PAGE, DEFAULTS.font, DEFAULTS.frame,
            DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        expect(result).toContain('place(center + horizon, dy: 10.5pt)')
    })

    it('drops an empty title but keeps the subtitle above the icon', () => {
        const result = gen_title(make_title({icon: '<svg/>', title: ''}), TEST_PAGE, DEFAULTS.font,
            DEFAULTS.frame, DEFAULTS.color_text, DEFAULTS.color_frame, DEFAULTS.text_size, DEFAULTS.icon_size)
        // One text run (subtitle), no title/subtitle gap — just the icon gap
        expect((result.match(/#text\(/g) || []).length).toBe(1)
        expect(result).toContain('New International Version')
        expect((result.match(/#v\(/g) || []).length).toBe(1)
        expect(result.indexOf('New International Version'))
            .toBeLessThan(result.indexOf('#image.decode('))
    })
})
