
import {describe, expect, it} from 'vitest'

import {format_count, format_percent, format_seconds, prettify, service_label, size_label,
    type_label} from '../src/labels.ts'


describe('format_percent', () => {

    it("rounds to whole percents, but never to a false 0% or 100%", () => {
        expect(format_percent(1, 3)).toBe('33%')
        expect(format_percent(1, 0)).toBe('–')
        expect(format_percent(1, 1000)).toBe('<1%')
        expect(format_percent(0, 10)).toBe('0%')
        expect(format_percent(1204, 1206)).toBe('99.8%')
        expect(format_percent(99999, 100000)).toBe('99.9%')
        expect(format_percent(5, 5)).toBe('100%')
    })
})


describe('formatting', () => {

    it("compacts counts past 10,000 and shows seconds", () => {
        expect(format_count(1284)).toBe('1,284')
        expect(format_count(291_400)).toBe('291.4K')
        expect(format_seconds(1523)).toBe('1.5s')
        expect(format_seconds(31_400)).toBe('31s')
        expect(format_seconds(null)).toBe('–')
    })

    it("names known ids and prettifies unknown ones", () => {
        expect(type_label('picture_story')).toBe('Illustrated Bible (picture per verse)')
        expect(service_label('home')).toBe('Print at home')
        expect(service_label('lulu')).toBe('Lulu')
        expect(size_label('us_trade')).toBe('US Trade')
        expect(size_label('(none)')).toBe('Custom dimensions')
        expect(prettify('new_thing')).toBe('New thing')
    })
})
