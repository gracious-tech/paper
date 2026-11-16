
import {get_common_sizes, list_services} from 'printing-services'

import {NONE_KEY} from './aggregate.ts'
import type {Snapshot} from './types.ts'


// Human names for the ids a snapshot stores. English only (a developer tool), reusing the app's
// own English wording where it has some


// Design types, as the wizard's English labels name them (app/src/locales/en.json)
const TYPE_LABELS:Record<string, string> = {
    regular: 'Regular Bible',
    reading: 'Reading Bible',
    notes: 'Notetaking Bible',
    study: 'Study Bible',
    // No longer offered (two translations now adjust any type), but older drafts still name it
    bilingual: 'Bilingual Bible',
    picture_story: 'Illustrated Bible (picture per verse)',
    illustrated: 'Illustrated Bible (picture per section)',
    [NONE_KEY]: 'No wizard (blank or example)',
}

// Printing modes and services, by id
const SERVICE_LABELS:Record<string, string> = {
    home: 'Print at home',
    custom: 'Custom',
    [NONE_KEY]: 'Not set',
    ...Object.fromEntries(list_services().map(service => [service.id, service.name])),
}

// Book sizes, by id
const SIZE_LABELS:Record<string, string> = {
    [NONE_KEY]: 'Custom dimensions',
    ...Object.fromEntries(get_common_sizes().map(size => [size.id, size.name])),
}


export function prettify(id:string):string{
    // Fallback for an id with no known name: "us_letter" → "Us letter"
    const words = id.replace(/_/g, ' ')
    return words.charAt(0).toUpperCase() + words.slice(1)
}


export function type_label(id:string):string{
    // A design type's name
    return TYPE_LABELS[id] ?? prettify(id)
}


export function service_label(id:string):string{
    // A printing mode or service's name
    return SERVICE_LABELS[id] ?? prettify(id)
}


export function size_label(id:string):string{
    // A book size's name
    return SIZE_LABELS[id] ?? prettify(id)
}


export function language_label(snapshot:Snapshot, code:string):{label:string, sub:string}{
    // A language's English name, with its own name (when different) and code beside it
    const info = snapshot.languages[code]
    const local = info?.local && info.local !== info.english ? `${info.local} · ` : ''
    return {label: info?.english ?? code, sub: `${local}${code}`}
}


export function translation_label(snapshot:Snapshot, id:string):{label:string, sub:string}{
    // A translation's English name, with its abbreviation and id beside it
    const info = snapshot.translations[id]
    return {label: info?.name ?? id, sub: info?.abbrev ? `${info.abbrev} · ${id}` : id}
}


export function format_count(value:number):string{
    // A count, compacted past 10,000 (1,284 / 12.9K)
    return value >= 10_000
        ? new Intl.NumberFormat('en', {notation: 'compact', maximumFractionDigits: 1}).format(value)
        : value.toLocaleString('en')
}


export function format_percent(part:number, whole:number):string{
    // A share as a whole percent, or a dash when there's nothing to divide by. Never rounds to
    // 0% or 100% unless it is: 1,204 of 1,206 reads 99.8%, not a misleading 100%
    if (!whole){
        return '–'
    }
    const percent = part / whole * 100
    if (percent > 0 && percent < 1){
        return '<1%'
    }
    if (percent > 99 && percent < 100){
        return `${Math.min(99.9, Math.round(percent * 10) / 10)}%`
    }
    return `${Math.round(percent)}%`
}


export function format_seconds(ms:number|null):string{
    // A duration in seconds, one decimal under 10s
    if (ms === null){
        return '–'
    }
    const seconds = ms / 1000
    return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`
}


export function format_reason(reason:string):string{
    // A compile-mode switch reason ("out_of_memory" → "Out of memory")
    return reason === NONE_KEY ? 'Unknown' : prettify(reason)
}
