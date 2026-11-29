
import {describe, it, expect, afterEach, vi} from 'vitest'

import {take_hide_god_link, settle_hide_god_link, hide_god_images, hidden_image_tags,
    set_hide_god_images} from '@/services/images_of_god'


afterEach(() => {
    settle_hide_god_link(false)
    set_hide_god_images(false)
})


describe('take_hide_god_link', () => {

    it('drops the shared link\'s hash and turns hiding on for a new visitor', () => {
        const replace = vi.fn()
        take_hide_god_link({hash: '#2c', pathname: '/', search: '?a=1'}, replace)
        expect(replace).toHaveBeenCalledWith('/?a=1')
        expect(hide_god_images.value).toBe(false)
        settle_hide_god_link(true)
        expect(hide_god_images.value).toBe(true)
        expect(hidden_image_tags()).toEqual(['god'])
    })

    it('leaves a returning visitor\'s choice alone', () => {
        take_hide_god_link({hash: '#2c', pathname: '/', search: ''}, vi.fn())
        settle_hide_god_link(false)
        expect(hide_god_images.value).toBe(false)
    })

    it('is used up once settled', () => {
        take_hide_god_link({hash: '#2c', pathname: '/', search: ''}, vi.fn())
        settle_hide_god_link(false)
        settle_hide_god_link(true)
        expect(hide_god_images.value).toBe(false)
    })

    it('leaves everything alone for any other address', () => {
        const replace = vi.fn()
        take_hide_god_link({hash: '#2', pathname: '/designs', search: ''}, replace)
        take_hide_god_link({hash: '', pathname: '/designs', search: ''}, replace)
        settle_hide_god_link(true)
        expect(hide_god_images.value).toBe(false)
        expect(hidden_image_tags()).toEqual([])
        expect(replace).not.toHaveBeenCalled()
    })

})
