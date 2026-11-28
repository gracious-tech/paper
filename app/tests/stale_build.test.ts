
// Recovering a tab left running a build a deploy replaced (stale_build.ts): a chunk failing to
// load reloads the page onto the new build, but not over and over, nor while offline

import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest'

import {listen_for_stale_build} from '@/services/stale_build'


beforeEach(() => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
        getItem: (key:string) => storage.get(key) ?? null,
        setItem: (key:string, value:string) => storage.set(key, value),
        removeItem: (key:string) => storage.delete(key),
    })
    vi.stubGlobal('navigator', {onLine: true})
})

afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
})


// Vite's event for a chunk that failed to load
function chunk_failed(target:EventTarget):void{
    target.dispatchEvent(new Event('vite:preloadError', {cancelable: true}))
}


describe('stale build recovery', () => {

    it('reloads when a chunk fails to load', () => {
        const target = new EventTarget()
        const reload = vi.fn()
        listen_for_stale_build(target, reload)
        chunk_failed(target)
        expect(reload).toHaveBeenCalledTimes(1)
    })

    it('leaves the failure alone when the event is unrelated', () => {
        const target = new EventTarget()
        const reload = vi.fn()
        listen_for_stale_build(target, reload)
        target.dispatchEvent(new Event('error'))
        expect(reload).not.toHaveBeenCalled()
    })

    it("doesn't reload again straight after reloading, but does much later", () => {
        vi.useFakeTimers()
        const reload = vi.fn()
        const before = new EventTarget()
        listen_for_stale_build(before, reload)
        chunk_failed(before)
        expect(reload).toHaveBeenCalledTimes(1)

        // The reloaded page still can't load it, so it's not a stale build
        const after = new EventTarget()
        listen_for_stale_build(after, reload)
        chunk_failed(after)
        expect(reload).toHaveBeenCalledTimes(1)

        // Another deploy, much later
        vi.advanceTimersByTime(10 * 60 * 1000)
        chunk_failed(after)
        expect(reload).toHaveBeenCalledTimes(2)
    })

    it("doesn't reload while offline", () => {
        vi.stubGlobal('navigator', {onLine: false})
        const target = new EventTarget()
        const reload = vi.fn()
        listen_for_stale_build(target, reload)
        chunk_failed(target)
        expect(reload).not.toHaveBeenCalled()
    })

})
