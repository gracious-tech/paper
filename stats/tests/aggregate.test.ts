
import {describe, expect, it} from 'vitest'

import {activity, bucket_starts, count_by_bucket, make_range, quantile, rank, start_of_day,
    summarise} from '../src/aggregate.ts'
import {make_delta} from '../src/deltas.ts'
import type {DesignRow, Snapshot, StatRow, VersionRow} from '../src/types.ts'


// Local-time helpers, since ranges are bucketed by the viewer's own days
const at = (year:number, month:number, day:number, hour = 12) => {
    return new Date(year, month - 1, day, hour).getTime()
}

// A Saturday afternoon to measure ranges from
const NOW = at(2026, 11, 14, 15)


// Rows with defaults, overridden per test
function design(fields:Partial<DesignRow>):DesignRow{
    return {id: 'd', created: NOW - 1000, owner: 'u1', editors: 1, bibles: ['eng_bsb'],
        service: 'home', size: 'a4', booklet: false, type: 'regular', simple: false,
        built: false, ...fields}
}
function version(fields:Partial<VersionRow>):VersionRow{
    return {id: 'v', created: NOW - 1000, owner: 'u1', design_id: 'd', status: 'available',
        pages: 10, copied: false, server: false, ...fields}
}
function stat(fields:Partial<StatRow>):StatRow{
    return {created: NOW - 1000, kind: 'compile', engine: 'browser', ok: true, ms: 1000,
        pages: 10, mobile: false, reason: null, ...fields}
}
function snapshot(fields:Partial<Snapshot>):Snapshot{
    return {fetched: NOW, project: 'test', designs: [], versions: [], stats: [], languages: {},
        translations: {}, ...fields}
}


describe('make_range', () => {

    it("covers the last N days including today, with an equal-length window before it", () => {
        const range = make_range('7d', NOW, 0)
        expect(range.start).toBe(at(2026, 11, 8, 0))
        expect(range.end).toBe(NOW)
        expect(range.prev).toEqual({start: range.start - (NOW - range.start), end: range.start})
        expect(range.unit).toBe('day')
    })

    it("buckets long ranges by week", () => {
        expect(make_range('90d', NOW, 0).unit).toBe('week')
        expect(make_range('30d', NOW, 0).unit).toBe('day')
    })

    it("starts all time at the first row's day, with nothing to compare against", () => {
        const range = make_range('all', NOW, at(2026, 9, 22, 5))
        expect(range.start).toBe(at(2026, 9, 22, 0))
        expect(range.prev).toBeNull()
    })
})


describe('bucket_starts / count_by_bucket', () => {

    it("gives one bucket per day", () => {
        const starts = bucket_starts(make_range('7d', NOW, 0))
        expect(starts).toHaveLength(7)
        expect(starts[0]).toBe(at(2026, 11, 8, 0))
        expect(starts[6]).toBe(at(2026, 11, 14, 0))
    })

    it("starts weekly buckets on Mondays", () => {
        const starts = bucket_starts(make_range('90d', NOW, 0))
        expect(starts.every(start => new Date(start).getDay() === 1)).toBe(true)
        expect(starts.at(-1)).toBe(at(2026, 11, 9, 0))
    })

    it("counts each time into the bucket it falls in, ignoring anything outside", () => {
        const starts = [at(2026, 11, 12, 0), at(2026, 11, 13, 0), at(2026, 11, 14, 0)]
        const times = [at(2026, 11, 11), at(2026, 11, 12), at(2026, 11, 13, 1),
            at(2026, 11, 13, 23), at(2026, 11, 14, 14), NOW + 1]
        expect(count_by_bucket(times, starts, NOW)).toEqual([1, 2, 1])
    })
})


describe('rank / quantile', () => {

    it("ranks by count, ties alphabetically", () => {
        expect(rank(['b', 'a', 'c', 'a', 'b', 'a'])).toEqual([
            {key: 'a', count: 3}, {key: 'b', count: 2}, {key: 'c', count: 1}])
        expect(rank(['z', 'y'])).toEqual([{key: 'y', count: 1}, {key: 'z', count: 1}])
    })

    it("takes nearest-rank quantiles", () => {
        expect(quantile([], 0.5)).toBeNull()
        expect(quantile([5], 0.9)).toBe(5)
        expect(quantile([4, 1, 3, 2], 0.5)).toBe(2)
        expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9)
    })
})


describe('summarise', () => {

    it("only counts rows inside the range", () => {
        const data = snapshot({
            designs: [design({}), design({created: NOW - 100 * 86_400_000})],
            versions: [version({}), version({created: NOW + 1})],
        })
        const figures = summarise(data, start_of_day(NOW), NOW)
        expect(figures.designs).toBe(1)
        expect(figures.builds).toBe(1)
    })

    it("counts designers, repeat designers and engagement", () => {
        const figures = summarise(snapshot({designs: [
            design({owner: 'a', built: true}), design({owner: 'a', editors: 2}),
            design({owner: 'b', simple: true, booklet: true}),
        ]}), 0, NOW)
        expect(figures.designers).toBe(2)
        expect(figures.repeat_designers).toBe(1)
        expect(figures.designs_built).toBe(1)
        expect(figures.shared_designs).toBe(1)
        expect(figures.simple_mode).toBe(1)
        expect(figures.booklets).toBe(1)
    })

    it("counts a bilingual design once for each language, and once per language", () => {
        const figures = summarise(snapshot({designs: [
            design({bibles: ['eng_bsb', 'spa_bes']}),
            design({bibles: ['eng_bsb', 'eng_web']}),
        ]}), 0, NOW)
        expect(figures.bilingual).toBe(2)
        expect(figures.languages).toEqual([{key: 'eng', count: 2}, {key: 'spa', count: 1}])
        expect(figures.translations[0]).toEqual({key: 'eng_bsb', count: 2})
    })

    it("files missing types, services and sizes under (none)", () => {
        const figures = summarise(snapshot({designs: [
            design({type: null, service: null, size: ''}),
        ]}), 0, NOW)
        expect(figures.types).toEqual([{key: '(none)', count: 1}])
        expect(figures.services).toEqual([{key: '(none)', count: 1}])
        expect(figures.sizes).toEqual([{key: '(none)', count: 1}])
    })

    it("splits builds by outcome and bins published page counts", () => {
        const figures = summarise(snapshot({versions: [
            version({pages: 16}), version({pages: 17, server: true}), version({pages: 600}),
            version({status: 'failed', pages: null}), version({status: 'pending'}),
            version({copied: true, status: 'pending'}),
        ]}), 0, NOW)
        expect(figures.builds).toBe(3)
        expect(figures.builds_failed).toBe(1)
        expect(figures.builds_pending).toBe(2)
        expect(figures.builds_by_server).toBe(1)
        expect(figures.copies).toBe(1)
        expect(figures.pages_built).toBe(633)
        expect(figures.page_bins.map(bin => bin.count)).toEqual([1, 1, 0, 0, 0, 0, 1])
    })

    it("times each engine from its successful compiles only", () => {
        const figures = summarise(snapshot({stats: [
            stat({ms: 1000}), stat({ms: 3000}), stat({ok: false, ms: 90_000}),
            stat({engine: 'server', ms: 5000, mobile: true}),
            stat({kind: 'preview', engine: 'server', ok: false}),
            stat({kind: 'compile_mode', reason: 'memory', mobile: true}),
            stat({kind: 'compile_mode_reverted'}),
        ]}), 0, NOW)
        expect(figures.browser).toEqual({count: 3, failed: 1, median_ms: 1000, p90_ms: 3000})
        expect(figures.server.count).toBe(1)
        expect(figures.compiles_mobile).toBe(1)
        expect(figures.compiles_with_device).toBe(4)
        expect(figures.previews).toBe(1)
        expect(figures.previews_failed).toBe(1)
        expect(figures.mode_switches).toEqual([{key: 'memory', count: 1}])
        expect(figures.mode_reverts).toBe(1)
    })
})


describe('activity', () => {

    it("counts designs and published builds per bucket", () => {
        const data = snapshot({
            designs: [design({created: at(2026, 11, 8)}), design({created: at(2026, 11, 14)})],
            versions: [version({created: at(2026, 11, 14)}),
                version({created: at(2026, 11, 14), status: 'failed'})],
        })
        const result = activity(data, make_range('7d', NOW, 0))
        expect(result.designs).toEqual([1, 0, 0, 0, 0, 0, 1])
        expect(result.builds).toEqual([0, 0, 0, 0, 0, 0, 1])
    })
})


describe('make_delta', () => {

    it("signs the change and tones it by whether up is good", () => {
        expect(make_delta(15, 10, 'prior 7 days'))
            .toEqual({text: '+50% vs prior 7 days', direction: 'up', tone: 'good'})
        expect(make_delta(5, 10, 'p', false)).toEqual({text: '−50% vs p', direction: 'down',
            tone: 'good'})
        expect(make_delta(3, 0, 'p')?.text).toBe('+3 vs p')
        expect(make_delta(4, 4, 'p')?.tone).toBe('flat')
        expect(make_delta(4, null, 'p')).toBeNull()
    })
})
