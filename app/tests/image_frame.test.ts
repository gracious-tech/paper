// The part of a photo a painted/torn image keeps before its edge is painted on (image_frame.ts):
// cut to exactly the space's shape, only shortened to it when taller, or kept whole

import {describe, it, expect, vi} from 'vitest'

vi.mock('@/services/typst', () => ({ASSETS_PREFIX: '/'}))

const {crop_region} = await import('@/services/image_frame')


describe('crop_region', () => {

    it('trims a wider photo at the sides to fill exactly', () => {
        expect(crop_region(2000, 1000, {ratio: 1.5, exact: true}))
            .toEqual({x: 250, y: 0, width: 1500, height: 1000})
    })

    it('trims a taller photo top and bottom to fill exactly', () => {
        expect(crop_region(1000, 1000, {ratio: 2, exact: true}))
            .toEqual({x: 0, y: 250, width: 1000, height: 500})
    })

    it('only shortens a photo taller than a capped space', () => {
        expect(crop_region(1000, 2000, {ratio: 1, exact: false}))
            .toEqual({x: 0, y: 500, width: 1000, height: 1000})
        expect(crop_region(2000, 1000, {ratio: 1, exact: false}))
            .toEqual({x: 0, y: 0, width: 2000, height: 1000})
    })

    it('keeps the whole photo without a crop', () => {
        expect(crop_region(640, 480, null)).toEqual({x: 0, y: 0, width: 640, height: 480})
    })
})
