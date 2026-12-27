
// Blueprint defaults, validation and the display helpers over them.
//
// clean_blueprint() is the security-relevant one: it's what stands between a Firestore doc a
// co-editor wrote and the rest of the app. The shared zod schema is tested in the typst package;
// what's tested here is the app's own layer on top — replacing translations that no longer exist,
// and forcing booklet off for a real printing service.

import {computed, reactive} from 'vue'
import {describe, it, expect, beforeEach} from 'vitest'

import {books_ordered} from '@gracious.tech/bible-references'
import {PassageReference} from '@gracious.tech/fetch-client'

import {get_default_blueprint, clean_blueprint, collect_passage_books, content_preview,
    gen_content_name, picture_story_reference, missing_book_warnings, has_missing_books,
    unit_label, format_dims, format_paper_size, format_service_label, format_pages_label,
    get_passages, default_title, default_subtitle, title_capitals, followed_cover_title,
    font_default_for_bibles, default_bible, set_last_used_bible,
    picture_story_cover_font, default_image_style, reference_label}
    from '@/services/blueprints'

import {content, reset_content, set_translations, set_books} from './stubs/content'
import {make_blueprint, make_passage, make_title, make_custom} from './helpers/blueprint'
import {echo_t as t} from './helpers/i18n'

import type {ContentPictureStory} from '@/services/types'


// One slide of a picture story
function slide(id:string, book:string|null):ContentPictureStory['slides'][number]{
    return {
        id,
        image: null,
        mode: book === null ? 'text' : 'passage',
        book: book ?? '',
        start_chapter: null,
        start_verse: null,
        end_chapter: null,
        end_verse: null,
        verse_split: 'after_first',
        doc: {type: 'doc', content: []},
    }
}


// A picture story item
function make_story(id:string, books:(string|null)[]):ContentPictureStory {
    return {type: 'picture_story', id, title: null, title_subtitle: '', title_icon: null,
        slides: books.map((book, i) => slide(`s${i}`, book))}
}


beforeEach(() => {
    reset_content()
    set_translations(['eng_bsb'])
    set_last_used_bible(null)
})


describe('default_bible', () => {

    it('is the recommended translation for a user with no designs of their own yet', () => {
        expect(default_bible()).toBe('eng_bsb')
    })

    it('is the translation the user last used, once they have one', () => {
        // So switching Bible on one design carries over to the next
        set_translations(['eng_bsb', 'spa_rvr'])
        set_last_used_bible('spa_rvr')
        expect(default_bible()).toBe('spa_rvr')
        expect(get_default_blueprint().bibles).toEqual(['spa_rvr'])
    })

    it('falls back when the last-used translation has been withdrawn', () => {
        set_last_used_bible('spa_gone')
        expect(default_bible()).toBe('eng_bsb')
    })
})


describe('get_default_blueprint', () => {

    it('seeds the first translation from the collection\'s preferred resource', () => {
        expect(get_default_blueprint().bibles).toEqual(['eng_bsb'])
    })

    it('starts with no name, no cover and no content', () => {
        const blueprint = get_default_blueprint()
        expect(blueprint.name).toBe('')
        expect(blueprint.cover).toBe(null)
        expect(blueprint.content).toEqual([])
    })

    it('returns a fresh object each call, so one design cannot leak into another', () => {
        const a = get_default_blueprint()
        a.content.push(make_passage('p1'))
        expect(get_default_blueprint().content).toEqual([])
    })
})


describe('clean_blueprint', () => {

    it('accepts a valid blueprint', () => {
        const blueprint = make_blueprint({font_size: 12})
        expect(clean_blueprint(blueprint).font_size).toBe(12)
    })

    it('falls back wholesale for junk', () => {
        for (const junk of [null, undefined, 'str', 42, []]){
            expect(clean_blueprint(junk).font_size).toBe(get_default_blueprint().font_size)
        }
    })

    it('drops a translation that no longer exists', () => {
        // A co-editor's doc can name a translation this client's collection doesn't have
        set_translations(['eng_bsb'])
        expect(clean_blueprint(make_blueprint({bibles: ['eng_bsb', 'gone_xyz']})).bibles)
            .toEqual(['eng_bsb'])
    })

    it('falls back to the preferred translation when every one is gone', () => {
        // Never leaves `bibles` empty — the rest of the app reads bibles[0] unconditionally
        set_translations(['eng_bsb'])
        expect(clean_blueprint(make_blueprint({bibles: ['gone_xyz']})).bibles)
            .toEqual(['eng_bsb'])
    })

    it('swaps a withdrawn translation for another in the same language', () => {
        // Withdrawing one Spanish translation shouldn't turn a Spanish design into an English one
        set_translations(['eng_bsb', 'spa_rvr'])
        expect(clean_blueprint(make_blueprint({bibles: ['spa_gone', 'eng_bsb']})).bibles)
            .toEqual(['spa_rvr', 'eng_bsb'])
    })

    it('never swaps in a translation the design already has', () => {
        set_translations(['eng_bsb', 'spa_rvr'])
        expect(clean_blueprint(make_blueprint({bibles: ['spa_gone', 'spa_rvr']})).bibles)
            .toEqual(['spa_rvr'])
        expect(clean_blueprint(make_blueprint({bibles: ['spa_rvr', 'spa_gone']})).bibles)
            .toEqual(['spa_rvr'])
    })

    it('keeps a second translation that does exist', () => {
        set_translations(['eng_bsb', 'spa_rvr'])
        expect(clean_blueprint(make_blueprint({bibles: ['eng_bsb', 'spa_rvr']})).bibles)
            .toEqual(['eng_bsb', 'spa_rvr'])
    })

    it('forces booklet off for a real printing service', () => {
        // Fold-in-half only makes sense for self-managed printing
        expect(clean_blueprint(make_blueprint({service_id: 'lulu', booklet: true})).booklet)
            .toBe(false)
    })

    it('keeps booklet for home and custom printing', () => {
        for (const service_id of ['home', 'custom']){
            expect(clean_blueprint(make_blueprint({service_id, booklet: true})).booklet)
                .toBe(true)
        }
    })

    it('returns a deep clone, sharing no references with its input', () => {
        // ProseMirror docs pass through the schema by reference
        const custom = make_custom('c1', 'Hello')
        const cleaned = clean_blueprint(make_blueprint({content: [custom]}))
        expect(cleaned.content[0]).not.toBe(custom)
        expect(cleaned.content[0]).toEqual(custom)
    })

    it('drops an invalid content item but keeps the valid ones', () => {
        const cleaned = clean_blueprint(make_blueprint(
            {content: [make_passage('p1'), {type: 'nonsense'} as never, make_title('t1')]}))
        expect(cleaned.content.map(item => item.id)).toEqual(['p1', 't1'])
    })
})


describe('default_image_style', () => {

    it('bleeds images off the page whenever a design is printed professionally', () => {
        expect(default_image_style('lulu', false)).toBe('borderless')
        expect(default_image_style('lulu', true)).toBe('borderless')
        expect(default_image_style('custom', true)).toBe('borderless')
    })

    it('paints a picture design\'s images at home, and pads any other\'s', () => {
        expect(default_image_style('home', true)).toBe('painted')
        expect(default_image_style('home', false)).toBe('padded')
    })
})


describe('font_default_for_bibles', () => {

    it('uses Source Serif 4 for a language it covers', () => {
        set_translations(['eng_bsb'])
        expect(font_default_for_bibles(['eng_bsb'])).toBe('Source Serif 4')
    })

    it('falls back to Noto Serif when any translation is outside its coverage', () => {
        set_translations(['eng_bsb', 'khm_std'])
        expect(font_default_for_bibles(['eng_bsb', 'khm_std'])).toBe('Noto Serif')
    })

    it('guesses the language from the id when the translation is not loaded', () => {
        reset_content()
        expect(font_default_for_bibles(['eng_bsb'])).toBe('Source Serif 4')
        expect(font_default_for_bibles(['khm_std'])).toBe('Noto Serif')
    })
})


describe('picture_story_cover_font', () => {

    // Latin, Greek and Cyrillic languages get the playful font
    it('uses Playpen Sans for languages it covers', () => {
        set_translations(['eng_bsb', 'vie_bpt', 'rus_syn'])
        expect(picture_story_cover_font(['eng_bsb', 'vie_bpt', 'rus_syn'])).toBe('Playpen Sans')
    })

    // Any other script, or polytonic Ancient Greek, falls back to Noto Sans for the whole cover
    it('falls back to Noto Sans when any translation is outside its coverage', () => {
        set_translations(['eng_bsb', 'khm_std', 'grc_sbl'])
        expect(picture_story_cover_font(['eng_bsb', 'khm_std'])).toBe('Noto Sans')
        expect(picture_story_cover_font(['grc_sbl'])).toBe('Noto Sans')
    })
})


describe('collect_passage_books', () => {

    it('finds standalone passages', () => {
        expect(collect_passage_books([make_passage('p1', {book: 'gen'}),
            make_passage('p2', {book: 'exo'})])).toEqual(['gen', 'exo'])
    })

    it('finds a picture story\'s passage slides', () => {
        expect(collect_passage_books([make_story('s1', ['mat', 'mrk'])]))
            .toEqual(['mat', 'mrk'])
    })

    it('ignores a story\'s text-only slides', () => {
        expect(collect_passage_books([make_story('s1', ['mat', null])])).toEqual(['mat'])
    })

    it('deduplicates', () => {
        expect(collect_passage_books([make_passage('p1', {book: 'gen'}),
            make_passage('p2', {book: 'gen'})])).toEqual(['gen'])
    })

    it('ignores items with no scripture', () => {
        expect(collect_passage_books([make_title('t1'), make_custom('c1')])).toEqual([])
    })
})


describe('missing book warnings', () => {

    beforeEach(() => {
        set_translations(['eng_bsb'])
    })

    it('says nothing when every book is available', () => {
        set_books('eng_bsb', {gen: {available: true, ot: true}})
        expect(missing_book_warnings(['gen'], ['eng_bsb'], t)).toEqual([])
        expect(has_missing_books(['gen'], ['eng_bsb'])).toBe(false)
    })

    it('names a missing book', () => {
        set_books('eng_bsb', {gen: {available: true, ot: true, name: 'Genesis'},
            exo: {available: false, ot: true, name: 'Exodus'}})
        const warnings = missing_book_warnings(['gen', 'exo'], ['eng_bsb'], t)
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('Exodus')
        expect(has_missing_books(['gen', 'exo'], ['eng_bsb'])).toBe(true)
    })

    it('collapses a wholly unavailable testament into one label', () => {
        // Translations are commonly NT-only, and listing 39 book names would be useless
        set_books('eng_bsb', {
            gen: {available: false, ot: true, name: 'Genesis'},
            exo: {available: false, ot: true, name: 'Exodus'},
            mat: {available: true, nt: true, name: 'Matthew'},
        })
        const warnings = missing_book_warnings(['gen', 'exo', 'mat'], ['eng_bsb'], t)
        expect(warnings[0]).toContain('common.old_testament')
        expect(warnings[0]).not.toContain('Genesis')
    })

    it('names individual books when the testament is only partly missing', () => {
        set_books('eng_bsb', {
            gen: {available: true, ot: true, name: 'Genesis'},
            exo: {available: false, ot: true, name: 'Exodus'},
        })
        const warnings = missing_book_warnings(['gen', 'exo'], ['eng_bsb'], t)
        expect(warnings[0]).toContain('Exodus')
        expect(warnings[0]).not.toContain('common.old_testament')
    })

    it('warns once per translation', () => {
        set_translations(['eng_bsb', 'spa_rvr'])
        set_books('eng_bsb', {gen: {available: false, ot: true, name: 'Genesis'}})
        set_books('spa_rvr', {gen: {available: false, ot: true, name: 'Génesis'}})
        expect(missing_book_warnings(['gen'], ['eng_bsb', 'spa_rvr'], t)).toHaveLength(2)
    })

    it('says nothing about a translation whose books have not loaded yet', () => {
        reset_content()
        set_translations(['eng_bsb'])
        expect(missing_book_warnings(['gen'], ['eng_bsb'], t)).toEqual([])
        expect(has_missing_books(['gen'], ['eng_bsb'])).toBe(false)
    })
})


describe('gen_content_name', () => {

    it('names a passage by its reference, in the given translation', () => {
        expect(gen_content_name(make_passage('p1', {book: 'gen'}), 'eng_bsb'))
            .toContain('eng_bsb:gen')
    })

    it('passes the abbreviate flag through', () => {
        expect(gen_content_name(make_passage('p1'), 'eng_bsb', true)).toContain('!')
        expect(gen_content_name(make_passage('p1'), 'eng_bsb', false)).not.toContain('!')
    })

    it('names a title page by its title', () => {
        expect(gen_content_name(make_title('t1', 'Holy Bible'), 'eng_bsb')).toBe('Holy Bible')
    })

    it('names a custom page by its name when it has one', () => {
        const custom = {...make_custom('c1', 'Some body text'), name: 'Copyright'}
        expect(gen_content_name(custom, 'eng_bsb')).toBe('Copyright')
    })

    it('falls back to a custom page\'s opening words', () => {
        expect(gen_content_name(make_custom('c1', 'Some body text'), 'eng_bsb'))
            .toBe('Some body text')
    })

    it('cuts a long custom page at a word boundary', () => {
        const long = 'word '.repeat(30).trim()
        const name = gen_content_name(make_custom('c1', long), 'eng_bsb')
        expect(name.endsWith('…')).toBe(true)
        expect(name).not.toContain('wor…')
    })

    it('labels an empty custom page', () => {
        // This one label comes from the module-level translator, not a caller-supplied `t`
        expect(gen_content_name(make_custom('c1'), 'eng_bsb')).toBe('Empty')
    })

    it('names a picture story by its title, falling back to a generic label', () => {
        const story = make_story('s1', ['mat'])
        expect(gen_content_name(story, 'eng_bsb')).toBe('Picture story')
        expect(gen_content_name({...story, title: 'The Prodigal Son'}, 'eng_bsb'))
            .toBe('The Prodigal Son')
    })
})


describe('picture_story_reference', () => {

    it('spans the first to last passage slide', () => {
        expect(picture_story_reference(make_story('s1', ['mat', 'mrk']), 'eng_bsb'))
            .toContain('eng_bsb:')
    })

    it('is null for a story referencing no scripture', () => {
        expect(picture_story_reference(make_story('s1', [null, null]), 'eng_bsb')).toBe(null)
    })

    it('ignores text slides between the passage ones', () => {
        expect(picture_story_reference(make_story('s1', ['mat', null, 'mrk']), 'eng_bsb'))
            .not.toBe(null)
    })
})


describe('content_preview', () => {

    const whole_ot = books_ordered.slice(0, 39).map((book, i) => make_passage(`ot${i}`, {book}))
    const whole_nt = books_ordered.slice(39).map((book, i) => make_passage(`nt${i}`, {book}))

    it('collapses the whole canon to one label', () => {
        expect(content_preview([...whole_ot, ...whole_nt], 'eng_bsb')).toBe('Whole bible')
    })

    it('collapses a whole testament', () => {
        expect(content_preview(whole_ot, 'eng_bsb')).toBe('OT')
        expect(content_preview(whole_nt, 'eng_bsb')).toBe('NT')
    })

    it('lists both testament labels when both are complete but content is not', () => {
        // Can't happen with only whole books, so add an extra partial passage
        const preview = content_preview(
            [...whole_ot, ...whole_nt.slice(0, -1)], 'eng_bsb')
        expect(preview).toContain('OT')
    })

    it('omits title and custom pages — not what a user scans for', () => {
        expect(content_preview(
            [make_title('t1'), make_custom('c1', 'text'), make_passage('p1', {book: 'gen'})],
            'eng_bsb')).toBe('eng_bsb:gen 1')
    })

    it('does not abbreviate a single reference', () => {
        expect(content_preview([make_passage('p1', {book: 'gen'})], 'eng_bsb'))
            .not.toContain('!')
    })

    it('abbreviates once several references share the line', () => {
        const preview = content_preview(
            [make_passage('p1', {book: 'gen'}), make_passage('p2', {book: 'exo'})], 'eng_bsb')
        expect(preview).toContain('!')
        expect(preview).toContain(', ')
    })

    it('caps the listed references at max, counting the rest', () => {
        const items = books_ordered.slice(0, 12).map((book, i) => make_passage(`p${i}`, {book}))
        const preview = content_preview(items, 'eng_bsb', 10)
        expect(preview.split(', ')).toHaveLength(11)
        expect(preview).toMatch(/, … \(\+2\)$/)
        expect(content_preview(items.slice(0, 10), 'eng_bsb', 10)).not.toContain('…')
    })

    it('labels a fully custom picture story', () => {
        expect(content_preview([make_story('s1', [null])], 'eng_bsb')).toBe('Custom text')
    })

    it('is empty for content with no scripture at all', () => {
        expect(content_preview([make_title('t1'), make_custom('c1')], 'eng_bsb')).toBe('')
    })
})


describe('display formatting', () => {

    it('shortens the inch unit for a chip', () => {
        expect(unit_label('mm')).toBe('mm')
        expect(unit_label('inch')).toBe('in')
    })

    it('rounds millimetres but not inches', () => {
        expect(format_dims(152.4, 228.6, 'mm')).toBe('152 × 229 mm')
        expect(format_dims(6, 9, 'inch')).toBe('6 × 9 in')
    })

    it('names a known paper size with its dimensions', () => {
        const label = format_paper_size(make_blueprint({service_id: 'home', size_id: 'a4'}))
        expect(label).toContain('A4')
        expect(label).toContain('mm')
    })

    it('drops the dimensions in short form', () => {
        expect(format_paper_size(
            make_blueprint({service_id: 'home', size_id: 'a4'}), true)).toBe('A4')
    })

    it('always shows dimensions for a custom size, short form or not', () => {
        // There's no name to fall back to
        const blueprint = make_blueprint({size_id: '', custom_trim_width: 100,
            custom_trim_height: 200, custom_unit: 'mm'})
        expect(format_paper_size(blueprint, true)).toBe('100 × 200 mm')
    })

    it('falls back to the custom dimensions for a size the service does not have', () => {
        const blueprint = make_blueprint({service_id: 'home', size_id: 'not_a_size',
            custom_trim_width: 100, custom_trim_height: 200, custom_unit: 'mm'})
        expect(format_paper_size(blueprint)).toBe('100 × 200 mm')
    })

    it('labels the service-less printing modes', () => {
        expect(format_service_label({service_id: 'home', booklet: true}, t))
            .toBe('common.booklet_home')
        expect(format_service_label({service_id: 'home', booklet: true}, t, true))
            .toBe('common.booklet')
        expect(format_service_label({service_id: 'home', booklet: false}, t))
            .toBe('svc.blueprint.service_home')
        expect(format_service_label({service_id: 'custom', booklet: false}, t))
            .toBe('common.custom_menu')
    })

    it('uses a real service\'s own name', () => {
        expect(format_service_label({service_id: 'lulu', booklet: false}, t)).toBe('Lulu')
    })

    describe('page counts', () => {

        it('is null before anything has rendered', () => {
            expect(format_pages_label(null, false, t)).toBe(null)
        })

        it('reports a plain page count for a normal book', () => {
            expect(format_pages_label(120, false, t)).toBe('svc.blueprint.pages.other(n=120)')
        })

        it('uses the singular for one page', () => {
            expect(format_pages_label(1, false, t)).toBe('svc.blueprint.pages.one(n=1)')
        })

        it('doubles a booklet\'s stored sheet-side count back to reader pages', () => {
            // Booklets store the imposed sheet-side count, two content pages per side
            const label = format_pages_label(10, true, t)
            expect(label).toContain('pages.other(n=20)')
            expect(label).toContain('sheets.other(n=5)')
        })

        it('rounds a booklet\'s sheet count up', () => {
            expect(format_pages_label(9, true, t)).toContain('sheets.other(n=5)')
        })
    })
})


describe('title_capitals and followed_cover_title', () => {

    it('capitalises by the book\'s language\'s rules', () => {
        expect(title_capitals('İncil', 'eng_bsb')).toBe('İNCIL')
        expect(title_capitals('İncil', 'tur_tcl')).toBe('İNCİL')
        expect(title_capitals('Ευαγγέλιο', 'ell_tgv')).toBe('ΕΥΑΓΓΕΛΙΟ')
        expect(title_capitals('1 Samuel', undefined)).toBe('1 SAMUEL')
    })

    it('leaves a language whose titles keep their case as it is', () => {
        expect(title_capitals('Psalms', 'kat_gnb')).toBe('Psalms')
    })

    it('puts a followed name in capitals only if the title it replaces was', () => {
        expect(followed_cover_title('Psalms', 'PROVERBS', 'eng_bsb')).toBe('PSALMS')
        expect(followed_cover_title('Psalms', 'Proverbs', 'eng_bsb')).toBe('Psalms')
        // Text with no case (or none at all) isn't capitals
        expect(followed_cover_title('Psalms', '诗篇', 'cmn_cu1')).toBe('Psalms')
        expect(followed_cover_title('Psalms', '', 'eng_bsb')).toBe('Psalms')
    })
})


describe('default_subtitle', () => {

    it('names the translations in their own language, a line each', () => {
        set_translations(['eng_bsb', 'spa_rvr'])
        expect(default_subtitle(['eng_bsb'])).toBe('eng_bsb local')
        expect(default_subtitle(['eng_bsb', 'spa_rvr'])).toBe('eng_bsb local\nspa_rvr local')
    })

    it('falls back to the English name, then the id, and skips empty slots', () => {
        set_translations(['eng_bsb'])
        content.translations['eng_bsb']!.name_local = ''
        expect(default_subtitle(['eng_bsb', '', 'xyz_gone'])).toBe('eng_bsb english\nxyz_gone')
    })
})


describe('get_passages and default_title', () => {

    it('picks out only the passage items', () => {
        expect(get_passages(make_blueprint({content: [make_title('t1'),
            make_passage('p1'), make_custom('c1')]})).map(item => item.id)).toEqual(['p1'])
    })

    it('uses the design\'s name when it has one', () => {
        expect(default_title(make_blueprint({name: '  Family Bible  '}))).toBe('Family Bible')
    })

    it('falls back to the first passage\'s reference', () => {
        expect(default_title(make_blueprint(
            {name: '', content: [make_passage('p1', {book: 'tit'})]})))
            .toContain('eng_bsb:tit')
    })

    it('prefers the first passage\'s own title to its reference', () => {
        expect(default_title(make_blueprint(
            {name: '', content: [make_passage('p1', {book: 'mat', title: ' Matthew '})]})))
            .toBe('Matthew')
        // Blank is "no heading", not a title, so the reference still names it
        expect(default_title(make_blueprint(
            {name: '', content: [make_passage('p1', {book: 'tit', title: ''})]})))
            .toContain('eng_bsb:tit')
    })

    it('takes a title page heading the first passage', () => {
        // As an illustrated Bible opens a book of several sections, whatever pages come before
        expect(default_title(make_blueprint({name: '', content: [make_custom('c1'),
            make_title('t1', ' Mark '), make_passage('p1', {book: 'mrk', title: ''})],
        }))).toBe('Mark')
        // The first of them, ahead of its first chapter's
        expect(default_title(make_blueprint({name: '', content: [make_title('t1', 'Mark'),
            make_title('t2', 'Chapter 1'), make_passage('p1', {book: 'mrk', title: ''})],
        }))).toBe('Mark')
    })

    it('titles several passages of one book by the book', () => {
        // As a lone illustrated book of sections, opening on its first chapter's title page
        expect(default_title(make_blueprint({name: '', content: [make_title('t1', 'Chapter 1'),
            make_passage('p1', {book: 'mrk', title: ''}),
            make_passage('p2', {book: 'mrk', start_chapter: 2, title: 'Healing'})],
        }))).toMatch(/^eng_bsb:mrk\b/)  // The stub's reference for the whole book
    })

    it('is empty with no name and no passages', () => {
        expect(default_title(make_blueprint({name: '', content: []}))).toBe('')
    })

    it('takes a first picture story\'s own title (its section heading)', () => {
        const story = (title:string|null) => ({type: 'picture_story' as const, id: 's1', title,
            title_subtitle: '', title_icon: null, slides: []})
        expect(default_title(make_blueprint({name: '',
            content: [story('The Sower'), make_passage('p1', {book: 'tit'})]}))).toBe('The Sower')
        // An auto title has no text of its own to borrow
        expect(default_title(make_blueprint({name: '', content: [story(null)]}))).toBe('')
        // Whichever comes first wins
        expect(default_title(make_blueprint({name: '',
            content: [make_passage('p1', {book: 'tit'}), story('The Sower')]})))
            .toContain('eng_bsb:tit')
    })
})


describe('reference_label', () => {

    it('updates what shows it once the translation\'s own book names load', () => {
        content.books = reactive({})
        let name = 'Philemon'
        content.collection.reference_to_string = () => name
        const label = computed(() =>
            reference_label(new PassageReference({book: 'phm'}), 'vie_bib'))
        expect(label.value).toBe('Philemon')
        // As ensure_bible_books_loaded() does once they're fetched
        name = 'Phi-lê-môn'
        content.books['vie_bib'] = {}
        expect(label.value).toBe('Phi-lê-môn')
        reset_content()
    })
})
