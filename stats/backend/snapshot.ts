
import path from 'node:path'
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises'

import {get_access_token, query_all} from './firestore.ts'
import type {DesignRow, LanguageInfo, Snapshot, StatKind, StatRow, TranslationInfo, VersionRow}
    from '../src/types.ts'


// Builds the dashboard's snapshot from production Firestore plus fetch.bible's manifest, and
// caches it in the gitignored cache/ dir so opening the page costs nothing until a refresh


// Where the last snapshot is kept
const CACHE_FILE = path.join(import.meta.dirname, '..', 'cache', 'snapshot.json')

// fetch.bible's manifest, for language and translation names
const MANIFEST_URL = 'https://v1.fetch.bible/bibles/manifest.json'

// The only fields each collection is read for (a field mask, so blueprints aren't downloaded)
const DESIGN_FIELDS = ['created', 'owner', 'editor_uids', 'blueprint.bibles',
    'blueprint.service_id', 'blueprint.size_id', 'blueprint.booklet', 'wizard_draft.type',
    'simple_mode', 'latest_version.status']
const VERSION_FIELDS = ['created', 'owner', 'design_id', 'status', 'pages', 'copied_from',
    'server_started']
const STAT_FIELDS = ['created', 'kind', 'engine', 'ok', 'interior_ms', 'preview_ms', 'pages',
    'mobile', 'user_agent', 'reason']

// User agents of phones and tablets, for compile rows that don't carry a `mobile` flag
const MOBILE_UA = /Mobi|Android|iPhone|iPad|iPod/i

// The refresh in flight, so overlapping requests share one fetch
let pending:Promise<Snapshot>|null = null


// Typed readers for decoded Firestore fields, which are only as trustworthy as their writers
function str(value:unknown):string|null{
    return typeof value === 'string' ? value : null
}
function num(value:unknown):number|null{
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}
function bool(value:unknown):boolean{
    return value === true
}
function obj(value:unknown):Record<string, unknown>{
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown> : {}
}
function str_list(value:unknown):string[]{
    return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
}


export function to_design_row(id:string, data:Record<string, unknown>):DesignRow|null{
    // Reduce a design doc to a row (null if it lacks a creation time, so can't be dated)
    const created = num(data['created'])
    if (created === null){
        return null
    }
    const blueprint = obj(data['blueprint'])
    return {
        id,
        created,
        owner: str(data['owner']) ?? '',
        editors: Math.max(1, str_list(data['editor_uids']).length),
        bibles: str_list(blueprint['bibles']),
        service: str(blueprint['service_id']),
        size: str(blueprint['size_id']),
        booklet: bool(blueprint['booklet']),
        type: str(obj(data['wizard_draft'])['type']),
        simple: bool(data['simple_mode']),
        built: data['latest_version'] !== null && data['latest_version'] !== undefined,
    }
}


export function to_version_row(id:string, data:Record<string, unknown>):VersionRow|null{
    // Reduce a version doc to a row (null if undated)
    const created = num(data['created'])
    if (created === null){
        return null
    }
    return {
        id,
        created,
        owner: str(data['owner']) ?? '',
        design_id: str(data['design_id']) ?? '',
        status: str(data['status']) ?? 'pending',
        pages: num(data['pages']),
        copied: str(data['copied_from']) !== null,
        server: num(data['server_started']) !== null,
    }
}


export function to_stat_row(data:Record<string, unknown>):StatRow|null{
    // Reduce a compile_stats row (interior compiles carry no `kind`; previews and mode switches do)
    const created = num(data['created'])
    if (created === null){
        return null
    }
    const kind_field = str(data['kind'])
    const kinds:StatKind[] = ['preview', 'compile_mode', 'compile_mode_reverted']
    const kind = kinds.find(known => known === kind_field) ?? 'compile'
    const engine = str(data['engine'])
    const user_agent = str(data['user_agent'])
    const mobile = typeof data['mobile'] === 'boolean' ? data['mobile']
        : user_agent === null ? null : MOBILE_UA.test(user_agent)
    return {
        created,
        kind,
        engine: engine === 'browser' || engine === 'server' ? engine : null,
        ok: typeof data['ok'] === 'boolean' ? data['ok'] : null,
        ms: num(data['interior_ms']) ?? num(data['preview_ms']),
        pages: num(data['pages']),
        mobile,
        reason: str(data['reason']),
    }
}


export function pick_names(manifest:unknown, bible_ids:Iterable<string>)
        :{languages:Record<string, LanguageInfo>, translations:Record<string, TranslationInfo>}{
    // Display names for just the translations (and their languages) the designs use
    const root = obj(manifest)
    const all_languages = obj(root['languages'])
    const all_translations = obj(root['translations'])
    const languages:Record<string, LanguageInfo> = {}
    const translations:Record<string, TranslationInfo> = {}
    for (const id of bible_ids){

        // The translation's own names
        const name = obj(obj(all_translations[id])['name'])
        translations[id] = {
            name: str(name['english']) || str(name['local']) || id,
            abbrev: str(name['english_abbrev']) || str(name['local_abbrev']) || '',
        }

        // Its language, the part of the id before the underscore (ISO 639-3)
        const code = id.split('_')[0] ?? id
        const language = obj(all_languages[code])
        languages[code] = {
            english: str(language['english']) || code,
            local: str(language['local']) ?? '',
            pop: num(language['pop']),
        }
    }
    return {languages, translations}
}


async function fetch_manifest():Promise<unknown>{
    // fetch.bible's manifest, or null when unreachable (names then fall back to ids)
    try {
        const response = await fetch(MANIFEST_URL)
        return response.ok ? await response.json() : null
    } catch {
        return null
    }
}


async function read_project():Promise<string>{
    // The Firebase project to read, from STATS_PROJECT or .firebaserc's default alias
    if (process.env['STATS_PROJECT']){
        return process.env['STATS_PROJECT']
    }
    const rc = JSON.parse(await readFile(path.join(import.meta.dirname, '..', '..', '.firebaserc'),
        'utf8')) as {projects:{default:string}}
    return rc.projects.default
}


async function build_snapshot():Promise<Snapshot>{
    // Fetch everything afresh and cache it
    const project = await read_project()
    const token = await get_access_token()
    const [designs, versions, stats, manifest] = await Promise.all([
        query_all(project, 'designs', DESIGN_FIELDS, token),
        query_all(project, 'versions', VERSION_FIELDS, token),
        query_all(project, 'compile_stats', STAT_FIELDS, token),
        fetch_manifest(),
    ])
    const design_rows = designs.flatMap(doc => to_design_row(doc.id, doc.data) ?? [])
    const snapshot:Snapshot = {
        fetched: Date.now(),
        project,
        designs: design_rows,
        versions: versions.flatMap(doc => to_version_row(doc.id, doc.data) ?? []),
        stats: stats.flatMap(doc => to_stat_row(doc.data) ?? []),
        ...pick_names(manifest, new Set(design_rows.flatMap(row => row.bibles))),
    }

    // Write via a temp file so a crash mid-write never leaves a half snapshot
    await mkdir(path.dirname(CACHE_FILE), {recursive: true})
    await writeFile(`${CACHE_FILE}.tmp`, JSON.stringify(snapshot))
    await rename(`${CACHE_FILE}.tmp`, CACHE_FILE)
    return snapshot
}


export async function get_snapshot(refresh:boolean):Promise<Snapshot>{
    // The cached snapshot, or a fresh one when asked for or when there's no cache yet
    if (!refresh){
        try {
            return JSON.parse(await readFile(CACHE_FILE, 'utf8')) as Snapshot
        } catch {
            // No cache yet, so fall through to a fetch
        }
    }
    pending ??= build_snapshot().finally(() => {
        pending = null
    })
    return await pending
}
