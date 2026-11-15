
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'


// Minimal read-only Firestore REST client on the developer's gcloud credentials, so the stats
// tool needs no service-account key or firebase-admin dependency (as errors/bucket.ts does for
// Storage). Only reads, and only the fields asked for, which keeps a full refresh cheap


// A Firestore REST value (one of these keys is set)
export interface FirestoreValue {
    nullValue?:null
    booleanValue?:boolean
    integerValue?:string
    doubleValue?:number
    timestampValue?:string
    stringValue?:string
    referenceValue?:string
    arrayValue?:{values?:FirestoreValue[]}
    mapValue?:{fields?:Record<string, FirestoreValue>}
}


// A document as runQuery returns it
interface FirestoreDocument {
    name:string
    fields?:Record<string, FirestoreValue>
}


// A decoded document: its id plus plain JS fields
export interface PlainDoc {
    id:string
    data:Record<string, unknown>
}


// Documents fetched per request (runQuery's own cap is higher, but pages keep responses small)
const PAGE_SIZE = 1000


export function decode_value(value:FirestoreValue):unknown{
    // Turn a Firestore REST value into plain JS (timestamps become ms since epoch)
    if (value.booleanValue !== undefined){
        return value.booleanValue
    }
    if (value.integerValue !== undefined){
        return Number(value.integerValue)
    }
    if (value.doubleValue !== undefined){
        return value.doubleValue
    }
    if (value.timestampValue !== undefined){
        return Date.parse(value.timestampValue)
    }
    if (value.stringValue !== undefined){
        return value.stringValue
    }
    if (value.referenceValue !== undefined){
        return value.referenceValue
    }
    if (value.arrayValue !== undefined){
        return (value.arrayValue.values ?? []).map(decode_value)
    }
    if (value.mapValue !== undefined){
        return decode_fields(value.mapValue.fields ?? {})
    }
    return null
}


export function decode_fields(fields:Record<string, FirestoreValue>):Record<string, unknown>{
    // Decode every field of a document or map
    return Object.fromEntries(Object.entries(fields).map(([key, value]) => {
        return [key, decode_value(value)]
    }))
}


export async function get_access_token():Promise<string>{
    // A fresh bearer token from the gcloud CLI (they last an hour, so one per refresh)
    try {
        const {stdout} = await promisify(execFile)('gcloud', ['auth', 'print-access-token'])
        return stdout.trim()
    } catch {
        throw new Error("Couldn't get gcloud credentials. Run `gcloud auth login`, then refresh.")
    }
}


export async function query_all(project:string, collection:string, fields:string[],
        token:string):Promise<PlainDoc[]>{
    // Fetch every document of a collection, projected to the given field paths, paging by
    // document name so no index is needed
    const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)`
        + '/documents:runQuery'
    const docs:PlainDoc[] = []
    let after:string|null = null
    while (true){

        // One page, ordered by name and starting just after the previous page's last document
        const query:Record<string, unknown> = {
            from: [{collectionId: collection}],
            select: {fields: fields.map(field_path => ({fieldPath: field_path}))},
            orderBy: [{field: {fieldPath: '__name__'}}],
            limit: PAGE_SIZE,
        }
        if (after){
            query['startAt'] = {values: [{referenceValue: after}], before: false}
        }
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'x-goog-user-project': project,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({structuredQuery: query}),
        })
        if (!response.ok){
            throw new Error(`Firestore query on ${collection} failed (${response.status}): `
                + (await response.text()).slice(0, 300))
        }

        // runQuery answers with one entry per document (plus a bare readTime when empty)
        const page = (await response.json() as {document?:FirestoreDocument}[])
            .flatMap(entry => entry.document ? [entry.document] : [])
        for (const doc of page){
            docs.push({id: doc.name.split('/').at(-1) ?? doc.name,
                data: decode_fields(doc.fields ?? {})})
        }
        if (page.length < PAGE_SIZE){
            return docs
        }
        after = page.at(-1)?.name ?? null
    }
}
