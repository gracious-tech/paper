
import {BibleContent} from 'paper-bible-typst-node'

import {config} from './config.ts'
import {frame_image} from './frame.ts'


// One BibleContent for the whole instance, so the collection manifest and fetched books stay
// warm across compiles (Bible content is static, and usage is heavily skewed to a few popular
// translations — an LRU keeps those hot). Per-instance only: a fresh Lambda execution
// environment starts cold and relies on fetch.bible's CDN for its first fills — and unlike a
// Cloud-Run-style min-instances pool, concurrent Lambda invocations don't share this cache at
// all, so cold fills happen more often. Acceptable here since /api/compile is a low-traffic
// fallback, not the hot path (most compiles run client-side in the browser)
export const shared_content = new BibleContent({
    endpoint: config.endpoint,
    // The manifest (list of available translations) can gain new entries at any time, so
    // refresh it hourly
    manifest_ttl_ms: 60 * 60 * 1000,
    // Individual books/notes are effectively static once published — cache for a full day rather
    // than only bounding by LRU size, in case a book is ever corrected/removed upstream
    cache_ttl_ms: 24 * 60 * 60 * 1000,
    // Roughly a tenth of the compile service's 2GiB — plenty for the popular translations
    cache_max_bytes: Number(process.env['CONTENT_CACHE_MB'] ?? 256) * 1024 * 1024,
})

// Painted/torn images are framed as the server resolves them, for builds and previews alike (see
// frame.ts), so the browser hands them over as the user chose them
shared_content.frame_image = frame_image
