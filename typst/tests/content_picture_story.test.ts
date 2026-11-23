
import {describe, it, expect} from 'vitest'

import {gen_picture_story} from '../src/content_picture_story.js'
import {gen_locale_args} from '../src/lang.js'

import {TEST_PAGE, TEST_PAGE_BLEED, make_slide, make_story} from './fixtures.js'

import type {TypstPictureStorySlide} from '../src/types.js'


// The arguments after the story itself never vary across most tests — only the layout flags do
function gen(story:Parameters<typeof gen_picture_story>[0],
        layout:'single'|'grid' = 'single', alternate = false,
        image_style:Parameters<typeof gen_picture_story>[2] = 'padded',
        page = TEST_PAGE):string {
    return gen_picture_story(story, page, image_style, layout, alternate, 1.5, '10pt',
        'Noto Serif', '10pt', ['serif'], '', 14)
}


// A slide with an image (and optionally a body)
function image_slide(filename:string, body:string|null = 'Text'):TypstPictureStorySlide {
    return make_slide({image: {filename, bytes: new Uint8Array()}, body})
}


// How many pages the generated markup spans
function page_count(source:string):number {
    return source.split('#pagebreak()').length
}


describe('single layout', () => {

    it('puts each slide on its own page', () => {
        const out = gen(make_story({slides: [make_slide(), make_slide(), make_slide()]}))
        expect(page_count(out)).toBe(3)
    })

    it('renders a single slide with no page break', () => {
        expect(gen(make_story()).includes('#pagebreak()')).toBe(false)
    })

    it('renders an empty story as empty markup', () => {
        expect(gen(make_story({slides: []}))).toBe('')
    })

    it('centres a body-only slide on the page', () => {
        const out = gen(make_story({slides: [make_slide({body: 'Once upon a time.'})]}))
        expect(out).toContain('align(center + horizon')
        expect(out).toContain('Once upon a time.')
    })

    it('reserves a full page for a slide with neither image nor body', () => {
        const out = gen(make_story({slides: [make_slide({body: null})]}))
        expect(out).toContain('#block(width: 100%, height: 210mm - 15mm - 15mm)')
        expect(out).not.toContain('image(')
    })

    it('fills the page with an image-only slide', () => {
        const out = gen(make_story({slides: [image_slide('pic.jpg', null)]}))
        expect(out).toContain('image("pic.jpg"')
        expect(out).toContain('#place(top + left,')
    })

    it('splits the page between an image and a body', () => {
        const out = gen(make_story({slides: [image_slide('pic.jpg', 'Body text')]}))
        expect(out).toContain('image("pic.jpg"')
        expect(out).toContain('Body text')
        // The body half is clipped as a last-resort overflow guard
        expect(out).toContain('clip: true')
    })

    it('always puts the image on top when not alternating', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg'), image_slide('b.jpg')]}),
            'single', false)
        // dy: 0pt on the image place means the top of the page for both slides
        expect(out.match(/place\(top \+ left, dy: 0pt,\n {8}block\(width: 100%, height: img_h/g))
            .toHaveLength(2)
    })

    it('alternates the image between top and bottom when asked', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg'), image_slide('b.jpg')]}),
            'single', true)
        const [first, second] = out.split('#pagebreak()')
        // The first slide's image sits at dy 0 (top), the second's at the bottom of the page,
        // each at most half of it, the body taking the rest
        expect(first).toContain('pb-image-height("a.jpg", (148mm) - (15mm) - (15mm), '
            + '(210mm - 15mm - 15mm) / 2)')
        expect(first).toContain('dy: 0pt,\n        block(width: 100%, height: img_h')
        expect(first).toContain('place(top + left, dy: img_h,')
        expect(second).toContain('dy: (210mm - 15mm - 15mm) - img_h,\n        block(width: 100%')
        expect(second).toContain('place(top + left, dy: 0pt,\n        block(width: 100%, '
            + 'height: text_h')
    })

    it('escapes a quote in an image filename rather than breaking out of the string', () => {
        const out = gen(make_story({slides: [image_slide('evil".jpg', null)]}))
        expect(out).toContain('image("evil\\".jpg"')
    })
})


describe('image styles', () => {

    it('crops a padded image inside the margins', () => {
        const out = gen(make_story({slides: [image_slide('p.jpg', null)]}), 'single', false,
            'padded')
        // Rounded, as a padded image
        expect(out).toContain('pb-image("p.jpg", 100%, 100%, center + horizon, true)')
        expect(out).not.toContain('dx: -15mm')
    })

    it('contains a pre-masked painted image so its irregular edge survives', () => {
        const out = gen(make_story({slides: [image_slide('p.jpg', null)]}), 'single', false,
            'painted')
        expect(out).toContain('fit: "contain"')
    })

    it('contains a torn image too', () => {
        const out = gen(make_story({slides: [image_slide('p.jpg', null)]}), 'single', false,
            'torn')
        expect(out).toContain('fit: "contain"')
    })

    it('bleeds a borderless image past the margins to the page edge', () => {
        const out = gen(make_story({slides: [image_slide('p.jpg', null)]}), 'single', false,
            'borderless')
        // The left edge is the page's own, whichever side its inside margin is on
        expect(out).toContain('#context place(top + left, dx: -pb-edge-left(), dy: -15mm')
        expect(out).toContain('pb-image("p.jpg", 148mm, 210mm, center + horizon, false)')
    })

    it('reaches into the bleed when the page has one', () => {
        const out = gen(make_story({slides: [image_slide('p.jpg', null)]}), 'single', false,
            'borderless', TEST_PAGE_BLEED)
        expect(out).toContain('dy: -(15mm + 3mm)')
        expect(out).toContain('(148mm + 3mm + 3mm), (210mm + 3mm + 3mm), center + horizon, false)')
    })

    it('bleeds only the bottom half for an alternated borderless image', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg'), image_slide('b.jpg')]}),
            'single', true, 'borderless')
        const second = out.split('#pagebreak()')[1]!
        expect(second).toContain('place(bottom + left, dx: -pb-edge-left(), dy: 15mm')
    })

    it('takes a half image to the trim\'s half-way line plus the bleed', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg'), image_slide('b.jpg')]}),
            'single', true, 'borderless', TEST_PAGE_BLEED)
        const [first, second] = out.split('#pagebreak()')
        expect(first).toContain('dy: -(15mm + 3mm)')
        expect(first).toContain('pb-image-height("a.jpg", (148mm + 3mm + 3mm), (105.00mm + 3mm))')
        expect(second).toContain('dy: (15mm + 3mm)')
        // Only the part past the margin takes from the body's area
        expect(second).toContain('let text_h = (210mm - 15mm - 15mm) - '
            + 'calc.max(0pt, img_h - (15mm + 3mm))')
    })
})


describe('grid layout', () => {

    it('packs four slides onto one page', () => {
        const slides = Array.from({length: 4}, (_, i) => image_slide(`${i}.jpg`))
        expect(page_count(gen(make_story({slides}), 'grid'))).toBe(1)
    })

    it('starts a new page on the fifth slide', () => {
        const slides = Array.from({length: 5}, (_, i) => image_slide(`${i}.jpg`))
        expect(page_count(gen(make_story({slides}), 'grid'))).toBe(2)
    })

    it('starts a third page on the ninth slide', () => {
        const slides = Array.from({length: 9}, (_, i) => image_slide(`${i}.jpg`))
        expect(page_count(gen(make_story({slides}), 'grid'))).toBe(3)
    })

    it('offsets each row by one cell height', () => {
        const slides = Array.from({length: 4}, (_, i) => image_slide(`${i}.jpg`))
        const out = gen(make_story({slides}), 'grid')
        for (const row of [0, 1, 2, 3]){
            expect(out).toContain(`dy: (((210mm - 15mm - 15mm) / 4)) * ${row}`)
        }
    })

    it('always puts the image on the left when not alternating', () => {
        const slides = Array.from({length: 2}, (_, i) => image_slide(`${i}.jpg`))
        const out = gen(make_story({slides}), 'grid', false)
        // Both images placed at dx 0 (the left cell), each followed by its image block
        const image_places = [...out.matchAll(
            /#place\(top \+ left, dx: (.+?), dy: .+?\n {4}block\(.+?\n {8}pb-image\("(\d)\.jpg"/g)]
        expect(image_places.map(match => match[1])).toEqual(['0pt', '0pt'])
        expect(image_places.map(match => match[2])).toEqual(['0', '1'])
    })

    it('alternates the image side across page boundaries, not per page', () => {
        // Slide 4 is the first of page two and the fifth overall, so it keeps the global
        // even/odd sequence rather than restarting on the left
        const slides = Array.from({length: 5}, (_, i) => image_slide(`${i}.jpg`))
        const out = gen(make_story({slides}), 'grid', true)
        const second_page = out.split('#pagebreak()')[1]!
        expect(second_page).toContain('image("4.jpg"')
        expect(second_page).toContain('dx: 0pt')
    })

    it('spans the full row width for an image-only slide', () => {
        const out = gen(make_story({slides: [image_slide('solo.jpg', null)]}), 'grid')
        expect(out).toContain('(148mm) - (15mm) - (15mm)')
    })

    it('emits nothing for a row with neither image nor body', () => {
        const out = gen(make_story({slides: [make_slide({body: null})]}), 'grid')
        expect(out).not.toContain('#place(')
    })

    it('insets the text away from the image it sits beside', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg', 'Body')]}), 'grid')
        expect(out).toContain('inset: (left: 15mm)')
    })

    it('spans the full row width with a text-only slide, fit to the row', () => {
        const out = gen(make_story({slides: [make_slide({image: null, body: 'Only text'})]}),
            'grid')
        expect(out).toContain('#place(top + left, dx: 0pt, dy: (((210mm - 15mm - 15mm) / 4)) * 0,'
            + '\n    block(width: (148mm) - (15mm) - (15mm), height: ((210mm - 15mm - 15mm) / 4),'
            + ' clip: true, inset: 0pt,')
        expect(out).toContain('Only text')
        expect(out).not.toContain('image(')
    })

    describe('borderless', () => {

        // Rows: a full-width image on top, image right, image left, full-width at the bottom
        const slides = [image_slide('a.jpg', null), image_slide('b.jpg', 'B'),
            image_slide('c.jpg', 'C'), image_slide('d.jpg', null)]
        const out = gen(make_story({slides}), 'grid', true, 'borderless')
        // The pb-image() call placed for a file, with its #place line and alignment (unrounded,
        // as borderless)
        const placed = (file:string) => new RegExp(
            `#context place\\(top \\+ left, dx: ([^,]+), dy: ([^\\n]+),\\n {4}pb-image\\("${file}", `
            + '(.+), (.+), (\\w+ \\+ \\w+), false\\)\\)').exec(out)!

        it('bleeds a full-width top row past both sides and the top edge', () => {
            const [, dx, dy, width, height] = placed('a.jpg')
            expect(dx).toBe('-pb-edge-left()')
            expect(dy).toBe('-15mm')
            expect(width).toBe('(((148mm) - (15mm) - (15mm)) + pb-edge-left()) + pb-edge-right()')
            expect(height).toBe('(((210mm - 15mm - 15mm) / 4)) + 15mm')
        })

        it('keeps a whole image toward the page edges it bleeds off', () => {
            expect(placed('a.jpg')[5]).toBe('top + center')
            expect(placed('b.jpg')[5]).toBe('horizon + right')
            expect(placed('c.jpg')[5]).toBe('horizon + left')
            expect(placed('d.jpg')[5]).toBe('bottom + center')
        })

        it('bleeds a side image past its own page edge only', () => {
            // Right: keeps its cell's dx, widens by the right margin
            const right = placed('b.jpg')
            expect(right[1]).toBe('(((148mm) - (15mm) - (15mm)) / 2)')
            expect(right[3]).toBe('((((148mm) - (15mm) - (15mm)) / 2)) + pb-edge-right()')
            expect(right[4]).toBe('((210mm - 15mm - 15mm) / 4)')
            // Left: pulled out past the left margin
            const left = placed('c.jpg')
            expect(left[1]).toBe('-pb-edge-left()')
            expect(left[3]).toBe('((((148mm) - (15mm) - (15mm)) / 2)) + pb-edge-left()')
        })

        it('bleeds the bottom row past the bottom edge, without moving it', () => {
            const [, , dy, , height] = placed('d.jpg')
            expect(dy).toBe('(((210mm - 15mm - 15mm) / 4)) * 3')
            expect(height).toBe('(((210mm - 15mm - 15mm) / 4)) + 15mm')
        })
    })
})


describe('body fitting', () => {

    it('binary-searches a size within the configured bounds', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg', 'Body')]}))
        // Floor is font_size * FIT_MIN_SIZE_RATIO, ceiling font_size * FIT_MAX_SIZE_RATIO
        expect(out).toContain('let own = largest(3.5pt, 30pt,')
    })

    it('shares one state key across every slide, so they all render at one size', () => {
        const slides = [image_slide('a.jpg', 'Short'), image_slide('b.jpg', 'Much longer body')]
        const out = gen(make_story({slides}))
        const keys = [...out.matchAll(/state\("([^"]+)"/g)].map(m => m[1])
        expect(keys).toHaveLength(2)
        expect(new Set(keys).size).toBe(1)
    })

    it('shares that key across stories, so the whole document reads at one size', () => {
        const key_of = (source:string) => source.match(/state\("([^"]+)"/)?.[1]
        const a = key_of(gen(make_story({slides: [image_slide('a.jpg', 'Short')]})))
        expect(a).toBeDefined()
        expect(a).toBe(key_of(gen(make_story({slides: [image_slide('b.jpg', 'Longer body')]}))))
    })

    it('aims for the story-wide minimum, not each slide\'s own fit', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg', 'Body')]}))
        expect(out).toContain('story_size.update(old => calc.min(old, own))')
        expect(out).toContain('render(size)')
    })

    it('raises the story-wide size to the chosen minimum, in both layouts', () => {
        for (const layout of ['single', 'grid'] as const) {
            const out = gen_picture_story(make_story({slides: [image_slide('a.jpg', 'Body')]}),
                TEST_PAGE, 'padded', layout, false, 1.5, '10pt', 'Noto Serif', '10pt', ['serif'],
                '', 18)
            expect(out).toContain('let want = calc.max(story_size.final(), 18pt)')
        }
    })

    it('never raises a slide past what fits its box', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg', 'Body')]}))
        expect(out).toContain('let hard_h = avail_h * 0.95')
        expect(out).toContain('{ want } else { largest(own, want, hard_h) }')
    })

    it('measures the first line\'s ascenders and last line\'s descenders, not just baselines', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg', 'Body')]}))
        expect(out).toContain('inset: (top: size * ascender, bottom: size * descender)')
    })

    it('targets a bigger fill fraction in a cramped grid cell than a half page', () => {
        const single = gen(make_story({slides: [image_slide('a.jpg', 'Body')]}), 'single')
        const grid = gen(make_story({slides: [image_slide('a.jpg', 'Body')]}), 'grid')
        expect(single).toContain('avail_h * 0.5)')
        expect(grid).toContain('avail_h * 0.8)')
    })

    it('stacks a second translation below the first and scales it by the size ratio', () => {
        const story = make_story({slides: [image_slide('a.jpg', 'First')]})
        story.slides[0]!.body2 = 'Second'
        const out = gen_picture_story(story, TEST_PAGE, 'padded', 'single', false, 1.5, '10pt',
            'Noto Serif', '12pt', ['serif'], gen_locale_args('es', 'rtl'), 14)
        expect(out).toContain('First')
        expect(out).toContain('Second')
        expect(out).toContain('size: size * 1.2')
        expect(out).toContain('lang: "es", dir: rtl')
    })

    it('omits the second-translation scope when the slide has only one body', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg', 'Only')]}))
        expect(out).toContain('let body2_content = none')
    })

    it('applies the document line height as a multiple of the fitted size', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg', 'Body')]}))
        expect(out).toContain('leading: 1.5em')
    })

    it('fits a body-only slide too, never below the normal size, flowing when too long', () => {
        const story = make_story({slides: [make_slide({body: 'First', body2: 'Second'})]})
        const out = gen(story)
        expect(out).toContain('First')
        expect(out).toContain('Second')
        expect(out).toContain('calc.min(old, calc.max(own, 10pt))')
        expect(out).toContain('if not fits(10pt, avail_h) {')
        expect(out).toContain('render(calc.max(size, 10pt))')
    })
})
