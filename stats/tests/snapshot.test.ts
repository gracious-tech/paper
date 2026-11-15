
import {describe, expect, it} from 'vitest'

import {decode_fields} from '../backend/firestore.ts'
import {pick_names, to_design_row, to_stat_row, to_version_row} from '../backend/snapshot.ts'


describe('decode_fields', () => {

    it("turns Firestore REST values into plain JS", () => {
        expect(decode_fields({
            a: {stringValue: 'x'}, b: {integerValue: '42'}, c: {doubleValue: 1.5},
            d: {booleanValue: true}, e: {nullValue: null},
            f: {timestampValue: '2026-11-15T09:07:52.357Z'},
            g: {arrayValue: {values: [{stringValue: 'eng_bsb'}]}}, h: {arrayValue: {}},
            i: {mapValue: {fields: {status: {stringValue: 'available'}}}},
        })).toEqual({
            a: 'x', b: 42, c: 1.5, d: true, e: null, f: Date.parse('2026-11-15T09:07:52.357Z'),
            g: ['eng_bsb'], h: [], i: {status: 'available'},
        })
    })
})


describe('to_design_row', () => {

    it("reads the masked fields", () => {
        expect(to_design_row('d1', {
            created: 5, owner: 'u', editor_uids: ['u', 'v'],
            blueprint: {bibles: ['eng_bsb'], service_id: 'lulu', size_id: 'us_trade',
                booklet: false},
            wizard_draft: {type: 'study'}, simple_mode: true, latest_version: {status: 'failed'},
        })).toEqual({id: 'd1', created: 5, owner: 'u', editors: 2, bibles: ['eng_bsb'],
            service: 'lulu', size: 'us_trade', booklet: false, type: 'study', simple: true,
            built: true})
    })

    it("tolerates missing or malformed fields, and skips undated docs", () => {
        expect(to_design_row('d2', {created: 5, blueprint: 'junk', editor_uids: [1],
            latest_version: null})).toMatchObject({owner: '', editors: 1, bibles: [],
            service: null, type: null, built: false})
        expect(to_design_row('d3', {})).toBeNull()
    })
})


describe('to_version_row', () => {

    it("flags copies and server builds", () => {
        expect(to_version_row('v1', {created: 5, owner: 'u', design_id: 'd', status: 'available',
            pages: 12, copied_from: 'v0', server_started: 7})).toEqual({id: 'v1', created: 5,
            owner: 'u', design_id: 'd', status: 'available', pages: 12, copied: true,
            server: true})
        expect(to_version_row('v2', {created: 5, server_started: null}))
            .toMatchObject({status: 'pending', copied: false, server: false})
    })
})


describe('to_stat_row', () => {

    it("treats rows without a kind as interior compiles, guessing the device from the UA", () => {
        expect(to_stat_row({created: 5, engine: 'browser', ok: true, interior_ms: 900, pages: 3,
            user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'}))
            .toEqual({created: 5, kind: 'compile', engine: 'browser', ok: true, ms: 900,
                pages: 3, mobile: true, reason: null})
    })

    it("reads previews and mode switches, preferring an explicit mobile flag", () => {
        expect(to_stat_row({created: 5, kind: 'preview', engine: 'server', preview_ms: 400,
            ok: false, user_agent: null})).toMatchObject({kind: 'preview', ms: 400,
            mobile: null})
        expect(to_stat_row({created: 5, kind: 'compile_mode', reason: 'memory', mobile: false,
            user_agent: 'Android'})).toMatchObject({kind: 'compile_mode', reason: 'memory',
            mobile: false, engine: null})
    })
})


describe('pick_names', () => {

    it("names used translations and their languages, falling back to ids", () => {
        const manifest = {
            translations: {eng_bsb: {name: {english: 'Berean Standard Bible',
                english_abbrev: 'BSB', local: '', local_abbrev: ''}}},
            languages: {eng: {english: 'English', local: 'English', pop: 100}},
        }
        expect(pick_names(manifest, ['eng_bsb', 'xyz_abc'])).toEqual({
            translations: {
                eng_bsb: {name: 'Berean Standard Bible', abbrev: 'BSB'},
                xyz_abc: {name: 'xyz_abc', abbrev: ''},
            },
            languages: {
                eng: {english: 'English', local: 'English', pop: 100},
                xyz: {english: 'xyz', local: '', pop: null},
            },
        })
        expect(pick_names(null, ['eng_bsb']).languages['eng']?.english).toBe('eng')
    })
})
