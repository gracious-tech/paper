
import {describe, it, expect, afterEach, vi} from 'vitest'

import {apply_hide_god_link, hide_god_images, hidden_image_tags, set_hide_god_images}
    from '@/services/images_of_god'


afterEach(() => {
    set_hide_god_images(false)
})


describe('apply_hide_god_link', () => {

    it('turns hiding on from the shared link and drops its hash', () => {
        const replace = vi.fn()
        apply_hide_god_link({hash: '#2c', pathname: '/', search: '?a=1'}, replace)
        expect(hide_god_images.value).toBe(true)
        expect(hidden_image_tags()).toEqual(['god'])
        expect(replace).toHaveBeenCalledWith('/?a=1')
    })

    it('leaves everything alone for any other address', () => {
        const replace = vi.fn()
        apply_hide_god_link({hash: '#2', pathname: '/designs', search: ''}, replace)
        apply_hide_god_link({hash: '', pathname: '/designs', search: ''}, replace)
        expect(hide_god_images.value).toBe(false)
        expect(hidden_image_tags()).toEqual([])
        expect(replace).not.toHaveBeenCalled()
    })

})
