
// The new-design wizard's data (new_design.ts): a stored draft read back from Firestore
// (validated, with withdrawn translations swapped as the blueprint's are), and the parts of
// building a blueprint from a draft the journeys don't reach: free-text passages, a picture
// story of passages, and how each cover style is seeded

import {describe, it, expect, beforeEach, vi} from 'vitest'

import {content, reset_content, set_books, set_translations} from './stubs/content'


// The cover preset, the predefined stories and their title layouts are stand-ins (they render
// or fetch)
vi.mock('@/services/cover', () => ({
    seed_cover_preset: vi.fn((preset:string) => ({preset, title_custom: false, form: {}})),
    apply_title_lines: vi.fn(),
}))
vi.mock('@/services/story_titles', () => ({
    story_title_lines: vi.fn(async () => null),
}))
vi.mock('@/services/stories', () => ({
    STORY_COLLECTION: 'wildbible',
    fetch_stories: vi.fn(async () => [
        {id: 'mrk_4:1-9', heading: 'The Sower', book: 'mrk', start_chapter: 4},
        {id: 'mrk_1:1-8', heading: 'John the Baptist', book: 'mrk', start_chapter: 1},
    ]),
    fetch_image_credits: vi.fn(async () => ({})),
    fetch_section_images: vi.fn(async () => ({})),
    fetch_shown_images: vi.fn(async () => (_collection:string, id:string) => id),
    story_cover_image: vi.fn((id:string) => ({kind: 'url', url: `img:${id}`})),
    story_to_slides: vi.fn(() => []),
    // Headings stay as stored, so tests read them back unchanged
    story_in: vi.fn(async (story:unknown) => story),
    story_subtitle: vi.fn(() => ''),
    story_reference_label: vi.fn((story:{id:string}) => `ref ${story.id}`),
    story_canonical_cmp: vi.fn((a:{start_chapter:number}, b:{start_chapter:number}) => {
        return a.start_chapter - b.start_chapter
    }),
    // An illustrated Bible's sections are the collection's; what's under test here is which books
    // are asked for, in what order, titled how, and in which style
    fetch_collection_sections: vi.fn(async () => []),
    fetch_book_images: vi.fn(async () => ({})),
    // A book opens on its own title page unless asked not to
    illustrated_book_content: vi.fn((book:string, title:string, style:string,
            _sections:unknown, _credits:unknown, title_page = true) => [
        ...title_page ? [{type: 'title', id: `${book}-t1`, title}] : [],
        {type: 'passage', id: `${book}-1`, book, style},
        {type: 'passage', id: `${book}-2`, book, style},
    ]),
    illustrated_cover_image: vi.fn((books:string[], style:string) => {
        return {kind: 'url', url: `img:${style}:${books.join(',')}`}
    }),
}))


import {
    build_new_blueprint, clean_wizard_draft, fit_subtitle_lines, get_default_draft,
    is_wizard_step_valid, read_wizard_state, type_preset_image, wizard_auto_title,
    wizard_cover_photo, wizard_first_story, wizard_subtitle_lines, wizard_subtitle,
    wizard_auto_subtitle, wizard_cover_ids, wizard_cover_label, wizard_default_bible,
    follow_type_bible, TYPE_PRESETS,
} from '@/services/new_design'
import {seed_cover_preset, apply_title_lines} from '@/services/cover'
import {story_subtitle, story_in} from '@/services/stories'
import {story_title_lines} from '@/services/story_titles'

import type {DraftPassage, NewDesignCover, NewDesignDraft} from '@/services/new_design'
import type {ContentPictureStory} from '@/services/types'
import type {GetResourcesItem} from '@gracious.tech/fetch-client'


// A free-text passage line, parsed (or not, without a book)
function line(id:string, book:string|null, start_chapter:number|null = 1):DraftPassage{
    return {id, text: `${book} ${start_chapter}`, book, start_chapter, start_verse: null,
        end_chapter: start_chapter, end_verse: null}
}


// A draft with the given answers over the blank default
function draft(overrides:Partial<NewDesignDraft> = {}):NewDesignDraft{
    return {...get_default_draft(), bibles: ['eng_bsb'], service_id: 'home', size_id: 'a4',
        ...overrides}
}


beforeEach(() => {
    reset_content()
    set_translations(['eng_bsb', 'spa_rvr'])
})


describe('clean_wizard_draft', () => {

    it('is null for a design the wizard never made', () => {
        expect(clean_wizard_draft(null)).toBe(null)
        expect(clean_wizard_draft(undefined)).toBe(null)
    })

    it('falls back to a blank draft for something that isn\'t one at all', () => {
        expect(clean_wizard_draft('not a draft')).toEqual(get_default_draft())
        expect(clean_wizard_draft(42)).toEqual(get_default_draft())
    })

    it('degrades a bad field to "not chosen yet", keeping the rest', () => {
        const cleaned = clean_wizard_draft({...draft({title: 'Mine'}), type: 'not_a_type',
            passages: [line('l1', 'jhn'), {id: 'l2', text: 7, book: 'rom'}]})
        expect(cleaned!.type).toBe(null)
        expect(cleaned!.title).toBe('Mine')
        // A single bad field in a line blanks that field, not the line
        expect(cleaned!.passages.map(passage => [passage.id, passage.text, passage.book]))
            .toEqual([['l1', 'jhn 1', 'jhn'], ['l2', '', 'rom']])
    })

    it('swaps a withdrawn translation for another in its language', () => {
        expect(clean_wizard_draft(draft({bibles: ['spa_old', 'eng_bsb']}))!.bibles)
            .toEqual(['spa_rvr', 'eng_bsb'])
    })

    it('gives a chosen list emptied by withdrawals the default translation', () => {
        expect(clean_wizard_draft(draft({bibles: ['xyz_gone']}))!.bibles).toEqual(['eng_bsb'])
    })

    it('leaves an empty list empty, since that means the step isn\'t reached yet', () => {
        expect(clean_wizard_draft(draft({bibles: []}))!.bibles).toEqual([])
    })

    it('reads a draft of the former bilingual type as the regular type', () => {
        expect(clean_wizard_draft({...draft(), type: 'bilingual'})!.type).toBe('regular')
    })

    it('reads a draft from before illustrated Bibles as having no picture style', () => {
        const {illustration_style: _, ...older} = draft()
        expect(clean_wizard_draft(older)!.illustration_style).toBe(null)
    })

})


describe('wizard_default_bible', () => {

    beforeEach(() => {
        set_translations(['eng_bsb', 'eng_ev', 'spa_rvr'])
    })

    it('starts a picture story in EV and an illustrated Bible in BSB, over other English',
            () => {
        expect(wizard_default_bible('picture_story')).toBe('eng_ev')
        expect(wizard_default_bible('regular')).toBe('eng_bsb')
        expect(wizard_default_bible(null)).toBe('eng_bsb')
        // even after the user last used EV
        content.collection.get_preferred_resource = () => ({id: 'eng_ev'}) as GetResourcesItem
        expect(wizard_default_bible('illustrated')).toBe('eng_bsb')
    })

    it('keeps a pictured type in the user\'s own language when it isn\'t English', () => {
        content.collection.get_preferred_resource = () => ({id: 'spa_rvr'}) as GetResourcesItem
        expect(wizard_default_bible('picture_story')).toBe('spa_rvr')
    })

    it('keeps the usual English one when fetch.bible no longer has EV', () => {
        set_translations(['eng_bsb'])
        expect(wizard_default_bible('picture_story')).toBe('eng_bsb')
    })

    it('subtitles a pictured draft by its translation before its translation step', () => {
        content.collection.get_preferred_resource = () => ({id: 'eng_ev'}) as GetResourcesItem
        expect(wizard_auto_subtitle(draft({type: 'illustrated', bibles: []})))
            .toMatch(/^eng_bsb/i)
    })

    it('swaps a translation left at its type\'s default for the new type\'s', () => {
        const left = draft({type: 'regular', bibles: ['eng_bsb']})
        follow_type_bible(left, 'picture_story')
        expect(left.bibles).toEqual(['eng_ev'])
        follow_type_bible({...left, type: 'picture_story'}, 'regular')
        expect(left.bibles).toEqual(['eng_bsb'])
    })

    it('keeps a translation picked by hand, or two, when the type changes', () => {
        const picked = draft({type: 'regular', bibles: ['spa_rvr']})
        follow_type_bible(picked, 'picture_story')
        expect(picked.bibles).toEqual(['spa_rvr'])
        const two = draft({type: 'regular', bibles: ['eng_bsb', 'spa_rvr']})
        follow_type_bible(two, 'illustrated')
        expect(two.bibles).toEqual(['eng_bsb', 'spa_rvr'])
    })

})


describe('read_wizard_state', () => {

    it('keeps the simplified editor only for a design that has a draft to show', () => {
        expect(read_wizard_state({wizard_draft: draft(), simple_mode: true}).simple_mode).toBe(true)
        expect(read_wizard_state({wizard_draft: null, simple_mode: true}))
            .toEqual({wizard_draft: null, simple_mode: false})
        expect(read_wizard_state({wizard_draft: draft()}).simple_mode).toBe(false)
    })

})


describe('type_preset_image', () => {

    it('gives every type a picture', () => {
        for (const preset of TYPE_PRESETS){
            expect(type_preset_image(preset.image, 'en', false)).toBeTruthy()
            expect(type_preset_image(preset.image, 'en', true)).toBeTruthy()
        }
    })

    it('shows a picture type the same picture in every locale', () => {
        expect(type_preset_image('illustrated', 'ar', false))
            .toBe(type_preset_image('illustrated', 'en', false))
    })

    it('shows a picture type without images of God while they\'re hidden', () => {
        for (const image of ['picture_story', 'illustrated']){
            expect(type_preset_image(image, 'en', true)).toContain(`type_${image}_no_god`)
            expect(type_preset_image(image, 'en', false)).not.toContain('no_god')
        }
        // Text types have no pictures to hide
        expect(type_preset_image('standard', 'en', true))
            .toBe(type_preset_image('standard', 'en', false))
    })

})


describe('wizard_auto_title', () => {

    it('is blank before any passage is chosen', () => {
        expect(wizard_auto_title(draft({book_mode: 'passages', passages: []}))).toBe('')
    })

    it('names the first passage in the first translation, in capitals', () => {
        // The content stub formats references as "<bible>:<book> <chapters>"
        expect(wizard_auto_title(draft({book_mode: 'passages', passages: [line('l1', 'jhn', 3)]})))
            .toBe('ENG_BSB:JHN 3')
    })

})


describe('wizard_first_story', () => {

    it('picks the first chosen story in canonical order, with its section image', async () => {
        const first = await wizard_first_story(draft({type: 'picture_story', book_mode: 'books',
            stories: ['mrk_4:1-9', 'mrk_1:1-8']}))
        expect(first?.story.heading).toBe('John the Baptist')
        expect(first?.photo).toEqual({kind: 'url', url: 'img:mrk_1:1-8'})
    })

    it('is null for other types, or none chosen', async () => {
        expect(await wizard_first_story(draft({stories: ['mrk_1:1-8']}))).toBe(null)
        expect(await wizard_first_story(draft({type: 'picture_story', book_mode: 'books'})))
            .toBe(null)
    })

    it('ignores a passages mode left over from a text type', async () => {
        const first = await wizard_first_story(draft({type: 'picture_story',
            book_mode: 'passages', stories: ['mrk_1:1-8']}))
        expect(first?.story.heading).toBe('John the Baptist')
    })

    it('heads the story in the design\'s first translation\'s words', async () => {
        vi.mocked(story_in).mockImplementationOnce(async (story, bible) => {
            return {...story, heading: `${story.heading} in ${bible}`}
        })
        const first = await wizard_first_story(draft({type: 'picture_story', book_mode: 'books',
            bibles: ['spa_rvr', 'eng_bsb'], stories: ['mrk_1:1-8']}))
        expect(first?.story.heading).toBe('John the Baptist in spa_rvr')
    })

    it('gives the title field the first story\'s heading as its placeholder', async () => {
        const story_draft = draft({type: 'picture_story', book_mode: 'books',
            stories: ['mrk_4:1-9']})
        const first = await wizard_first_story(story_draft)
        expect(wizard_auto_title(story_draft, first?.story ?? null)).toBe('The Sower')
    })

})


describe('two translations', () => {

    it('make any type\'s text smaller and closer, without footnotes', async () => {
        const passages = {book_mode: 'passages' as const, passages: [line('l1', 'jhn')]}
        const one = await build_new_blueprint(draft({...passages, type: 'regular'}))
        expect([one.font_size, one.line_height, one.show_footnotes]).toEqual([10, 1.35, true])
        const two = await build_new_blueprint(draft({...passages, type: 'regular',
            bibles: ['eng_bsb', 'spa_rvr']}))
        expect([two.font_size, two.line_height, two.show_footnotes]).toEqual([9, 1.2, false])
        expect(two.bibles).toEqual(['eng_bsb', 'spa_rvr'])
    })

    it('leave headings as the type has them', async () => {
        const passages = {book_mode: 'passages' as const, passages: [line('l1', 'jhn')],
            bibles: ['eng_bsb', 'spa_rvr']}
        expect((await build_new_blueprint(draft({...passages, type: 'regular'}))).show_headings)
            .toBe(true)
        expect((await build_new_blueprint(draft({...passages, type: 'reading'}))).show_headings)
            .toBe(false)
        const regular = await build_new_blueprint(draft({...passages, type: 'regular'}))
        expect([regular.show_headings_align, regular.spacing]).toEqual(['start', 'normal'])
    })

    it('shrink an illustrated Bible\'s larger text less far', async () => {
        const blueprint = await build_new_blueprint(draft({type: 'illustrated',
            illustration_style: 'sweetpub', books: ['mat'], bibles: ['eng_bsb', 'spa_rvr']}))
        expect([blueprint.font_size, blueprint.line_height]).toEqual([10, 1.2])
    })

    it('count only translations actually chosen', async () => {
        const blueprint = await build_new_blueprint(draft({book_mode: 'passages',
            passages: [line('l1', 'jhn')], bibles: ['eng_bsb', '']}))
        expect(blueprint.font_size).toBe(10)
    })

})


describe('is_wizard_step_valid', () => {

    it('needs an illustrated Bible\'s picture style before the type is chosen', () => {
        expect(is_wizard_step_valid(draft({type: 'illustrated'}), 'type')).toBe(false)
        expect(is_wizard_step_valid(draft({type: 'illustrated', illustration_style: 'wildbible'}),
            'type')).toBe(true)
        // Other types need no style
        expect(is_wizard_step_valid(draft({type: 'regular'}), 'type')).toBe(true)
    })

    // A picture story or illustrated Bible is offered its own cover styles, a regular design
    // its own, and minimal ink only when printing at home
    it('accepts only a cover style the draft is offered', () => {
        const valid = (overrides:Partial<NewDesignDraft>) =>
            is_wizard_step_valid(draft(overrides), 'cover')
        expect(wizard_cover_ids(draft({type: 'regular', service_id: 'lulu'})))
            .toEqual(['photo', 'pattern', 'icon'])
        expect(wizard_cover_ids(draft({type: 'regular', service_id: 'home'})))
            .toEqual(['photo', 'pattern', 'icon', 'minimal'])
        expect(wizard_cover_ids(draft({type: 'picture_story', service_id: 'lulu'})))
            .toEqual(['full_front', 'two_thirds', 'painted'])
        expect(wizard_cover_ids(draft({type: 'picture_story', service_id: 'home'})))
            .toEqual(['full_front', 'two_thirds', 'painted', 'minimal'])
        expect(wizard_cover_ids(draft({type: 'illustrated', service_id: 'lulu'})))
            .toEqual(['full_front', 'two_thirds', 'pattern'])
        expect(wizard_cover_ids(draft({type: 'illustrated', service_id: 'home'})))
            .toEqual(['full_front', 'two_thirds', 'pattern', 'minimal'])
        expect(valid({type: 'regular', cover: 'icon'})).toBe(true)
        expect(valid({type: 'regular', cover: 'painted'})).toBe(false)
        expect(valid({type: 'picture_story', cover: 'painted'})).toBe(true)
        expect(valid({type: 'picture_story', cover: 'pattern'})).toBe(false)
        expect(valid({type: 'picture_story', cover: 'icon'})).toBe(false)
        expect(valid({type: 'illustrated', cover: 'pattern'})).toBe(true)
        expect(valid({type: 'illustrated', cover: 'painted'})).toBe(false)
        expect(valid({type: 'regular', cover: 'minimal', service_id: 'lulu'})).toBe(false)
        expect(valid({type: 'regular', cover: null})).toBe(false)
        // Each style has a label of its own
        const t = (key:string) => key
        const labels = ['photo', 'pattern', 'icon', 'minimal', 'full_front', 'two_thirds',
            'painted'].map(id => wizard_cover_label(id as NewDesignCover, t as never))
        expect(new Set(labels).size).toBe(labels.length)
    })

    it('takes an illustrated Bible\'s books whatever mode the books step was last left in', () => {
        const passages = {book_mode: 'passages' as const, passages: [line('l1', 'jhn')]}
        expect(is_wizard_step_valid(draft({type: 'illustrated', ...passages}), 'books'))
            .toBe(false)
        expect(is_wizard_step_valid(draft({type: 'illustrated', ...passages, books: ['mrk']}),
            'books')).toBe(true)
        expect(is_wizard_step_valid(draft({type: 'regular', ...passages}), 'books')).toBe(true)
    })

})


describe('illustrated Bibles', () => {

    // The books eng_bsb has, in canonical order
    beforeEach(() => {
        set_books('eng_bsb', {mat: {available: true, nt: true}, mrk: {available: true, nt: true},
            luk: {available: true, nt: true}, jud: {available: true, nt: true}})
    })

    it('makes each chosen book\'s sections its content, in canonical order', async () => {
        const blueprint = await build_new_blueprint(draft({type: 'illustrated',
            illustration_style: 'sweetpub', books: ['luk', 'mat'], book_mode: 'passages',
            passages: [line('l1', 'rom')]}))
        // Each book opens under its name in the first translation (the stub's reference format);
        // the passage list is ignored
        const named = (book:string) => expect.stringMatching(new RegExp(`^eng_bsb:${book}\\b`))
        // after a contents page
        expect(blueprint.content).toEqual([
            // listing only the books' title pages, not their sections
            {type: 'toc', id: expect.any(String), title: null, label: 'title', passages: false,
                include: {}, group: {}},
            {type: 'title', id: 'mat-t1', title: named('mat')},
            {type: 'passage', id: 'mat-1', book: 'mat', style: 'sweetpub'},
            {type: 'passage', id: 'mat-2', book: 'mat', style: 'sweetpub'},
            {type: 'title', id: 'luk-t1', title: named('luk')},
            {type: 'passage', id: 'luk-1', book: 'luk', style: 'sweetpub'},
            {type: 'passage', id: 'luk-2', book: 'luk', style: 'sweetpub'},
        ])
        // with their chapters marked by badges, having no title pages of their own
        expect([blueprint.show_chapters, blueprint.show_chapters_style]).toEqual([true, 'pill'])
        // Sections are headed by our shared headings rather than the translation's own, any
        // title a user adds showing inline
        expect([blueprint.show_headings, blueprint.standard_headings]).toEqual([true, true])
        expect(blueprint.passage_title).toBe('heading')
        // and each section opens like a story, under a centred heading, with relaxed spacing
        expect([blueprint.show_headings_align, blueprint.spacing]).toEqual(['center', 'relaxed'])
        // in larger text than the default, under headings larger again
        expect([blueprint.font_size, blueprint.show_headings_size]).toEqual([12, 1.25])
    })

    it('gives a single book no contents page, its chapters opening on title pages', async () => {
        const blueprint = await build_new_blueprint(draft({type: 'illustrated',
            illustration_style: 'sweetpub', books: ['mat']}))
        // No title page for the book itself, as the cover names it
        expect(blueprint.content.map(item => item.id)).toEqual(['mat-1', 'mat-2'])
        expect([blueprint.show_chapters, blueprint.show_chapters_style])
            .toEqual([true, 'titlepage'])
    })

    it('marks no chapters of a lone book of one chapter, which opens on its title page',
            async () => {
        const blueprint = await build_new_blueprint(draft({type: 'illustrated',
            illustration_style: 'sweetpub', books: ['jud']}))
        expect(blueprint.content.map(item => item.id)).toEqual(['jud-t1', 'jud-1', 'jud-2'])
        expect(blueprint.show_chapters).toBe(false)
    })

    it('titles sections inline even when printed professionally', async () => {
        const blueprint = await build_new_blueprint(draft({type: 'illustrated',
            illustration_style: 'sweetpub', books: ['mat'], service_id: 'lulu'}))
        expect(blueprint.passage_title).toBe('heading')
    })

    it('illustrates a photo cover with a picture in its style, as no picture story', async () => {
        const illustrated = draft({type: 'illustrated', illustration_style: 'wildbible',
            books: ['mrk'], cover: 'full_front'})
        expect(await wizard_cover_photo(illustrated))
            .toEqual({kind: 'url', url: 'img:wildbible:mrk'})
        await build_new_blueprint(illustrated)
        expect(vi.mocked(seed_cover_preset)).toHaveBeenLastCalledWith('full_front', expect.anything(),
            {kind: 'url', url: 'img:wildbible:mrk'}, false)
        // Nothing to take one from before a style is chosen
        expect(await wizard_cover_photo(draft({type: 'illustrated', books: ['mrk']}))).toBe(null)
    })

})


describe('build_new_blueprint', () => {

    it('borders images by where the design is printed and whether it\'s a picture design',
            async () => {
        const style = async (overrides:Partial<NewDesignDraft>) =>
            (await build_new_blueprint(draft(overrides))).image_style
        expect(await style({type: 'regular', books: ['rom']})).toBe('padded')
        expect(await style({type: 'picture_story', stories: ['mrk_1:1-8']})).toBe('painted')
        expect(await style({type: 'illustrated', books: ['mrk'], illustration_style: 'wildbible'}))
            .toBe('painted')
        expect(await style({type: 'illustrated', books: ['mrk'], illustration_style: 'wildbible',
            service_id: 'lulu', size_id: 'digest'})).toBe('borderless')
        expect(await style({type: 'regular', books: ['rom'], service_id: 'lulu',
            size_id: 'digest'})).toBe('borderless')
    })

    it('hyphenates only the text types', async () => {
        const hyphenate = async (overrides:Partial<NewDesignDraft>) =>
            (await build_new_blueprint(draft(overrides))).hyphenate
        expect(await hyphenate({type: 'regular', books: ['rom']})).toBe(true)
        expect(await hyphenate({type: 'picture_story', stories: ['mrk_1:1-8']})).toBe(false)
        expect(await hyphenate({type: 'illustrated', books: ['mrk'],
            illustration_style: 'wildbible'})).toBe(false)
    })

    it('heads a text type\'s passages with title pages only when printed professionally',
            async () => {
        const passage_title = async (overrides:Partial<NewDesignDraft>) =>
            (await build_new_blueprint(draft({books: ['rom'], ...overrides}))).passage_title
        expect(await passage_title({type: 'regular'})).toBe('heading')
        expect(await passage_title({type: 'reading'})).toBe('heading')
        expect(await passage_title({type: 'regular', service_id: 'lulu', size_id: 'digest'}))
            .toBe('titlepage')
        expect(await passage_title({type: 'notes', service_id: 'lulu', size_id: 'digest'}))
            .toBe('titlepage')
        // Picture stories always use them (once there's more than one)
        expect(await passage_title({type: 'picture_story', stories: ['mrk_1:1-8', 'mrk_4:1-9']}))
            .toBe('titlepage')
    })

    it('opens a professionally printed text design of several passages with a contents page',
            async () => {
        set_books('eng_bsb', {gen: {available: true, ot: true}, rom: {available: true, nt: true}})
        const pro = {service_id: 'lulu', size_id: 'digest'}
        const types = async (overrides:Partial<NewDesignDraft>) =>
            (await build_new_blueprint(draft(overrides))).content.map(item => item.type)
        const several = await build_new_blueprint(draft({type: 'regular', books: ['rom', 'gen'],
            ...pro}))
        expect(several.content.map(item => item.type)).toEqual(['toc', 'passage', 'passage'])
        // listing every passage, unlike an illustrated Bible's, each under its automatic title
        expect(several.content[0]).toMatchObject({passages: true})
        expect(several.content.slice(1)).toMatchObject([{title: null}, {title: null}])
        // The user's own passage list too, even of a single book
        expect(await types({book_mode: 'passages',
            passages: [line('l1', 'rom', 8), line('l2', 'rom', 12)], ...pro}))
            .toEqual(['toc', 'passage', 'passage'])
        // but not a single book, nor anything printed at home
        expect(await types({type: 'regular', books: ['rom'], ...pro})).toEqual(['passage'])
        expect(await types({type: 'regular', books: ['rom', 'gen']}))
            .toEqual(['passage', 'passage'])
        expect(await types({book_mode: 'passages',
            passages: [line('l1', 'rom', 8), line('l2', 'gen', 1)]}))
            .toEqual(['passage', 'passage'])
    })

    it('starts a lone book under its inline heading at home, but on its title page professionally',
            async () => {
        set_books('eng_bsb', {rom: {available: true, nt: true}})
        const lone = await build_new_blueprint(draft({type: 'regular', books: ['rom']}))
        expect(lone.content).toMatchObject([{type: 'passage', title: null}])
        expect(lone.passage_title).toBe('heading')
        const lone_pro = await build_new_blueprint(draft({type: 'regular', books: ['rom'],
            service_id: 'lulu', size_id: 'digest'}))
        expect(lone_pro.content).toMatchObject([{type: 'passage', title: null}])
        expect(lone_pro.passage_title).toBe('titlepage')
    })

    it('opens a design of several picture stories with a contents page, wherever printed',
            async () => {
        const stories = async (ids:string[]) => (await build_new_blueprint(
            draft({type: 'picture_story', stories: ids}))).content.map(item => item.type)
        expect(await stories(['mrk_4:1-9', 'mrk_1:1-8']))
            .toEqual(['toc', 'picture_story', 'picture_story'])
        expect(await stories(['mrk_4:1-9'])).toEqual(['picture_story'])
    })

    it('gives a lone picture story no title page, keeping its heading', async () => {
        const build = (ids:string[]) => build_new_blueprint(draft({type: 'picture_story',
            stories: ids, service_id: 'lulu', size_id: 'digest'}))
        const lone = await build(['mrk_4:1-9'])
        expect(lone.passage_title).toBe(null)
        expect(lone.content[0]).toMatchObject({type: 'picture_story', title: expect.any(String)})
        expect((await build(['mrk_4:1-9', 'mrk_1:1-8'])).passage_title).toBe('titlepage')
    })

    it('gives a picture story\'s covers its first story\'s image', async () => {
        const stories = {type: 'picture_story' as const, book_mode: 'books' as const,
            stories: ['mrk_4:1-9', 'mrk_1:1-8'], service_id: 'home'}
        for (const cover of ['full_front', 'two_thirds', 'painted', 'minimal'] as const){
            await build_new_blueprint(draft({...stories, cover}))
            expect(vi.mocked(seed_cover_preset)).toHaveBeenLastCalledWith(cover,
                expect.anything(), {kind: 'url', url: 'img:mrk_1:1-8'}, true)
        }
    })

    it('seeds other types\' covers as not picture stories', async () => {
        await build_new_blueprint(draft({book_mode: 'passages', passages: [line('l1', 'rom', 8)],
            cover: 'icon'}))
        expect(vi.mocked(seed_cover_preset)).toHaveBeenLastCalledWith('icon', expect.anything(),
            null, false)
    })

    it('subtitles the cover with the translations\' names until the field is edited', async () => {
        const subtitle = async (overrides:Partial<NewDesignDraft>) => (await build_new_blueprint(
            draft({cover: 'icon', books: ['jhn'], ...overrides}))).cover!.form['subtitle']
        // In capitals, as the styles print an automatic title
        expect(await subtitle({})).toBe('ENG_BSB LOCAL')
        expect(await subtitle({bibles: ['eng_bsb', 'spa_rvr']}))
            .toBe('ENG_BSB LOCAL\nSPA_RVR LOCAL')
        // The user's own, as typed but trimmed, and cleared means none
        expect(await subtitle({subtitle: ' Pocket Edition '})).toBe('Pocket Edition')
        expect(await subtitle({subtitle: ''})).toBe('')
        // One line per translation, any more joined onto the last
        expect(await subtitle({subtitle: 'One \n Two'})).toBe('One Two')
        expect(await subtitle({bibles: ['eng_bsb', 'spa_rvr'], subtitle: 'One \n Two\nThree'}))
            .toBe('One\nTwo Three')
    })

    it('titles a picture story\'s cover by its first story\'s heading and reference', async () => {
        const stories = draft({type: 'picture_story', book_mode: 'books', cover: 'full_front',
            stories: ['mrk_4:1-9', 'mrk_1:1-8']})
        vi.mocked(story_subtitle).mockImplementation(story => `ref ${story.id}`)
        try {
            const form = (await build_new_blueprint(stories)).cover!.form
            // The first story's heading as written, not in capitals (see wizard_title_case)
            expect(form['title1']).toBe('John the Baptist')
            expect(form['subtitle']).toBe('ref mrk_1:1-8')
            // The user's own still wins
            expect(wizard_subtitle({...stories, subtitle: 'Mine'})).toBe('Mine')
            // Nothing to take one from before a story is chosen
            expect(wizard_auto_subtitle({...stories, stories: []})).toBe('')
            // A story headed by its reference has none under its automatic title, which says it
            // already, but keeps it under a title of the user's own
            vi.mocked(story_subtitle).mockImplementation(() => '')
            expect((await build_new_blueprint(stories)).cover!.form['subtitle']).toBe('')
            expect((await build_new_blueprint({...stories, title: 'Mine'})).cover!.form['subtitle'])
                .toBe('ref mrk_1:1-8')
        } finally {
            vi.mocked(story_subtitle).mockImplementation(() => '')
        }
    })

    // A picture story's automatic title is laid out in lines where its heading has a layout,
    // while one the user typed stays as typed
    it('lays a picture story\'s automatic title out in lines', async () => {
        const lines = [{text: 'The', small: true}, {text: 'Sower'}]
        vi.mocked(story_title_lines).mockResolvedValue(lines)
        try {
            const stories = draft({type: 'picture_story', book_mode: 'books', cover: 'full_front',
                stories: ['mrk_4:1-9'], bibles: ['eng_bsb']})
            const form = (await build_new_blueprint(stories)).cover!.form
            expect(vi.mocked(apply_title_lines)).toHaveBeenLastCalledWith(form, lines)
            expect(vi.mocked(story_title_lines)).toHaveBeenLastCalledWith(
                expect.objectContaining({id: 'mrk_4:1-9'}), 'eng_bsb')
            vi.mocked(apply_title_lines).mockClear()
            await build_new_blueprint({...stories, title: 'My own'})
            expect(vi.mocked(apply_title_lines)).not.toHaveBeenCalled()
        } finally {
            vi.mocked(story_title_lines).mockResolvedValue(null)
        }
    })

    it('fits a subtitle to its lines, leaving whitespace alone when it fits', () => {
        expect(fit_subtitle_lines('One \n', 2)).toBe('One \n')
        expect(fit_subtitle_lines('One\n\nTwo', 1)).toBe('One Two')
        expect(fit_subtitle_lines('One\nTwo \n Three', 2)).toBe('One\nTwo Three')
    })

    it('allows a second subtitle line only with a second translation', () => {
        expect(wizard_subtitle_lines(draft())).toBe(1)
        expect(wizard_subtitle_lines(draft({bibles: []}))).toBe(1)
        expect(wizard_subtitle_lines(draft({bibles: ['eng_bsb', 'spa_rvr']}))).toBe(2)
    })

    it('reads a draft from before subtitles as following the translations', () => {
        const {subtitle: _, ...older} = draft()
        expect(clean_wizard_draft(older)!.subtitle).toBe(null)
    })

    it('keeps free-text passages in the user\'s order, skipping lines that didn\'t parse', async () => {
        const blueprint = await build_new_blueprint(draft({book_mode: 'passages', passages: [
            line('l1', 'rom', 8), line('l2', null), line('l3', 'gen', 1)]}))
        expect(blueprint.content.map(item => item.type === 'passage' && item.book))
            .toEqual(['rom', 'gen'])
        // Headings are left to the render pipeline (null = auto)
        expect(blueprint.content.every(item => item.type === 'passage' && item.title === null))
            .toBe(true)
    })

    it('builds a picture story from its stories, never a passage list', async () => {
        const blueprint = await build_new_blueprint(draft({type: 'picture_story',
            book_mode: 'passages', passages: [line('l1', 'rom', 8)], stories: ['mrk_1:1-8']}))
        const stories = blueprint.content as ContentPictureStory[]
        expect(stories.map(story => [story.type, story.title]))
            .toEqual([['picture_story', 'John the Baptist']])
    })

    it('gives a minimal-ink design a cover like any other style, adding no pages', async () => {
        const blueprint = await build_new_blueprint(draft({service_id: 'home', cover: 'minimal',
            title: ' Psalms ', book_mode: 'passages', passages: [line('l1', 'psa', 23)]}))
        expect(vi.mocked(seed_cover_preset)).toHaveBeenLastCalledWith('minimal',
            expect.anything(), null, false)
        expect(blueprint.cover!.title_custom).toBe(true)
        expect(blueprint.content.map(item => item.type)).toEqual(['passage'])
        expect(blueprint.last_item_at_end).toBe(false)
        // The title prints on the cover; the design's own name stays blank
        expect(blueprint.name).toBe('')
    })

    it('marks a cover\'s title as the user\'s own once the wizard\'s field is edited', async () => {
        const passages = {book_mode: 'passages' as const, passages: [line('l1', 'jhn')]}
        const titled = await build_new_blueprint(draft({...passages, cover: 'photo',
            title: ' My Gospel '}))
        expect(titled.cover!.title_custom).toBe(true)
        expect(titled.cover!.form['title1']).toBe('My Gospel')
        // Cleared is no title on the cover, and still the user's own
        const cleared = await build_new_blueprint(draft({...passages, cover: 'photo', title: '  '}))
        expect(cleared.cover!.title_custom).toBe(true)
        expect(cleared.cover!.form['title1']).toBe('')
        // Never edited follows the content, exactly as the wizard's title field shows it: in
        // capitals but for a picture story's
        const auto_draft = draft({...passages, cover: 'photo', title: null})
        const auto = await build_new_blueprint(auto_draft)
        expect(auto.cover!.title_custom).toBe(false)
        expect(auto.cover!.form['title1']).toBe('ENG_BSB:JHN 1')
        expect(auto.cover!.form['title1']).toBe(wizard_auto_title(auto_draft))
        const story = await build_new_blueprint(draft({type: 'picture_story', cover: 'full_front',
            stories: ['mrk_4:1-9']}))
        expect(story.cover!.form['title1']).toBe('The Sower')
        // The design's own name stays blank either way, so it's listed by its content
        expect([titled.name, cleared.name, auto.name]).toEqual(['', '', ''])
    })

    it('reads a blank title from before subtitles as following the content', () => {
        const {subtitle: _, ...older} = draft({title: ''})
        expect(clean_wizard_draft(older)!.title).toBe(null)
        // A blank title saved since then is deliberately none
        expect(clean_wizard_draft(draft({title: ''}))!.title).toBe('')
    })

})
