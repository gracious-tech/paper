
// The printing-service chooser: what it lists, and what moving a design to a service changes.

import {afterEach, describe, it, expect, vi} from 'vitest'
import {list_services} from 'printing-services'

import {apply_service, cover_prints_to_edge, service_groups, service_note, service_switch,
    starting_country} from '@/services/printing_services'

import {make_blueprint} from './helpers/blueprint'
import {echo_t as t} from './helpers/i18n'

import type {BindingTypeId, InkTypeId, SizeId} from 'printing-services'
import type {Blueprint, CoverConfig} from '@/services/types'


// A Lulu paperback, the usual starting point for moving elsewhere
const lulu = make_blueprint({service_id: 'lulu', booklet: false, size_id: 'us_letter',
    binding_type: 'paperback', ink_type: 'bw', paper_type: 'cream'})


describe('service_groups', () => {

    const options = service_groups(t, 'en').flatMap(group => group.options)

    it('lists every service once, after the service-less modes', () => {
        const ids = options.map(option => option.id)
        expect(ids.slice(0, 2)).toEqual(['home', 'custom'])
        expect(ids.slice(2).sort()).toEqual(list_services().map(service => service.id).sort())
    })

    it('names the bindings, and the sizes of a service that has few', () => {
        const cooper = options.find(option => option.id === 'cooper_family')!
        expect(cooper.bindings).toEqual(['options.paper.binding_kind_spiral'])
        expect(cooper.facts).toEqual(['US Letter', 'options.paper.service_pages(min=50, max=600)'])
        expect(cooper.image).toBeTruthy()
        expect(cooper.logo).toBe(false)
        expect(cooper.website).toMatch(/^https:/)
    })

    it('recommends only Lulu', () => {
        expect(options.filter(option => option.recommended).map(option => option.id))
            .toEqual(['lulu'])
    })

    it('names one or two sizes together, leaving out their landscape versions', () => {
        const sizes = (id:string) => options.find(option => option.id === id)!.facts[0]
        expect(sizes('officeworks')).toBe('A5/A4')
        expect(sizes('ctrlprint')).toBe('A5/A4')
        expect(sizes('lulu')).toMatch(/^options\.paper\.service_sizes/)
    })

    it('badges a service with each kind of binding once, simplest first', () => {
        const by_id = (id:string) => options.find(option => option.id === id)!.bindings
        expect(by_id('lulu')).toEqual(['options.paper.binding_kind_booklet',
            'options.paper.binding_kind_spiral', 'options.paper.binding_kind_paperback',
            'options.paper.binding_kind_hardcover'])
        expect(by_id('ctrlprint')).toEqual(['options.paper.binding_kind_booklet',
            'options.paper.binding_kind_spiral', 'options.paper.binding_kind_paperback'])
        expect(by_id('officeworks')).toEqual(['options.paper.binding_kind_booklet'])
    })

    it('badges every service with its bindings, and only services', () => {
        for (const option of options){
            const is_service = !['home', 'custom'].includes(option.id)
            expect(option.bindings.length > 0).toBe(is_service)
        }
    })

    it('shows every service as a picture or a logo', () => {
        for (const option of options.filter(item => item.id !== 'custom')){
            expect(option.image, option.id).toBeTruthy()
        }
        expect(options.filter(option => option.logo).map(option => option.id).sort())
            .toEqual(['ctrlprint', 'kdp', 'lulu', 'officeworks', 'vistaprint_au'])
    })

    it('groups services limited to a country by its name, the United States first', () => {
        const local = service_groups(t, 'en').filter(group => group.country)
        expect(local.map(group => group.title)).toEqual(['United States', 'Australia'])
        expect(local.map(group => group.country)).toEqual(['us', 'au'])
    })
})


describe('starting_country', () => {

    // Set the device's time zone for the rest of a test
    function set_time_zone(time_zone:string):void{
        vi.stubEnv('TZ', time_zone)
    }

    afterEach(() => {
        vi.unstubAllEnvs()
    })

    it('is the user\'s own, if it has services', () => {
        set_time_zone('Australia/Sydney')
        expect(starting_country('home')).toBe('au')
        set_time_zone('America/Chicago')
        expect(starting_country('lulu')).toBe('us')
        set_time_zone('Africa/Nairobi')
        expect(starting_country('home')).toBe(null)
    })

    it('can recognise every country a service is limited to', () => {
        const zones:Record<string, string> = {us: 'America/New_York', au: 'Australia/Perth'}
        for (const country of new Set(list_services().flatMap(item => item.countries ?? []))){
            set_time_zone(zones[country] ?? 'UTC')
            expect(starting_country('home'), country).toBe(country)
        }
    })

    it('is the current service\'s wherever the user is', () => {
        set_time_zone('Australia/Sydney')
        expect(starting_country('cooper_family')).toBe('us')
        set_time_zone('Africa/Nairobi')
        expect(starting_country('ctrlprint')).toBe('au')
    })
})


describe('service_switch', () => {

    // A home booklet, whose size is the sheet it's folded from
    const booklet = make_blueprint({service_id: 'home', booklet: true, size_id: 'us_letter'})

    // A passage with a picture
    const pictured = [{type: 'passage', id: 'a', book: 'gen', start_chapter: null,
        start_verse: null, end_chapter: null, end_verse: null, title: null, title_subtitle: '',
        title_icon: null, image: {url: 'https://example.com/a.jpg'}}] as unknown as Blueprint['content']

    it('keeps what the new service also offers', () => {
        expect(service_switch(lulu, 'kdp', null)).toEqual({service_id: 'kdp', booklet: false,
            size_id: 'us_letter', binding_type: 'paperback', ink_type: 'bw', paper_type: 'cream'})
    })

    it('keeps every size two services share', () => {
        for (const from of list_services()){
            for (const to of list_services()){
                const shared = from.get_sizes().map(size => size.id)
                    .filter(id => to.get_sizes().some(size => size.id === id))
                for (const size_id of shared){
                    expect(service_switch({...lulu, service_id: from.id, size_id}, to.id, null)
                        .size_id, `${from.id} to ${to.id}`).toBe(size_id)
                }
            }
        }
    })

    it('takes the closest size to the finished book otherwise', () => {
        const size = (blueprint:Blueprint, service_id:string) =>
            service_switch(blueprint, service_id, null).size_id
        expect(size(lulu, 'officeworks')).toBe('a4')
        expect(size({...lulu, size_id: 'us_letter_landscape'}, 'ctrlprint')).toBe('a4_landscape')
        expect(size({...lulu, size_id: 'digest'}, 'officeworks')).toBe('a5')
        expect(size(booklet, 'lulu')).toBe('digest')
        expect(size({...booklet, size_id: 'a4'}, 'lulu')).toBe('a5')
        expect(size({...lulu, size_id: '', custom_unit: 'mm', custom_trim_width: 200,
            custom_trim_height: 200}, 'lulu')).toBe('small_square')
        expect(service_switch(booklet, 'lulu', null).booklet).toBe(false)
    })

    it('keeps the sheet or custom size of a design moving to self-managed printing', () => {
        expect(service_switch(booklet, 'custom', null).size_id).toBe('us_letter')
        expect(service_switch({...lulu, size_id: ''}, 'custom', null).size_id).toBe('')
    })

    it('keeps home printing to the sizes home printers take', () => {
        expect(service_switch({...lulu, size_id: 'a5'}, 'home', null).size_id).toBe('a4')
        expect(service_switch(lulu, 'home', null).size_id).toBe('us_letter')
    })

    it('keeps to the same kind of binding, whatever the length', () => {
        const binding = (binding_type:string, from:string, to:string) => service_switch(
            {...lulu, service_id: from, size_id: 'a4', binding_type}, to, 20).binding_type
        expect(binding('paperback_wire', 'ctrlprint', 'lulu')).toBe('paperback_coil')
        expect(binding('paperback_coil', 'cooper_family', 'ctrlprint')).toBe('paperback_coil')
        expect(binding('paperback', 'lulu', 'ctrlprint')).toBe('paperback')
        expect(service_switch({...lulu, size_id: 'us_trade', binding_type: 'hardcover_jacket'},
            'kdp', null).binding_type).toBe('hardcover')
    })

    it('binds a design with no such binding to suit its length', () => {
        const binding = (service_id:string, pages:number|null) =>
            service_switch(booklet, service_id, pages).binding_type
        expect(binding('lulu', 20)).toBe('paperback_stitch')
        expect(binding('lulu', 300)).toBe('paperback')
        expect(binding('lulu', null)).toBe('paperback')
        expect(binding('ctrlprint', 150)).toMatch(/coil|wire/)
        expect(binding('officeworks', 300)).toBe('paperback_stitch')
        expect(service_switch({...booklet, half_blank: 'right'}, 'lulu', 100).binding_type)
            .toBe('paperback_coil')
    })

    it('keeps color as color, and black & white as that', () => {
        const ink = (blueprint:Partial<Blueprint>, to:string) =>
            service_switch({...lulu, ...blueprint}, to, null).ink_type
        expect(ink({ink_type: 'color_premium'}, 'cooper_family')).toBe('color')
        expect(ink({ink_type: 'color', binding_type: 'hardcover', size_id: 'us_trade'}, 'kdp'))
            .toBe('color_premium')
        expect(ink({ink_type: 'bw_premium'}, 'kdp')).toBe('bw')
    })

    it('prints a book with pictures in color unless its service let the user choose', () => {
        const ink = (blueprint:Partial<Blueprint>, to:string) =>
            service_switch({...lulu, ...blueprint}, to, null).ink_type
        expect(ink({content: pictured}, 'kdp')).toBe('color')
        expect(ink({content: pictured, service_id: 'home'}, 'cooper_family')).toBe('color')
        expect(ink({content: pictured, service_id: 'kdp', ink_type: 'bw'}, 'lulu')).toBe('bw')
    })

    it('goes back to black & white after a service with only color', () => {
        const away = {...lulu, ...service_switch(lulu, 'officeworks', null)}
        expect(away.ink_type).toBe('color')
        expect(service_switch(away, 'lulu', null).ink_type).toBe('bw')
    })

    it('takes the most similar paper', () => {
        const paper = (blueprint:Partial<Blueprint>, to:string) =>
            service_switch({...lulu, ...blueprint}, to, null).paper_type
        expect(paper({paper_type: 'white'}, 'kdp')).toBe('white')
        expect(paper({paper_type: 'cream'}, 'cooper_family')).toBe('white')
        expect(paper({paper_type: 'white_coated', size_id: 'a4'}, 'ctrlprint')).toBe('white_coated')
        expect(paper({service_id: 'cooper_family', paper_type: 'white_denser'}, 'lulu')).toBe('white')
    })

    it('gives every design something its new service can print', () => {
        for (const from of list_services()){
            for (const {id: size_id} of from.get_sizes()){
                for (const {id: binding_type} of from.get_binding_types({size: size_id as SizeId})){
                    for (const to of list_services()){
                        const patch = service_switch({...lulu, service_id: from.id, size_id,
                            binding_type}, to.id, null)
                        const label = `${from.id} ${size_id} ${binding_type} to ${to.id}`
                        const chosen = {size: patch.size_id as SizeId,
                            binding_type: patch.binding_type as BindingTypeId,
                            ink_type: patch.ink_type as InkTypeId}
                        const ids = (items:{id:string}[]) => items.map(item => item.id)
                        expect(ids(to.get_binding_types({size: chosen.size})), label)
                            .toContain(patch.binding_type)
                        expect(ids(to.get_ink_types({binding_type: chosen.binding_type})), label)
                            .toContain(patch.ink_type)
                        expect(ids(to.get_paper_types({binding_type: chosen.binding_type,
                            ink_type: chosen.ink_type})), label).toContain(patch.paper_type)
                    }
                }
            }
        }
    })
})


describe('apply_service', () => {

    it('gives a cover a white margin only where it cannot print to the edge', () => {
        const cover = {form: {home_print_margin: false}} as unknown as CoverConfig
        const blueprint = {...lulu, cover}
        apply_service(blueprint, 'cooper_family', null)
        expect(blueprint.service_id).toBe('cooper_family')
        expect(cover.form['home_print_margin']).toBe(true)
        apply_service(blueprint, 'lulu', null)
        expect(cover.form['home_print_margin']).toBe(false)
    })

    it('knows which services print to the edge', () => {
        const edgeless = ['home', ...list_services().map(service => service.id), 'custom']
            .filter(id => !cover_prints_to_edge(id))
        expect(edgeless).toEqual(['home', 'cooper_family'])
    })
})


describe('service_note', () => {

    it('says when the page size would change, whatever the length', () => {
        expect(service_note({...lulu, size_id: 'a5'}, 'cooper_family', 5000, t))
            .toBe('options.paper.service_note_size(size=US Letter)')
    })

    it('has no size to mention when a folded booklet\'s finished size is offered', () => {
        const booklet = make_blueprint({service_id: 'home', booklet: true, size_id: 'a4'})
        expect(service_note(booklet, 'officeworks', 20, t)).toBe(null)
        expect(service_note(booklet, 'cooper_family', 20, t))
            .toBe('options.paper.service_note_size(size=US Letter)')
    })

    it('says when the book is too long or short for it', () => {
        expect(service_note(lulu, 'cooper_family', 700, t))
            .toBe('options.paper.service_note_long(pages=700)')
        expect(service_note(lulu, 'cooper_family', 20, t))
            .toBe('options.paper.service_note_short(pages=20)')
    })

    it('has nothing to say when the book fits, is unmeasured, or is already there', () => {
        expect(service_note(lulu, 'cooper_family', 300, t)).toBe(null)
        expect(service_note(lulu, 'cooper_family', null, t)).toBe(null)
        expect(service_note(lulu, 'lulu', 5000, t)).toBe(null)
        expect(service_note(lulu, 'home', 5000, t)).toBe(null)
    })
})
