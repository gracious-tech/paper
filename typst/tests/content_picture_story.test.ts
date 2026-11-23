
import {describe, it, expect} from 'vitest'

import {gen_picture_story, story_peers} from '../src/content_picture_story.js'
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
function image_slide(filename:string, body:string|null = 'Text', shape = 1.5)
        :TypstPictureStorySlide {
    return make_slide({image: {filename, bytes: new Uint8Array(), shape}, body})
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
        // each full width in its shape (3:2 of 334.49pt), the body taking the rest
        expect(first).toContain('let img_h = 222.99pt\n')
        expect(first).toContain('dy: 0pt,\n        block(width: 100%, height: img_h')
        expect(first).toContain('place(top + left, dy: 222.99pt,')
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
        expect(out).toContain('pb-image("p.jpg", 100%, 100%, true)')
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
        expect(out).toContain('pb-image("p.jpg", 148mm, 210mm, false)')
    })

    it('reaches into the bleed when the page has one', () => {
        const out = gen(make_story({slides: [image_slide('p.jpg', null)]}), 'single', false,
            'borderless', TEST_PAGE_BLEED)
        expect(out).toContain('dy: -(15mm + 3mm)')
        expect(out).toContain('(148mm + 3mm + 3mm), (210mm + 3mm + 3mm), false)')
    })

    it('bleeds only the bottom half for an alternated borderless image', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg'), image_slide('b.jpg')]}),
            'single', true, 'borderless')
        const second = out.split('#pagebreak()')[1]!
        expect(second).toContain('place(bottom + left, dx: -pb-edge-left(), dy: 15mm')
    })

    it('takes a borderless image the trim\'s full width in its shape, plus the bleed', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg'), image_slide('b.jpg')]}),
            'single', true, 'borderless', TEST_PAGE_BLEED)
        const [first, second] = out.split('#pagebreak()')
        expect(first).toContain('dy: -(15mm + 3mm)')
        // 3:2 of the 148mm trim, and as wide as the printed page, bleed included
        expect(first).toContain('let img_h = (279.69pt + 3mm)')
        expect(first).toContain('image("a.jpg", width: (148mm + 3mm + 3mm), height: img_h')
        expect(second).toContain('dy: (15mm + 3mm)')
        // Only the part past the margin takes from the body's area
        expect(second).toContain('let text_h = (210mm - 15mm - 15mm) - '
            + 'calc.max(0pt, (279.69pt + 3mm) - (15mm + 3mm))')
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
            expect(out).toContain(`dy: ${['0pt', '127.56pt', '255.12pt', '382.68pt'][row]},`)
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
        // Less the gap between rows, half above and half below
        expect(out).toContain('#place(top + left, dx: 0pt, dy: 4pt,\n'
            + '    block(width: 334.49pt, height: 119.56pt, clip: true,')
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
        expect(out).toContain('#place(top + left, dx: 0pt, dy: 0pt,'
            + '\n    block(width: 334.49pt, height: 127.56pt, clip: true, inset: 0pt,')
        expect(out).toContain('Only text')
        expect(out).not.toContain('image(')
    })

    it('rounds padded images and parts their rows with a gap', () => {
        const slides = [image_slide('a.jpg', null), image_slide('b.jpg', 'B')]
        const out = gen(make_story({slides}), 'grid', false, 'padded')
        expect(out).toContain('pb-image("a.jpg", 100%, 100%, true)')
        // The second row's image: 8pt shorter than the row (127.56pt), centred in it
        expect(out).toContain('#place(top + left, dx: 0pt, dy: 131.56pt,\n'
            + '    block(width: 179.34pt, height: 119.56pt, clip: true,\n'
            + '        pb-image("b.jpg", 100%, 100%, true)))')
    })

    it('parts painted and torn images\' rows with a gap too', () => {
        for (const style of ['painted', 'torn'] as const) {
            const out = gen(make_story({slides: [image_slide('a.jpg', 'A')]}), 'grid', false, style)
            expect(out).toContain('dy: 4pt,\n    block(width: 179.34pt, height: 119.56pt,')
        }
    })

    it('keeps a borderless design\'s images within the margins, square, rows touching', () => {
        const slides = [image_slide('a.jpg', null), image_slide('b.jpg', 'B')]
        const out = gen(make_story({slides}), 'grid', true, 'borderless')
        expect(out).not.toContain('pb-edge-')
        // Square-cornered, as borderless images are, and the full row's height
        expect(out).toContain('pb-image("a.jpg", 100%, 100%, false)')
        expect(out).toContain('#place(top + left, dx: 143.15pt, dy: 127.56pt,\n'
            + '    block(width: 191.34pt, height: 127.56pt, clip: true,')
    })

    describe('image shapes', () => {

        it('shrinks a wide image to its share of the row, centred in the row\'s height', () => {
            // 16:10 at the row's height would be 64% of it, so it's held to 60% (200.69pt) and
            // its height follows, centred: (127.56 - 125.43) / 2 down
            const out = gen(make_story({slides: [image_slide('w.jpg', 'Text', 1.6)]}), 'grid',
                false, 'borderless')
            expect(out).toContain('#place(top + left, dx: 0pt, dy: 1.06pt,\n'
                + '    block(width: 200.69pt, height: 125.43pt, clip: true,')
            // The text takes the rest of the row
            expect(out).toContain('dx: 200.69pt, dy: 0pt,\n    block(width: 133.8pt,')
        })

        it('shrinks a tall image to its share of the page, centred', () => {
            // A square beside text would take 334.49pt of the 510.24pt content height, so it's
            // held to 60% of it
            const out = gen(make_story({slides: [image_slide('sq.jpg', 'Text', 1)]}))
            expect(out).toContain('let img_h = 306.14pt\n')
            expect(out).toContain('align(center,\n            block(width: 306.14pt, height: img_h')
        })

        it('centres a shrunk borderless image on the page, off its sides', () => {
            const out = gen(make_story({slides: [image_slide('sq.jpg', 'Text', 1)]}), 'single',
                false, 'borderless')
            expect(out).toContain('let img_h = 357.17pt\n')
            expect(out).toContain('block(width: 148mm, align(center,\n'
                + '            image("sq.jpg", width: 357.17pt, height: img_h, fit: "cover")))')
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


describe('story peers', () => {

    // A story of slides with the given texts, each beside a 3:2 image
    const story = (...texts:string[]) =>
        make_story({slides: texts.map((text, i) => image_slide(`${i}.jpg`, text))})
    const peers = (stories:ReturnType<typeof story>[], layout:'single'|'grid' = 'single') =>
        story_peers(stories, TEST_PAGE, 'padded', layout, 1).map(list => list.map(s => s.body))

    it('gives each story the book\'s heaviest slides from the other stories', () => {
        // The three heaviest are the long text, then 'Mid…', then 'Short.' ('Tiny.' misses out)
        const long = 'word '.repeat(40)
        const mid = 'Mid sized text here.'
        expect(peers([story('Short.', long), story(mid), story('Tiny.')]))
            .toEqual([[mid], [long, 'Short.'], [long, mid, 'Short.']])
    })

    it('takes no more than three, ranked from the heaviest', () => {
        const texts = ['a', 'bb', 'ccc', 'dddd', 'eeeee']
        expect(peers([story(...texts), story('z')])[1]).toEqual(['eeeee', 'dddd', 'ccc'])
    })

    it('weighs a slide\'s text against the room its image leaves it', () => {
        // The same text beside a square leaves less room than beside a wide image
        const wide = make_story({slides: [image_slide('w.jpg', 'Same text', 2)]})
        const square = make_story({slides: [image_slide('s.jpg', 'Same text', 1)]})
        const other = story('x')
        const list = story_peers([wide, square, other], TEST_PAGE, 'padded', 'single', 1)[2]!
        expect(list.map(slide => slide.image?.filename)).toEqual(['s.jpg', 'w.jpg'])
    })

    it('counts enlarged emphasis by the room it takes, except in the grid', () => {
        // Same characters, but one slide's are an emphasized exclamation (coloured, so its call
        // holds brackets of its own)
        const loud = make_story({slides: [image_slide('loud.jpg', 'Go away#text(size: '
            + 'pb-emphasis-size, weight: "bold", fill: rgb("#c0392b"))[Come here now!];')]})
        const plain = make_story({slides: [image_slide('plain.jpg', 'Go away and come back now!.')]})
        const pick = (layout:'single'|'grid') => story_peers([plain, loud, story('x')],
            TEST_PAGE, 'padded', layout, 1)[2]!.map(slide => slide.image?.filename)
        expect(pick('single')).toEqual(['loud.jpg', 'plain.jpg'])
        expect(pick('grid')).toEqual(['plain.jpg', 'loud.jpg'])
    })

    it('leaves out single-layout text-only pages, which never shrink the size', () => {
        const text_only = make_story({slides: [make_slide({image: null, body: 'word '.repeat(50)})]})
        expect(peers([text_only, story('x')])[1]).toEqual([])
        // In the grid a text-only row is fitted like any other
        expect(peers([text_only, story('x')], 'grid')[1]).toEqual(['word '.repeat(50)])
    })

    it('measures its peers without showing them, before its own slides', () => {
        const out = gen(make_story({slides: [image_slide('a.jpg', 'Own text')],
            peers: [image_slide('p.jpg', 'Peer text')]}))
        const peer = out.slice(0, out.indexOf('#block('))
        expect(peer).toContain('Peer text')
        expect(peer).toContain('story_size.update(old => calc.min(old, own))')
        // Only the story's own slide is ever drawn
        expect(peer).not.toContain('align(center + horizon, render(size))')
        expect(out.match(/align\(center \+ horizon, render\(size\)\)/g)).toHaveLength(1)
        expect(out).not.toContain('p.jpg')
    })
})
