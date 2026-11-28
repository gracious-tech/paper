
// A tab left open across a deploy keeps running the old build, whose lazily loaded chunks (a
// cover background, the rich-text editor...) the deploy replaced, so the next one it needs fails
// to load ("Failed to fetch dynamically imported module"). Only loading the new build recovers,
// so the page reloads itself when Vite reports a chunk failing to load. Just once in a while: a
// chunk that still can't load straight after a reload isn't a stale build, so that failure is
// left to reach the user and be reported as usual

import {read_stored, write_stored} from '@/services/stored'


// localStorage key holding when the page last reloaded for a chunk that failed to load
const RELOADED_KEY = 'stale_build_reloaded'

// How long after such a reload another failure is taken as real rather than a stale build
const RELOAD_GUARD_MS = 60 * 1000


// Whether a chunk failing to load now should reload the page: the browser believes it's online
// (offline, the reload would only swap the app for the browser's error page) and the page hasn't
// just reloaded for the same reason
export function should_reload(now:number):boolean{
    if (typeof navigator !== 'undefined' && navigator.onLine === false){
        return false
    }
    const last = Number(read_stored(RELOADED_KEY))
    return !(last && now - last >= 0 && now - last < RELOAD_GUARD_MS)
}


// Listen for Vite's report of a chunk failing to load (window in the app; any target in tests),
// reloading via `reload`, which is expected to save the user's pending edits first. The failure
// itself is left to propagate (no preventDefault), since whatever imported the chunk can't go on
// without it and the reload replaces the page anyway
export function listen_for_stale_build(target:EventTarget, reload:() => void):void{
    target.addEventListener('vite:preloadError', () => {
        const now = Date.now()
        if (should_reload(now)){
            write_stored(RELOADED_KEY, String(now))
            reload()
        }
    })
}
