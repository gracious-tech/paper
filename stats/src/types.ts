
// The snapshot the stats server hands the page: every row reduced to the few fields the
// dashboard aggregates, so the page can filter by date in the browser without refetching


// One design (Firestore `designs/{id}`)
export interface DesignRow {
    id:string
    created:number  // ms since epoch
    owner:string
    editors:number  // editor_uids count, owner included (>1 = shared with a co-editor)
    bibles:string[]  // fetch.bible translation ids, e.g. eng_bsb
    service:string|null  // blueprint.service_id: 'home', 'custom' or a printing-services id
    size:string|null  // blueprint.size_id ('' = custom dimensions)
    booklet:boolean
    type:string|null  // the new-design wizard's type, null when no wizard made it
    simple:boolean  // edited in the simplified (wizard-answers) editor
    built:boolean  // has at least one version (latest_version set)
}


// One version, i.e. one press of "Build it" (Firestore `versions/{id}`)
export interface VersionRow {
    id:string
    created:number
    owner:string
    design_id:string
    status:string  // pending | available | failed
    pages:number|null
    copied:boolean  // made by "Keep own copy" of someone else's version
    server:boolean  // the server compiled it (fallback), not the browser
}


// What a compile_stats row records
export type StatKind = 'compile'|'preview'|'compile_mode'|'compile_mode_reverted'


// One compile_stats telemetry row
export interface StatRow {
    created:number
    kind:StatKind
    engine:'browser'|'server'|null
    ok:boolean|null
    ms:number|null  // interior_ms for compiles, preview_ms for previews
    pages:number|null
    mobile:boolean|null  // from the row's own flag, else guessed from its user agent
    reason:string|null  // why a device switched compile mode (compile_mode rows only)
}


// Display names for a language, from fetch.bible's manifest
export interface LanguageInfo {
    english:string
    local:string
    pop:number|null  // speakers
}


// Display names for a translation, from fetch.bible's manifest
export interface TranslationInfo {
    name:string
    abbrev:string
}


// Everything the page needs, as cached by the server in cache/snapshot.json
export interface Snapshot {
    fetched:number
    project:string
    designs:DesignRow[]
    versions:VersionRow[]
    stats:StatRow[]
    languages:Record<string, LanguageInfo>
    translations:Record<string, TranslationInfo>
}
