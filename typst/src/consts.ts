
// Constants shared between the app and the server (single source so they can never drift)

import type {Blueprint} from './types.js'


// Version marker written onto designs/versions docs at create time, so future format changes
// can branch on it when reading old docs (docs without the field are implicitly schema 1)
export const SCHEMA_VERSION = 2


// How long generated PDFs are kept in Storage before the bucket's lifecycle rule deletes them
// WARN Must match the age of the `.pdf` rule in firebase_storage_lifecycle.json. Only the PDFs
//      expire — a version's snapshotted fonts/cover/images are deliberately kept, since they're
//      the inputs regeneration needs and the version's metadata never expires
export const PDF_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000


// A server-built interior PDF at least this big is kept only LARGE_PDF_LIFETIME_MS (with its
// cover), since a book of many pictures can run to hundreds of MB and is rebuilt on request once
// it's gone. Only the server can apply it: the deletion keys off the objects' customTime, which
// the client Storage SDK can't set (see pdf_retention in the server)
// WARN LARGE_PDF_LIFETIME_MS must match the daysSinceCustomTime `.pdf` rule in
//      firebase_storage_lifecycle.json
export const LARGE_PDF_BYTES = 100 * 1024 * 1024
export const LARGE_PDF_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000


// How long a compile_stats telemetry row is kept before Firestore's TTL policy deletes it —
// written onto each row as `expires` (see record_compile_stat in the app and server)
// WARN The TTL policy on the `expires` field is created by .bin/deploy_firebase_initial
export const COMPILE_STATS_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000


// How long a quota row outlives the day it counts (shared by every per-uid daily cap — see
// server/src/quota.ts). A row is dead the moment its day rolls over, but the margin keeps an
// in-progress window safe from clock/timezone skew
// WARN Every quota collection needs its own TTL policy on `expires` (see
// .bin/deploy_firebase_initial)
export const QUOTA_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000


// What each Blueprint.spacing choice scales the layout's vertical gaps by (see
// TypographyConfig.spacing). Spaced so a chapter divider's margins, rounded to half leadings, step
// up by half a leading each choice (see gen_ch_divider in preamble.ts)
export const SPACING_SCALE:Record<Blueprint['spacing'], number> = {
    compact: 0.75,
    normal: 1,
    relaxed: 1.35,
    spacious: 1.7,
}
