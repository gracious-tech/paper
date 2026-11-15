
import type {Snapshot} from './types.ts'


// Pure aggregation of a snapshot into what the dashboard shows, for one date range at a time
// (and the equal-length range before it, for deltas)


// The date-range presets the filter row offers
export type RangePreset = '7d'|'30d'|'90d'|'all'

// How a range's activity chart is bucketed
export type BucketUnit = 'day'|'week'

// A resolved date range: [start, end), plus the window just before it of the same length
export interface DateRange {
    start:number
    end:number
    prev:{start:number, end:number}|null  // null for "all time"
    unit:BucketUnit
}

// A category and how many rows fell in it
export interface Ranked {
    key:string
    count:number
}

// Timing and outcome of one compile engine
export interface EngineStats {
    count:number
    failed:number
    median_ms:number|null
    p90_ms:number|null
}

// Everything the dashboard shows for one range
export interface Summary {
    designs:number
    designers:number
    repeat_designers:number  // made 2+ designs in the range
    designs_built:number  // designs made in the range that have since been built
    shared_designs:number  // with a co-editor
    builds:number  // versions published (status available)
    builds_failed:number
    builds_pending:number
    builds_by_server:number
    copies:number  // versions made by "Keep own copy"
    pages_built:number
    bilingual:number
    booklets:number
    simple_mode:number
    languages:Ranked[]  // a bilingual design counts once for each language
    translations:Ranked[]
    types:Ranked[]
    services:Ranked[]
    sizes:Ranked[]
    page_bins:Ranked[]  // in PAGE_BINS order, not ranked
    browser:EngineStats
    server:EngineStats
    compiles_mobile:number
    compiles_with_device:number
    previews:number
    previews_failed:number
    mode_switches:Ranked[]
    mode_reverts:number
}

// Page-count bins for the built-PDF histogram, by upper bound (inclusive)
export const PAGE_BINS:{label:string, max:number}[] = [
    {label: '1–16', max: 16},
    {label: '17–32', max: 32},
    {label: '33–64', max: 64},
    {label: '65–128', max: 128},
    {label: '129–256', max: 256},
    {label: '257–512', max: 512},
    {label: '513+', max: Infinity},
]

// Key used for rows without a value
export const NONE_KEY = '(none)'

// Day length, for range arithmetic (calendar steps use Date so DST shifts are respected)
const DAY_MS = 24 * 60 * 60 * 1000


export function start_of_day(time:number):number{
    // Local midnight at or before a time
    const date = new Date(time)
    date.setHours(0, 0, 0, 0)
    return date.getTime()
}


function add_days(time:number, days:number):number{
    // Step a local-midnight time by whole calendar days
    const date = new Date(time)
    date.setDate(date.getDate() + days)
    return date.getTime()
}


function start_of_week(time:number):number{
    // Local midnight of the Monday at or before a time
    const day = start_of_day(time)
    return add_days(day, -((new Date(day).getDay() + 6) % 7))
}


export function make_range(preset:RangePreset, now:number, earliest:number):DateRange{
    // Resolve a preset into dates: the last N days including today, or everything since the
    // first row. Daily buckets up to ~6 weeks, weekly beyond
    const days = {'7d': 7, '30d': 30, '90d': 90}
    const start = preset === 'all'
        ? start_of_day(Math.min(earliest, now))
        : add_days(start_of_day(now), -(days[preset] - 1))
    const length = now - start
    return {
        start,
        end: now,
        prev: preset === 'all' ? null : {start: start - length, end: start},
        unit: length <= 45 * DAY_MS ? 'day' : 'week',
    }
}


export function bucket_starts(range:DateRange):number[]{
    // The start of every activity bucket overlapping the range
    const starts:number[] = []
    let time = range.unit === 'day' ? start_of_day(range.start) : start_of_week(range.start)
    while (time < range.end){
        starts.push(time)
        time = add_days(time, range.unit === 'day' ? 1 : 7)
    }
    return starts
}


export function count_by_bucket(times:number[], starts:number[], end:number):number[]{
    // How many times fall in each bucket (a bucket runs to the next one's start, the last to end)
    const counts = starts.map(() => 0)
    for (const time of times){
        if (time >= end){
            continue
        }
        // The last bucket starting at or before this time
        let index = -1
        for (let i = 0; i < starts.length && (starts[i] ?? Infinity) <= time; i++){
            index = i
        }
        if (index >= 0){
            counts[index] = (counts[index] ?? 0) + 1
        }
    }
    return counts
}


export function rank(keys:string[]):Ranked[]{
    // Count each key, most common first (ties alphabetical, so the order is stable)
    const counts = new Map<string, number>()
    for (const key of keys){
        counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts].map(([key, count]) => ({key, count}))
        .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
}


export function quantile(values:number[], q:number):number|null{
    // The q-quantile (0–1) by nearest rank, or null for no values
    if (!values.length){
        return null
    }
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]
        ?? null
}


function in_range<T extends {created:number}>(rows:T[], start:number, end:number):T[]{
    // Rows created within [start, end)
    return rows.filter(row => row.created >= start && row.created < end)
}


function engine_stats(rows:Snapshot['stats']):EngineStats{
    // Outcome and timing of one engine's compile rows (timings from successful ones only)
    const times = rows.flatMap(row => row.ok && row.ms !== null ? [row.ms] : [])
    return {
        count: rows.length,
        failed: rows.filter(row => row.ok === false).length,
        median_ms: quantile(times, 0.5),
        p90_ms: quantile(times, 0.9),
    }
}


export function summarise(snapshot:Snapshot, start:number, end:number):Summary{
    // Every figure the dashboard shows, for rows created in [start, end)
    const designs = in_range(snapshot.designs, start, end)
    const versions = in_range(snapshot.versions, start, end)
    const stats = in_range(snapshot.stats, start, end)
    const published = versions.filter(row => row.status === 'available')
    const compiles = stats.filter(row => row.kind === 'compile')
    const previews = stats.filter(row => row.kind === 'preview')

    // Designers, and how many came back for a second design
    const per_owner = rank(designs.map(row => row.owner))

    return {
        designs: designs.length,
        designers: per_owner.length,
        repeat_designers: per_owner.filter(item => item.count >= 2).length,
        designs_built: designs.filter(row => row.built).length,
        shared_designs: designs.filter(row => row.editors > 1).length,
        builds: published.length,
        builds_failed: versions.filter(row => row.status === 'failed').length,
        builds_pending: versions.filter(row => row.status === 'pending').length,
        builds_by_server: published.filter(row => row.server).length,
        copies: versions.filter(row => row.copied).length,
        pages_built: published.reduce((sum, row) => sum + (row.pages ?? 0), 0),
        bilingual: designs.filter(row => row.bibles.length > 1).length,
        booklets: designs.filter(row => row.booklet).length,
        simple_mode: designs.filter(row => row.simple).length,
        languages: rank(designs.flatMap(row => {
            return [...new Set(row.bibles.map(id => id.split('_')[0] ?? id))]
        })),
        translations: rank(designs.flatMap(row => [...new Set(row.bibles)])),
        types: rank(designs.map(row => row.type ?? NONE_KEY)),
        services: rank(designs.map(row => row.service ?? NONE_KEY)),
        sizes: rank(designs.map(row => row.size || NONE_KEY)),
        page_bins: PAGE_BINS.map((bin, i) => ({
            key: bin.label,
            count: published.filter(row => {
                const pages = row.pages ?? 0
                return pages > 0 && pages <= bin.max && pages > (PAGE_BINS[i - 1]?.max ?? 0)
            }).length,
        })),
        browser: engine_stats(compiles.filter(row => row.engine === 'browser')),
        server: engine_stats(compiles.filter(row => row.engine === 'server')),
        compiles_mobile: compiles.filter(row => row.mobile === true).length,
        compiles_with_device: compiles.filter(row => row.mobile !== null).length,
        previews: previews.length,
        previews_failed: previews.filter(row => row.ok === false).length,
        mode_switches: rank(stats.filter(row => row.kind === 'compile_mode')
            .map(row => row.reason ?? NONE_KEY)),
        mode_reverts: stats.filter(row => row.kind === 'compile_mode_reverted').length,
    }
}


export function activity(snapshot:Snapshot, range:DateRange)
        :{starts:number[], designs:number[], builds:number[]}{
    // Designs created and PDFs published per bucket, for the activity chart
    const starts = bucket_starts(range)
    const published = snapshot.versions.filter(row => row.status === 'available')
    return {
        starts,
        designs: count_by_bucket(in_range(snapshot.designs, range.start, range.end)
            .map(row => row.created), starts, range.end),
        builds: count_by_bucket(in_range(published, range.start, range.end)
            .map(row => row.created), starts, range.end),
    }
}
