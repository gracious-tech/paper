// The printing-service chooser's list, and what choosing one changes.
//
// printing-services knows every service's name, where it prints and what it can bind, but not
// how to pitch it to someone who has never chosen a printer before. So this assembles both: a
// hand-written line (and a picture or logo where there is one) for the service-less modes and the
// services the app has an opinion about, and for every other service a description derived from
// the bindings it offers and how long a document they take. Names always come from
// printing-services itself, never restated here, so a service renamed upstream renames here too.

import {get_common_sizes, list_services} from 'printing-services'
import {content_images, convert_unit, resolve_reading_trim, resolve_trim} from 'paper-bible-typst'

import img_cooper_family from '@/assets/images/service_cooper_family.webp'
import img_home from '@/assets/images/btn_home.webp'
import logo_ctrlprint from '@/assets/images/logo_ctrlprint.webp'
import logo_kdp from '@/assets/images/logo_kdp.svg?url'
import logo_lulu from '@/assets/images/logo_lulu.svg?url'
import logo_officeworks from '@/assets/images/logo_officeworks.svg?url'
import logo_vistaprint_au from '@/assets/images/logo_vistaprint_au.svg?url'
import {binding_preference} from '@/services/binding_advice'
import {country_namer, time_zone_country} from '@/services/locale'

import type {BindingTypeId, InkTypeId, PaperTypeId, ServicePublic, SizeId} from 'printing-services'
import type {Translate} from '@/services/i18n'
import type {Blueprint, MeasureUnit} from '@/services/types'


// How many pages a home-printed booklet can run to — 10 sheets folded in half, about as much as
// an ordinary stapler bites through (a long-arm stapler manages more, but few people own one)
export const HOME_BOOKLET_MAX_PAGES = 40


// Services with a hand-written pitch, by service id. Anything else is described from its
// bindings, so a service added upstream still gets a useful subtitle without being listed here
const SERVICE_DESC_KEYS:Record<string, string> = {
    lulu: 'options.paper.service_desc_lulu',
    kdp: 'options.paper.service_desc_kdp',
    cooper_family: 'options.paper.service_desc_cooper_family',
}


// The service most people should choose, which its card says
const RECOMMENDED_SERVICE = 'lulu'


// Pictures of what a service makes, by service id, for those we have one of
const SERVICE_IMAGES:Record<string, string> = {
    home: img_home,
    cooper_family: img_cooper_family,
}


// Logos of the other services, by service id. KDP's has its words set on
// two lines, as in one line (all its site serves) it's too wide to read at this size
const SERVICE_LOGOS:Record<string, string> = {
    lulu: logo_lulu,
    kdp: logo_kdp,
    officeworks: logo_officeworks,
    vistaprint_au: logo_vistaprint_au,
    ctrlprint: logo_ctrlprint,
}


// The colour a logo is shown on, for those not made for white: the blue of the service's own site
// header, which its white wordmark sits on
const LOGO_BACKGROUNDS:Record<string, string> = {
    kdp: '#232F3E',
    officeworks: '#001080',
}


// The kinds of binding the chooser badges a service with, each covering a group of
// printing-services' bindings, so services can be compared at a glance rather than by their own
// names for them (Lulu's two hardcovers, Officeworks' "Premium Booklet"). Simplest first
const BINDING_KINDS:{key:string, ids:BindingTypeId[]}[] = [
    {key: 'options.paper.binding_kind_booklet', ids: ['paperback_stitch']},
    {key: 'options.paper.binding_kind_spiral', ids: ['paperback_coil', 'paperback_wire']},
    {key: 'options.paper.binding_kind_paperback', ids: ['paperback']},
    {key: 'options.paper.binding_kind_hardcover', ids: ['hardcover', 'hardcover_jacket']},
]


// Most sizes a service can have for its card to name each of them (see service_facts)
const MAX_NAMED_SIZES = 2


// One service (or service-less mode) in the chooser
export interface ServiceOption {
    id:string
    name:string
    description:string
    image:string|null
    logo:boolean  // Whether the image is the service's logo rather than a picture
    background:string|null  // What a logo is shown on, when not white
    bindings:string[]  // The kinds of binding it offers (see BINDING_KINDS), for a real service
    facts:string[]  // Its sizes and page limits, for a real service
    website:string|null
    recommended:boolean
}


// Options under a heading, or without one for the service-less modes
export interface ServiceGroup {
    title:string|null
    country:string|null  // The one country these print in, which the title then names
    options:ServiceOption[]
}


// A page's dimensions, in either unit
interface PageSize {
    width:number
    height:number
    unit:MeasureUnit
}


// The service with an id, or null for the service-less modes and an id nothing knows
function known_service(service_id:string):ServicePublic|null{
    return list_services().find(service => service.id === service_id) ?? null
}


// The shortest and longest document any of a service's bindings takes
function page_range(service:ServicePublic):{min:number, max:number}{
    const limits = Object.values(service.raw.binding_types)
    return {
        min: Math.min(...limits.map(binding => binding.min_pages)),
        max: Math.max(...limits.map(binding => binding.max_pages)),
    }
}


// Describe a service by what it can bind. A service that can only staple can't make a real book
// at all, which is the one thing worth saying up front; anything else is summarised by the
// longest document its bindings take
function describe_service(service:ServicePublic, t:Translate):string{
    const pages = page_range(service).max
    const stitch_only = Object.keys(service.raw.binding_types)
        .every(id => id === 'paperback_stitch')
    if (stitch_only){
        return t("options.paper.service_desc_stitch", {pages})
    }
    return t("options.paper.service_desc_bindings", {pages})
}


// The kinds of binding a service offers, by name, each once
function binding_kinds(service:ServicePublic, t:Translate):string[]{
    const offered = service.get_binding_types().map(binding => binding.id as BindingTypeId)
    return BINDING_KINDS.filter(kind => kind.ids.some(id => offered.includes(id)))
        .map(kind => t(kind.key))
}


// What else a service's card says beside its bindings, in a few words each: its one or two sizes
// by name ("A5/A4"; a longer list is only counted), and how long a book can be. A size turned on
// its side isn't worth naming beside the upright one, but does count as one of a longer list
function service_facts(service:ServicePublic, t:Translate):string[]{
    const facts:string[] = []
    const sizes = service.get_sizes()
    const upright = sizes.filter(size => !size.id.endsWith('_landscape')
        || !sizes.some(other => `${other.id}_landscape` === size.id))
    if (upright.length <= MAX_NAMED_SIZES){
        facts.push(upright.map(size => size.name).join('/'))
    } else {
        facts.push(t("options.paper.service_sizes", {count: sizes.length}))
    }
    facts.push(t("options.paper.service_pages", {...page_range(service)}))
    return facts
}


// One service's entry in the chooser
function service_option(service:ServicePublic, t:Translate):ServiceOption{
    const described = SERVICE_DESC_KEYS[service.id]
    return {
        id: service.id,
        name: service.name,
        description: described ? t(described) : describe_service(service, t),
        image: SERVICE_IMAGES[service.id] ?? SERVICE_LOGOS[service.id] ?? null,
        logo: !SERVICE_IMAGES[service.id] && !!SERVICE_LOGOS[service.id],
        background: LOGO_BACKGROUNDS[service.id] ?? null,
        bindings: binding_kinds(service, t),
        facts: service_facts(service, t),
        website: service.url_website,
        recommended: service.id === RECOMMENDED_SERVICE,
    }
}


// Country leading the country groups, which are otherwise by name
const FIRST_COUNTRY = 'us'


// Every printing option, in the order the chooser shows them: the two service-less modes first
// (unheaded, as neither is a printing service), then services that print worldwide, then a group
// per country that a service is limited to: the United States, then the rest by name
export function service_groups(t:Translate, locale:string):ServiceGroup[]{
    const services = list_services()

    // Home printing and the custom (service-less) mode
    const groups:ServiceGroup[] = [{
        title: null,
        country: null,
        options: [
            {
                id: 'home',
                name: t("options.paper.service_home"),
                description: t("options.paper.service_desc_home", {pages: HOME_BOOKLET_MAX_PAGES}),
                image: SERVICE_IMAGES['home']!,
                logo: false,
                background: null,
                bindings: [],
                facts: [],
                website: null,
                recommended: false,
            },
            {
                id: 'custom',
                name: t("common.custom_menu"),
                description: t("options.paper.service_desc_custom"),
                image: null,
                logo: false,
                background: null,
                bindings: [],
                facts: [],
                website: null,
                recommended: false,
            },
        ],
    }]

    // Services that ship anywhere
    const global = services.filter(service => service.countries === null)
    if (global.length){
        groups.push({
            title: t("options.paper.services_global"),
            country: null,
            options: global.map(service => service_option(service, t)),
        })
    }

    // Then the country-limited ones, grouped under the country's name in the user's language
    const country_name = country_namer(locale)
    const countries = [...new Set(services.flatMap(service => service.countries ?? []))]
    countries.sort((a, b) => Number(b === FIRST_COUNTRY) - Number(a === FIRST_COUNTRY)
        || country_name(a).localeCompare(country_name(b), locale))
    for (const country of countries){
        groups.push({
            title: country_name(country),
            country,
            options: services.filter(service => service.countries?.includes(country))
                .map(service => service_option(service, t)),
        })
    }

    return groups
}


// Which country's services to show to begin with: the one the design's service is limited to, else
// the user's own if any service is limited to it, else none
export function starting_country(service_id:string):string|null{
    const own_country = time_zone_country()
    const limited_to = known_service(service_id)?.countries ?? []
    const choices = limited_to.length ? limited_to
        : list_services().flatMap(service => service.countries ?? [])
    return choices.find(country => country === own_country) ?? limited_to[0] ?? null
}


// Whether a cover can be printed right to the paper's edge. A home printer can't reach it, nor
// can a service that takes no bleed on its covers, so those get bookcover's white margin
export function cover_prints_to_edge(service_id:string):boolean{
    if (service_id === 'home'){
        return false
    }
    const service = known_service(service_id)
    const size = service?.get_sizes()[0]
    const binding = service?.get_binding_types()[0]
    if (!service || !size || !binding){
        return true
    }
    return service.raw.calc_cover_bleed({
        size,
        pages: service.raw.binding_types[binding.id as BindingTypeId]!.min_pages,
        binding_type: binding.id as BindingTypeId,
        ink_type: undefined,
        paper_type: undefined,
    }).gt(0)
}


// How far apart two sizes are, in mm across both dimensions
function size_difference(a:PageSize, b:PageSize):number{
    const mm = (size:PageSize, side:'width'|'height') => convert_unit(size[side], size.unit, 'mm')
    return Math.abs(mm(a, 'width') - mm(b, 'width')) + Math.abs(mm(a, 'height') - mm(b, 'height'))
}


// The id of whichever offered size is closest to one wanted ('' if there are none)
function closest_size(wanted:PageSize, offered:(PageSize & {id:string})[]):string{
    return [...offered].sort((a, b) =>
        size_difference(wanted, a) - size_difference(wanted, b))[0]?.id ?? ''
}


// The binding for a design moving to a service: the one it has, else another of its kind (a
// spiral stays a spiral, a hardcover a hardcover). With neither, or coming from a mode that has no
// bindings to choose from, the first that suits the design at its length (if known)
function switched_binding(blueprint:Blueprint, service:ServicePublic, size_id:string,
        pages:number|null):string{
    const ids = (args:{pages?:number}) => service.get_binding_types(
        {size: size_id as SizeId, ...args}).map(binding => binding.id as BindingTypeId)
    const offered = ids({})
    if (known_service(blueprint.service_id)){
        const current = blueprint.binding_type as BindingTypeId
        const kind = BINDING_KINDS.find(item => item.ids.includes(current))?.ids ?? []
        const alike = [current, ...kind].find(id => offered.includes(id))
        if (alike){
            return alike
        }
    }
    const preferred = [...binding_preference(blueprint), ...offered]
    const fitting = pages === null ? offered : ids({pages})
    return preferred.find(id => fitting.includes(id))
        ?? preferred.find(id => offered.includes(id)) ?? ''
}


// The ink for a design moving to a service. Only a service whose covers depend on the ink asks
// the user for it, so anywhere else the design's isn't their choice: a book with pictures is in
// color whatever it says, and one without isn't, if color was all its last service had
function switched_ink(blueprint:Blueprint, service:ServicePublic, binding_type:string):string{
    const is_color = (id:string) => id.startsWith('color')
    const previous = known_service(blueprint.service_id)
    const color_only = !!previous && previous.get_ink_types().every(ink => is_color(ink.id))
    const color = previous?.cover_calc_requires_ink ? is_color(blueprint.ink_type)
        : content_images(blueprint).length > 0 || (is_color(blueprint.ink_type) && !color_only)
    const offered = service.get_ink_types({binding_type: binding_type as BindingTypeId})
        .map(ink => ink.id)
    const suitable = offered.filter(id => is_color(id) === color)
    return suitable.find(id => id === blueprint.ink_type) ?? suitable[0] ?? offered[0] ?? ''
}


// Papers that stand in for one another, as each service has its own few
const PAPER_KINDS:PaperTypeId[][] = [
    ['white', 'white_denser'],
    ['white_coated', 'white_coated_denser'],
]


// The paper for a design moving to a service: the one it has, else one like it, else plain white
function switched_paper(blueprint:Blueprint, service:ServicePublic, binding_type:string,
        ink_type:string):string{
    const current = blueprint.paper_type as PaperTypeId
    const offered = service.get_paper_types({
        binding_type: binding_type as BindingTypeId,
        ink_type: ink_type as InkTypeId,
    }).map(paper => paper.id as PaperTypeId)
    const alike = PAPER_KINDS.find(kind => kind.includes(current)) ?? []
    return [current, ...alike, 'white' as const].find(id => offered.includes(id))
        ?? offered[0] ?? ''
}


// The printing fields a design has once moved to another service, each as close to what it had as
// the service offers. Its length (`pages`, null if not known) only decides the binding, and only
// where there's none to carry over
export function service_switch(blueprint:Blueprint, service_id:string, pages:number|null)
        :Partial<Blueprint>{

    // Home printing: the paper people have, A4 unless it's already US Letter
    if (service_id === 'home'){
        return {service_id, size_id: blueprint.size_id === 'us_letter' ? 'us_letter' : 'a4'}
    }

    // Custom service: any common size (or the user's own) and a plain paperback binding. Booklet is
    // left as it is, since self-managed printing can still fold, so the size stays the sheet's
    const service = known_service(service_id)
    if (!service){
        return {
            service_id,
            size_id: blueprint.size_id && closest_size(resolve_trim(blueprint),
                get_common_sizes({numbers: 'number'})),
            binding_type: 'paperback',
        }
    }

    // A real service: each choice narrows what the next can be. The size is matched to the
    // finished book's, as a fold-at-home booklet's own is the sheet it's folded from
    const size_id = closest_size(resolve_reading_trim(blueprint),
        service.get_sizes({numbers: 'number'}))
    const binding_type = switched_binding(blueprint, service, size_id, pages)
    const ink_type = switched_ink(blueprint, service, binding_type)
    const paper_type = switched_paper(blueprint, service, binding_type, ink_type)
    return {service_id, booklet: false, size_id, binding_type, ink_type, paper_type}
}


// Move a design to another service (see service_switch), along with its cover's white margin,
// which only suits printing that can't reach the paper's edge
export function apply_service(blueprint:Blueprint, service_id:string, pages:number|null):void{
    if (service_id === blueprint.service_id){
        return
    }
    Object.assign(blueprint, service_switch(blueprint, service_id, pages))
    if (blueprint.cover && service_id !== 'home'){
        blueprint.cover.form['home_print_margin'] = !cover_prints_to_edge(service_id)
    }
}


// How far apart (in mm, across both dimensions) two services' versions of one size can be, each
// rounding to its own unit
const SAME_SIZE_MM = 1


// What to know before moving a design to a service: that its page size would change, or else that
// the service can't bind a book this long or short. Its length is only known for its current size
// (null while not known at all), so it isn't judged when that would change
export function service_note(blueprint:Blueprint, service_id:string, pages:number|null,
        t:Translate):string|null{
    const service = known_service(service_id)
    if (!service || service_id === blueprint.service_id){
        return null
    }
    const {size_id} = service_switch(blueprint, service_id, pages)
    const size = service.get_sizes({numbers: 'number'}).find(item => item.id === size_id)
    if (size && size_difference(size, resolve_reading_trim(blueprint)) > SAME_SIZE_MM){
        return t("options.paper.service_note_size", {size: size.name})
    }
    const {min, max} = page_range(service)
    if (pages !== null && pages > max){
        return t("options.paper.service_note_long", {pages})
    }
    if (pages !== null && pages < min){
        return t("options.paper.service_note_short", {pages})
    }
    return null
}
