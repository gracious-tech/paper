
// Build the document's copyright / attribution statement as Typst markup. The licensing
// conditions are computed from the selected translations (+ study notes + collection images + the
// creator's own material), then rendered into a small footer-style block, worded in the language of the
// document's primary translation (see doc_strings.ts).

import {escape_typst_str} from 'typst-utils'

import {escape_typst} from './helpers.js'
import {gen_qr_typst} from './qr.js'
import {doc_translator, doc_language} from './doc_strings.js'
import {detect_dir} from './lang.js'
import {COPYRIGHT_MARKER} from './prose.js'

import type {Blueprint, ContentPassageImage, ImageCredit} from './types.js'
import type {DocTranslate} from './doc_strings.js'
import type {GetResourcesItem, RuntimeLicense} from '@gracious.tech/fetch-client'


// A single attribution row in the copyright statement
interface CopyrightResource {
    text:string         // e.g. "World English Bible — Public Domain"
    license:string      // e.g. "CC BY-SA"
    url:string          // License URL
}


// Format-agnostic copyright details computed from the current blueprint
interface CopyrightData {
    // Blanket copying statement to show (for non-commercial purposes only when non_commercial):
    // 'none' = something isn't openly licensed (the creator
    // reserved rights, or a translation needs permission) so no blanket claim is made;
    // 'modify' = everything permits modification/translation (share-alike included);
    // 'share' = free to copy and share but at least one resource forbids modification outright
    statement:'none'|'modify'|'share'
    non_commercial:boolean          // Whether a translation, image or note forbids commercial use
    resources:CopyrightResource[]   // Attribution rows
    app_link:boolean                // Whether to add the "Created with paper.bible" line
}


// The blanket copying statement for each non-'none' outcome, and its non-commercial form
const STATEMENT = {
    modify: {any: 'doc.copyright.modify', nc: 'doc.copyright.modify_nc'},
    share: {any: 'doc.copyright.share', nc: 'doc.copyright.share_nc'},
} as const


// Every image collection the blueprint draws on (its cover's background first, then its
// content), once each in order of first use. An image's own credit is checked before its
// unmasked original's, though a masked copy carries both
function image_credits(blue:Blueprint):ImageCredit[] {
    const found = new Map<string, ImageCredit>()
    const add_credit = (credit:ImageCredit|undefined) => {
        if (credit && !found.has(credit.collection)){
            found.set(credit.collection, credit)
        }
    }
    const add = (image:ContentPassageImage|null) => {
        add_credit(image?.credit ?? image?.original?.credit)
    }
    const bg = blue.cover?.bg_image
    if (bg?.kind === 'url'){
        add_credit(bg.credit)
    }
    for (const item of blue.content){
        if (item.type === 'passage'){
            add(item.image)
        } else if (item.type === 'picture_story'){
            item.slides.forEach(slide => add(slide.image))
        }
    }
    return [...found.values()]
}


// The conditions a collection's licence id carries: Creative Commons ids and custom ones
// ("custom-nc") both spell their terms as letters (nc, nd, sa), and only cc0 needs no credit
function image_conditions(license:string):RuntimeLicense['restrictions'] {
    const terms = license.toLowerCase().split('-')
    return {
        forbid_attributionless: license !== 'cc0',
        forbid_commercial: terms.includes('nc'),
        forbid_derivatives: terms.includes('nd') ? true
            : terms.includes('sa') ? 'same-license' : false,
        forbid_other: false,
        forbid_limitless: false,
    }
}


// Gather the licensing conditions and attributions for the current blueprint
function compute_copyright(
    blue:Blueprint, resources:Record<string, GetResourcesItem>, t:DocTranslate,
):CopyrightData {

    // Collect restriction sets and attribution rows
    const conditions:RuntimeLicense['restrictions'][] = []
    const resource_rows:CopyrightResource[] = []

    // Bible translations
    for (const bible of blue.bibles) {
        const meta = resources[bible]!
        const license = meta.licenses[0]!
        conditions.push(license.restrictions)
        resource_rows.push({
            text: `${meta.name_local || meta.name_english} — ${meta.attribution}`,
            license: license.name,
            // Only show url if not creative commons or public domain
            url: license.id ? '' : license.url,
        })
    }

    // Study notes
    if (blue.notes) {
        // TODO Get from collection manifest rather than hard-code
        conditions.push({
            forbid_attributionless: true,
            forbid_commercial: false,
            forbid_derivatives: 'same-license',
            forbid_other: false,
            forbid_limitless: false,
        })
        resource_rows.push({
            text: `${t('doc.copyright.study_notes')} — Tyndale House Publishers`,
            license: 'CC BY-SA',
            url: '',
        })
    }

    // Images from collections (picture stories, passage images)
    for (const credit of image_credits(blue)) {
        conditions.push(image_conditions(credit.license))
        resource_rows.push({
            text: `${t('doc.copyright.images')} — ${credit.attribution}`,
            license: credit.license_name,
            url: '',
        })
    }

    // Conditions for the creator's own material: either dedicated to the public domain (no
    // restrictions) or all-rights-reserved (copying requires permission). Its attribution is
    // rendered as a closing line, not a list row (see gen_copyright_typst)
    const custom:RuntimeLicense['restrictions'] = {
        forbid_attributionless: !blue.public_domain,
        forbid_commercial: !blue.public_domain,
        forbid_derivatives: !blue.public_domain,
        forbid_limitless: !blue.public_domain,
        forbid_other: !blue.public_domain,
    }
    conditions.push(custom)

    // Reduce to a single blanket statement (or none). Anything that forbids "other" uses — a
    // translation needing permission, or the creator keeping rights (public_domain off) — means
    // no blanket claim is made. Otherwise the only distinction that matters is whether
    // modification (and thus translation) is allowed — share-alike still counts as modifiable,
    // only an outright no-derivatives term downgrades to 'share'. Either is limited to
    // non-commercial purposes when any resource forbids commercial use.
    const forbid_other = conditions.some(c => c.forbid_other)
    const forbid_derivatives = conditions.some(c => c.forbid_derivatives === true)
    const statement:CopyrightData['statement'] =
        forbid_other ? 'none' : forbid_derivatives ? 'share' : 'modify'
    const non_commercial = conditions.some(c => c.forbid_commercial)

    return {statement, non_commercial, resources: resource_rows, app_link: blue.app_link}
}


// Generate the copyright statement as Typst markup. `share_url` (when given, and when the
// blueprint opts in via design_link) is the production URL of this document's design or version
// — rendered as a link plus a QR code so a reader can open, tweak and reprint it themselves.
// `for_cover` spaces the lines relative to the text around it (see the end)
export function gen_copyright_typst(
    blue:Blueprint, resources:Record<string, GetResourcesItem>, share_url?:string,
    for_cover = false,
):string {
    const t = doc_translator(doc_language(blue, resources))
    const data = compute_copyright(blue, resources, t)

    // Build paragraphs/lists, separated by blank lines
    const parts:string[] = []
    if (data.app_link) {
        // Escaped as text first, then the placeholder swapped for the link's markup — ended with
        // `;` so translated text right after it can't be read as continuing the call
        const created = escape_typst(t('doc.copyright.created_with'))
            .replace('{link}', '#link("https://paper.bible")[/paper.bible/];')
        parts.push(`#align(center)[#text(weight: "bold", size: 1.3em)[${created}]]`)
    }

    // Link + QR code back to this design/version so a reader can customise and reprint it —
    // sits right below the "Created with" line, above the licensing detail; a centered 2-column
    // grid with the QR on the left and the instruction + link on the right
    if (blue.design_link && share_url) {
        const qr = gen_qr_typst(share_url)
        const invite = escape_typst(t('doc.copyright.customize'))
        // Keep the full URL as the link target, but drop the scheme from the visible text
        const share_url_label = share_url.replace(/^https?:\/\//, '')
        const link = `#text(size: 0.8em)[#link("${escape_typst_str(share_url)}")`
            + `[${escape_typst(share_url_label)}]]`
        parts.push('#align(center, grid(\n'
            + '    columns: 2,\n'
            + '    column-gutter: 4mm,\n'
            + '    align: (center + horizon, left + horizon),\n'
            + `    ${qr},\n`
            + `    [#text(weight: "bold")[${invite}] #linebreak() ${link}],\n`
            + '))\n#v(1em)')
    }

    if (data.statement !== 'none') {
        const keys = STATEMENT[data.statement]
        parts.push(escape_typst(t(data.non_commercial ? keys.nc : keys.any)))
    }
    parts.push(escape_typst(t('doc.copyright.resources')))
    parts.push(data.resources
        .map(r => {
            // Surface any license URL except Creative Commons (its terms are widely known)
            const row = `- ${escape_typst(r.text)} (${escape_typst(r.license)})`
            return r.url ? `${row} #linebreak() ${escape_typst(r.url)}` : row
        })
        .join('\n'))

    // Closing line for the creator's own material
    if (blue.public_domain) {
        const site = 'freely.giving/free'
        parts.push(escape_typst(t('doc.copyright.public_domain', {site})))
    }

    // Laid out in the direction of the language it's worded in, which needn't be the page's: a
    // bilingual Arabic + English book is LTR, and a language with no strings of its own prints
    // English. Taken from text that's always present, and set for the whole block since a
    // paragraph's direction comes from the styles all of its content shares
    const dir = detect_dir(t('doc.copyright.resources')) ?? 'ltr'

    // Attribution text — block content so the overrides stay scoped to the copyright block:
    // no first-line indent, and forced 1.5 line/paragraph spacing (leading is the whole
    // baseline-to-baseline advance here — see the leading note in preamble.ts). On a cover it's
    // 1.5x the blurb's own leading instead (1em by default), so it follows the cover editor's
    // line spacing setting, which takes a context to read. Ended with `;` since it replaces the
    // AUTO-COPYRIGHT marker mid-text, so the user's text may follow it
    const leading = for_cover ? 'par.leading * 1.5' : '1.5em'
    return `#${for_cover ? 'context ' : ''}[\n#set text(dir: ${dir})\n`
        + `#set par(first-line-indent: 0em, leading: ${leading}, spacing: ${leading})\n\n`
        + `${parts.filter(Boolean).join('\n\n')}\n];`
}


// The `typst_substitutions` map a cover passes to bookcover (build_schema() for our own renders,
// InitMessage for the widget's preview), so the AUTO-COPYRIGHT marker in its blurb prints the
// same statement the interior does. The block is one `#context [...];` expression, as bookcover's
// rules require of multi-line markup so it survives a marker inside bold, a list item or a heading
export function cover_typst_substitutions(
    blue:Blueprint, resources:Record<string, GetResourcesItem>, share_url?:string,
):Record<string, string> {
    return {[COPYRIGHT_MARKER]: gen_copyright_typst(blue, resources, share_url, true)}
}
