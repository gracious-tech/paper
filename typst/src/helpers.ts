import type {ImageStyle} from './types.js'



// Marker emitted in the flow wherever a passage renders its title inline (see gen_passage in
// content_passage.ts), so the page the title lands on can be identified after layout. metadata
// draws nothing and takes no space, so it can sit in the flow without disturbing it
export const TITLE_MARKER = '#metadata(none)<pb-title>'

// Whether the page currently being laid out carries one of those markers — the test a running
// header makes to leave itself off a page an inline title opens (see gen_title_page_gate in
// preamble.ts). Both page numbers are physical (unaffected by counter(page).update), so they
// compare directly. Must be evaluated inside a #context block
export const TITLE_ON_PAGE =
    'query(<pb-title>).any(m => m.location().page() == here().page())'


// Heading level reserved for the 'heading' chapter style's "Chapter N" marker (see gen_preamble).
// The fetched content's own headings only ever use levels 1-3 (title/section/minor), so a level
// of its own is what lets chapter headings be styled and — crucially — kept visible independently
// of the section headings the user may have switched off (see gen_heading_rules)
export const CHAPTER_HEADING_LEVEL = 4

// Whether a chapter style draws a divider (#ch_divider) on its own line between chapters. The
// 'divider' and 'pill' styles differ only in how the number looks (see gen_ch_divider), so they
// share all of the divider's layout: its spacing, #ch_tight, and one divider across bilingual rows
export function is_divider_style(style:string):boolean {
    return style === 'divider' || style === 'pill'
}

// Whether a chapter style opens the chapter's first verse with its number (#ch_inline). The
// 'inline' and 'inline_box' styles differ only in how the number looks (see gen_preamble)
export function is_inline_style(style:string):boolean {
    return style === 'inline' || style === 'inline_box'
}

// The levels the fetched content's own section headings use — the ones show_headings governs.
// 5/6 are included so a source heading deeper than expected is still hidden with the rest
export const SECTION_HEADING_LEVELS = [1, 2, 3, 5, 6]


// A content image filling a `width` by `height` box (Typst lengths; `filename` already escaped).
// Padded and borderless images go through the preamble's pb-image, which crops them to the box
// or shows them whole at their own shape and centred, as the design chooses (Blueprint.image_crop).
// Painted/torn images arrive already cropped to the box's shape with their edge painted on (see
// framed_images.ts), so they're shown whole and centred: a slightly different box (the binding
// gutter changes with the page count) then leaves a white sliver rather than cutting the edge off.
// A padded image has its corners rounded (see pb-rounded in preamble.ts) unless `rounded` says not
export function gen_box_image(filename:string, image_style:ImageStyle, width:string,
        height:string, rounded = image_style === 'padded'):string {
    if (image_style === 'painted' || image_style === 'torn') {
        return `image("${filename}", width: ${width}, height: ${height}, fit: "contain")`
    }
    return `pb-image("${filename}", ${width}, ${height}, ${rounded})`
}


// An image filling the box it's put in, as a passage's or a picture-story slide's top/bottom image
// (`filename` already escaped): a padded one cropped to it with rounded corners (see pb-rounded in
// preamble.ts), while painted/torn ones arrive already cropped with their edge painted on (see
// framed_images.ts), so they're shown whole, since "cover" could cut the painted edge away
export function gen_fitted_image(filename:string, image_style:ImageStyle):string {
    if (image_style === 'padded') {
        return `pb-rounded(image("${filename}", width: 100%, height: 100%, fit: "cover"))`
    }
    return `image("${filename}", width: 100%, height: 100%, fit: "contain")`
}


// Escape text for use in Typst markup content
export function escape_typst(text:string):string {
    return text.replace(/[\\#\[\]$*_`<>@~]/g, '\\$&')
}


// Escape an SVG string for embedding in a Typst bytes("...") literal (encoded to UTF-8 bytes) —
// only backslashes and double quotes need escaping
export function escape_svg_for_typst(svg:string):string {
    return svg.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}


// Quote-opening characters treated as a sentence boundary in their own right (see
// split_sentences) — straight quote/apostrophe chars are ambiguous (contractions, possessives,
// closing quotes) so only unambiguous curly/angle openers count. Also doubles as the pairing used
// by split_sentences to track quote depth (opener -> its matching closer) so quoted dialogue
// gets colored even where it isn't already bold/italic, and by verse_split.ts to avoid splitting a
// verse inside a quotation
export const QUOTE_PAIRS:Record<string, string> = {'“': '”', '‘': '’', '«': '»', '„': '”'}
const QUOTE_OPENERS = Object.keys(QUOTE_PAIRS).join('')

// What ends a sentence, across scripts: question marks (the Arabic-script ؟, the Greek ;, the
// fullwidth ？ of Chinese and Japanese), exclamation marks (and the fullwidth ！), and full stops (the
// fullwidth 。, the Urdu ۔, and the Devanagari dandas ।॥). The Greek question mark is its own
// character (U+037E), never the ASCII semicolon, which ends no sentence in English
const QUESTION_MARKS = '?؟\u037E？'
const EXCLAMATION_MARKS = '!！'
const TERMINATORS = `.。۔।॥${QUESTION_MARKS}${EXCLAMATION_MARKS}`

// Closing quotes and brackets that stay with the sentence they follow (`“Stop!”`, `«قم!»`)
const TRAILING_CLOSERS = '"\'’”»›)]'


// A stack of expected closers (innermost last), threaded in/out of split_sentences/
// emphasize_sentences so quote depth can be carried across calls — e.g. one call per
// picture-story slide, where dialogue that opens on one slide may not close until a later one
export type QuoteState = string[]


// Split text into "sentence" chunks for emphasize_sentences, each tagged with whether it's inside
// (or itself closes) a quote. A chunk is a run of characters up to and including its
// terminator(s) and any trailing closing quotes/brackets; or, if a quote opens before any
// terminator is reached, the narration up to (not including) that quote — so un-terminated
// narration leading into a quote ("...said: “Stop!”") splits off into its own (unwrapped) chunk
// instead of being pulled into the quote's emphasis span; or, symmetrically, a quote closing mid-
// chunk ("“Stop!” he said") ends the chunk right there so trailing narration doesn't inherit the
// quote's emphasis either; or the remainder of the text if none of the above is reached.
// quote_stack is the caller's running stack of expected closers — mutated in place (pushed on
// open, popped on close) so a caller processing a passage across multiple calls (e.g. a slide per
// verse range) can pass the same array through and have depth tracked in exactly one place,
// rather than this function and its caller each keeping their own copy that can drift apart
function split_sentences(text:string, quote_stack:QuoteState):{text:string, in_quote:boolean}[] {
    const sentences:{text:string, in_quote:boolean}[] = []
    let start = 0
    let i = 0
    while (i < text.length) {
        const ch = text[i]!
        const closer = quote_stack[quote_stack.length - 1]
        // Closing the innermost open quote — if that fully unwinds the stack, end the chunk here
        // (rather than only at the next terminator) so any trailing narration in the same source
        // sentence starts its own, unemphasized chunk
        if (closer && ch === closer) {
            quote_stack.pop()
            i++
            if (!quote_stack.length) {
                sentences.push({text: text.slice(start, i), in_quote: true})
                start = i
            }
            continue
        }
        if (i > start && QUOTE_OPENERS.includes(ch)) {
            sentences.push({text: text.slice(start, i), in_quote: quote_stack.length > 0})
            start = i
        }
        if (ch in QUOTE_PAIRS) {
            quote_stack.push(QUOTE_PAIRS[ch]!)
        }
        if (TERMINATORS.includes(ch)) {
            const chunk_in_quote = quote_stack.length > 0
            let j = i + 1
            while (j < text.length && TERMINATORS.includes(text[j]!)) {
                j++
            }
            while (j < text.length && TRAILING_CLOSERS.includes(text[j]!)) {
                const trailing = text[j]!
                const trailing_closer = quote_stack[quote_stack.length - 1]
                if (trailing_closer && trailing === trailing_closer) {
                    quote_stack.pop()
                }
                j++
            }
            sentences.push({text: text.slice(start, j), in_quote: chunk_in_quote})
            start = j
            i = j
            continue
        }
        i++
    }
    if (start < text.length) {
        sentences.push({text: text.slice(start), in_quote: quote_stack.length > 0})
    }
    return sentences
}


// How much picture-story prose enlarges an emphasized sentence (see emphasize_sentences), as a
// multiple of the text around it: not at all in the four-per-page grid
export function story_emphasis_size(story_layout:'single'|'grid'):number {
    return story_layout === 'grid' ? 1 : 1.4
}


// Escape plain text for Typst while auto-emphasizing sentence tone: sentences ending in a question
// mark are italicized and those ending in an exclamation mark are emboldened (in any script, see
// TERMINATORS), both enlarged; quoted dialogue that's
// neither (e.g. a plain statement) is still enlarged and colored, just without the bold/italic —
// so a whole quote reads consistently even when only part of it is a question/exclamation. Color
// (if given) applies to any of the above. Runs on plain text (not Typst markup) so sentence
// detection stays reliable — leading whitespace/paragraph breaks are kept outside the emphasis
// wrapper so paragraphs still break. Used for picture-story passage prose. How much it's enlarged
// is the preamble's pb-emphasis-size, an "em" size, so it follows the layout (decided at generate
// time, see story_emphasis_size) and scales relative to whatever text size is active where this markup
// is placed (see gen_fit_body), even though picture-story body text is dynamically sized. quote_stack defaults to a fresh (empty) stack; pass one in (and reuse it across
// calls) to carry quote depth across a continuous run of separately-emphasized text — e.g. one
// call per picture-story slide, where a slide can open a quote its own text never closes
export function emphasize_sentences(
    text:string, color:string|null, quote_stack:QuoteState = [],
):string {
    const sentences = split_sentences(text, quote_stack)
    if (!sentences.length) {
        return escape_typst(text)
    }
    return sentences.map(({text: sentence, in_quote}) => {
        // Keep leading whitespace (incl. paragraph breaks) outside any wrapper
        const lead = sentence.match(/^\s*/)![0]
        const core = sentence.slice(lead.length)
        // Trailing whitespace alone (e.g. a closing paragraph break) stays bare: wrapped, it would
        // no longer end the paragraph
        if (!core) {
            return escape_typst(lead)
        }
        // The sentence's terminator, ignoring trailing quotes/brackets. Empty for a fragment of
        // closers alone, which every includes() below would match
        let end = core.length
        while (end > 0 && TRAILING_CLOSERS.includes(core[end - 1]!)) {
            end--
        }
        const terminator = core[end - 1] ?? ''
        const escaped = escape_typst(core)
        const size = 'size: pb-emphasis-size'
        const args = terminator && QUESTION_MARKS.includes(terminator) ? [size, 'style: "italic"']
            : terminator && EXCLAMATION_MARKS.includes(terminator) ? [size, 'weight: "bold"']
            : in_quote ? [size]
            : []
        if (args.length && color) {
            args.push(`fill: rgb("${color}")`)
        }
        // `;` ends the call, since the next chunk can start right after a closing quote with no
        // space (`“Come!”(he said)`) and would otherwise be read as continuing it
        const wrapped = args.length ? `#text(${args.join(', ')})[${escaped}];` : escaped
        return escape_typst(lead) + wrapped
    }).join('')
}


// Books that almost always need 2-column layout due to size and poetry line breaks
export const LARGE_POETRY = ['job', 'psa', 'pro', 'isa', 'jer', 'ezk']


// Books that have a substantial amount of poetry (not just a stanza here and there)
export const LOTS_OF_POETRY = [
    'job', 'psa', 'pro', 'ecc', 'sng',
    'isa', 'jer', 'lam', 'ezk',
    'hos', 'jol', 'amo', 'oba',
    'mic', 'nam', 'hab', 'zep', 'hag', 'zec',
]


// Indent every line of a string by the given number of spaces
export function indent(text:string, spaces:number = 4):string {
    const pad = ' '.repeat(spaces)
    return text.split('\n').map(line => line ? pad + line : line).join('\n')
}


// Parse a Typst unit string like "210mm" or "10pt" into numeric value and unit
export function parse_unit(value:string):{num:number, unit:string} {
    const match = value.match(/^([\d.]+)\s*(mm|cm|in|pt|em)$/)
    if (!match) {
        throw new Error(`Invalid Typst unit string: "${value}"`)
    }
    return {num: parseFloat(match[1]!), unit: match[2]!}
}


// Rough size of a fetched JSON-based value, for cache budgeting (approximate is fine — the
// budget only exists to bound memory, not to account it exactly)
export function estimate_bytes(value:unknown):number {
    if (value === null || value === undefined) {
        return 8
    }
    try {
        return JSON.stringify(value).length
    } catch {
        // Unserializable — assume large so the cache budget stays conservative
        return 1024 * 1024
    }
}


// Byte-capped LRU cache backed by Map insertion order (get() refreshes recency). A null cap
// means unbounded (plain Map behaviour). If a single entry exceeds the cap it is still kept —
// evicting the value just fetched would defeat the point of caching it. A null ttl_ms means
// entries never expire by time, only by LRU eviction
export class LruCache<V> {

    private max_bytes:number|null
    private ttl_ms:number|null
    private entries = new Map<string, {value:V, bytes:number, fetched:number}>()
    private total = 0

    constructor(max_bytes:number|null = null, ttl_ms:number|null = null) {
        this.max_bytes = max_bytes
        this.ttl_ms = ttl_ms
    }

    // Whether the key is cached and not yet stale (does not refresh recency — pair with get())
    has(key:string):boolean {
        return this.get_live(key) !== undefined
    }

    // Get a cached value, marking it most-recently-used. Stale entries are evicted and treated
    // as a miss
    get(key:string):V|undefined {
        const entry = this.get_live(key)
        if (!entry) {
            return undefined
        }
        // Re-insert so Map iteration order reflects recency (oldest first)
        this.entries.delete(key)
        this.entries.set(key, entry)
        return entry.value
    }

    // Look up an entry without touching recency, evicting it first if past ttl_ms
    private get_live(key:string):{value:V, bytes:number, fetched:number}|undefined {
        const entry = this.entries.get(key)
        if (!entry) {
            return undefined
        }
        if (this.ttl_ms !== null && Date.now() - entry.fetched > this.ttl_ms) {
            this.entries.delete(key)
            this.total -= entry.bytes
            return undefined
        }
        return entry
    }

    // Store a value with its estimated size, evicting least-recently-used entries over budget
    set(key:string, value:V, bytes:number):void {
        const existing = this.entries.get(key)
        if (existing) {
            this.total -= existing.bytes
            this.entries.delete(key)
        }
        this.entries.set(key, {value, bytes, fetched: Date.now()})
        this.total += bytes
        if (this.max_bytes === null) {
            return
        }
        for (const [old_key, old_entry] of this.entries) {
            if (this.total <= this.max_bytes || old_key === key) {
                break
            }
            this.entries.delete(old_key)
            this.total -= old_entry.bytes
        }
    }

    // Number of cached entries (mainly for tests/diagnostics)
    get size():number {
        return this.entries.size
    }

    // Total estimated bytes currently cached (mainly for tests/diagnostics)
    get bytes():number {
        return this.total
    }
}


// Convert a value to PDF points (1/72 inch), for pdf-lib page geometry
export function to_pt(value:number, unit:string):number {
    return to_mm(value, unit) * 72 / 25.4
}


// Convert a value to mm for calculation purposes
export function to_mm(value:number, unit:string):number {
    switch (unit) {
        case 'mm':
            return value
        case 'cm':
            return value * 10
        case 'in':
            return value * 25.4
        case 'pt':
            return value * 0.3528
        default:
            return value
    }
}


// Net count of content brackets opened by a piece of markup. Escaped brackets (`\[`, `\]`) are
// text, not delimiters, so the character after a backslash is skipped
export function bracket_depth(text:string):number {
    let depth = 0
    for (let i = 0; i < text.length; i++) {
        const char = text[i]
        if (char === '\\') {
            i += 1
        } else if (char === '[') {
            depth += 1
        } else if (char === ']') {
            depth -= 1
        }
    }
    return depth
}


// The document's spacing scale (see TypographyConfig.spacing) as separate factors for the gaps
// above and below a heading. Both follow it as a roomier setting opens up, but a tighter one
// than normal only tightens the gap above, since at normal a heading already sits just one line
// above its text
export function heading_spacing(spacing:number):{above:number, below:number} {
    return {above: spacing, below: Math.max(1, spacing)}
}
