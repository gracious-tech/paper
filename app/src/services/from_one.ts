// Turning a sheet from paper.bible/one into a design. That app fits passages and questions onto a
// single sheet, and offers a booklet here when they're too long for it. It sends the sheet in the
// address's hash as base64url JSON (its src/services/handoff.ts), so this is a contract with a
// separately deployed app: accept what it has ever sent

import {z} from 'zod'
import {PassageReference} from '@gracious.tech/fetch-client'

import {content, ensure_bible_books_loaded} from '@/services/content'
import {create_design} from '@/services/designs'
import {build_new_blueprint, get_default_draft} from '@/services/new_design'
import {default_bible} from '@/services/blueprints'
import {generate_token, url64_to_buffer} from '@/services/utils'

import type {ContentCustom, ContentItem} from '@/services/types'
import type {NewDesignDraft} from '@/services/new_design'


// Anyone can make a link, so it's validated and bounded like any other untrusted input
const place = z.number().int().positive().nullable()
const block_schema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('passage'),
        book: z.string().regex(/^[a-z0-9]{3}$/),
        start_chapter: place,
        start_verse: place,
        end_chapter: place,
        end_verse: place,
    }),
    z.object({
        type: z.literal('text'),
        title: z.string().max(200),
        text: z.string().max(20_000),
        questions: z.boolean().catch(false),
    }),
])
const sheet_schema = z.object({
    title: z.string().max(200).catch(''),
    bible: z.string().max(40),
    paper: z.enum(['a4', 'letter']).catch('a4'),
    verse_nums: z.boolean().catch(true),
    headings: z.boolean().catch(true),
    blocks: z.array(block_schema).min(1).max(60),
})
export type OneSheet = z.output<typeof sheet_schema>
type TextBlock = Extract<OneSheet['blocks'][number], {type:'text'}>


// The sheet in an address's hash, or null if there isn't a valid one
export function read_one_sheet(hash:string):OneSheet|null{
    try {
        const json = new TextDecoder().decode(url64_to_buffer(hash.replace(/^#/, '')))
        const result = sheet_schema.safeParse(JSON.parse(json))
        return result.success ? result.data : null
    } catch {
        return null
    }
}


// A paragraph of the rich text editor's, its lines kept apart
function paragraph(text:string):Record<string, unknown>{
    const lines = text.split('\n').map(line => line.trim()).filter(Boolean)
    return {type: 'paragraph', content: lines.flatMap((line, i) => [
        ...(i ? [{type: 'hardBreak'}] : []), {type: 'text', text: line}])}
}


// The user's text as a page of its own, with questions as a numbered list
function text_page(block:TextBlock):ContentCustom{
    const heading = block.title.trim()
    // Questions are one per line, and may have been pasted with numbers or bullets, which that app
    // leaves out as it prints them
    const questions = block.text.split('\n')
        .map(line => line.replace(/^\s*(?:\(?\d{1,2}[.)]|[a-z][.)]|[-•*–])\s+/, '').trim())
        .filter(Boolean)
    const body = block.questions
        ? [{type: 'orderedList', content: questions.map(question => (
            {type: 'listItem', content: [paragraph(question)]}))}]
        : block.text.split(/\n\s*\n/).filter(part => part.trim()).map(paragraph)
    return {
        type: 'custom',
        id: generate_token(),
        name: heading || block.text.trim().split('\n')[0]!.slice(0, 40),
        doc: {type: 'doc', content: [
            ...(heading ? [{type: 'heading', attrs: {level: 2},
                content: [{type: 'text', text: heading}]}] : []),
            ...body,
        ]} as ContentCustom['doc'],
        position: 'top',
    }
}


// Create and open a home-printed booklet from a sheet, giving the design's id. It's built as the
// wizard builds one, and stays in its simple mode when that can express everything on the sheet
export async function create_design_from_one(sheet:OneSheet):Promise<string>{
    const blocks = sheet.blocks.filter(block => block.type === 'passage' || block.text.trim())
    const bible = sheet.bible in content.translations ? sheet.bible : default_bible()
    // For its own names for the books, as the wizard shows each passage as it would be typed
    await ensure_bible_books_loaded(bible)
    const draft:NewDesignDraft = {
        ...get_default_draft(),
        type: 'regular',
        title: sheet.title.trim() || null,
        book_mode: 'passages',
        passages: blocks.filter(block => block.type === 'passage')
            .map(({type: _type, ...passage}) => ({
                id: generate_token(),
                text: content.collection.reference_to_string(new PassageReference(passage), bible),
                ...passage,
            })),
        bibles: [bible],
        service_id: 'home',
        size_id: sheet.paper === 'letter' ? 'us_letter' : 'a4',
        cover: 'minimal',  // For an ordinary printer, as the sheet was
    }
    const blueprint = await build_new_blueprint(draft)
    blueprint.show_verses = sheet.verse_nums
    blueprint.show_headings = sheet.headings

    // Put the texts back among the passages, which the wizard kept in order
    const passages = blueprint.content.filter(item => item.type === 'passage')
    const rest = blueprint.content.filter(item => item.type !== 'passage')
    blueprint.content = [...rest, ...blocks.flatMap((block):ContentItem[] => {
        return block.type === 'text' ? [text_page(block)] : passages.splice(0, 1)
    })]

    const is_simple = sheet.verse_nums && sheet.headings
        && blocks.every(block => block.type === 'passage')
    return create_design(blueprint, is_simple ? draft : undefined)
}
