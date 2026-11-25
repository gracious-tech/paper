
// Binding a cover into the interior PDF, for printing services that take the cover as the
// document's outer pages rather than as a file of its own (see cover_in_interior): front, blank,
// the content, blank, back. The insides of the cover are left blank to be safe, as some services
// won't print there, and content on the back of a cover isn't nice to read anyway.

import {PDFDocument} from 'pdf-lib'

import type {PDFPage} from 'pdf-lib'


// How far a page's TrimBox sits inside its MediaBox on each side, in pt
interface TrimInsets {
    left:number
    bottom:number
    right:number
    top:number
}


// Larger than any rounding between Typst's and bookcover's page sizes, far smaller than a bleed
const SIZE_TOLERANCE_PT = 0.5


// A page's trim insets (all zero when it marks no TrimBox, as pdf-lib then hands back the
// MediaBox)
function trim_insets(page:PDFPage):TrimInsets {
    const media = page.getMediaBox()
    const trim = page.getTrimBox()
    return {
        left: trim.x - media.x,
        bottom: trim.y - media.y,
        right: (media.x + media.width) - (trim.x + trim.width),
        top: (media.y + media.height) - (trim.y + trim.height),
    }
}


// Mark a page's TrimBox at the given insets from its MediaBox
function set_trim(page:PDFPage, insets:TrimInsets):void {
    const media = page.getMediaBox()
    page.setTrimBox(media.x + insets.left, media.y + insets.bottom,
        media.width - insets.left - insets.right, media.height - insets.bottom - insets.top)
}


// Wrap an interior PDF in its cover: bookcover's split cover PDF (front page, then back) goes
// first and last, each followed or preceded by a blank inside. The interior must already be
// padded to whole folded sheets (see pad_multiple). Every page must be one size, which the
// printing service's shared cover and interior bleed guarantees, so a mismatch is a bug and
// throws rather than producing a file a printer would reject. The cover pages are copied whole
// (bookcover boxes each face out of one wraparound, so their MediaBox needn't start at the
// origin) and given the interior's trim insets, so every page tells a print workflow where it's
// cut. Metadata is left as the interior's
export async function bind_cover_pages(interior:Uint8Array, cover:Uint8Array):Promise<Uint8Array> {
    const doc = await PDFDocument.load(interior, {updateMetadata: false})
    const cover_doc = await PDFDocument.load(cover)
    if (doc.getPageCount() === 0 || cover_doc.getPageCount() !== 2) {
        throw new Error(`Can't bind a ${cover_doc.getPageCount()}-page cover into a`
            + ` ${doc.getPageCount()}-page interior`)
    }

    // The interior's first page sets the size and trim every added page matches
    const first = doc.getPage(0)
    const {width, height} = first.getSize()
    const insets = trim_insets(first)

    const [front, back] = await doc.copyPages(cover_doc, [0, 1]) as [PDFPage, PDFPage]
    for (const page of [front, back]) {
        const size = page.getSize()
        if (Math.abs(size.width - width) > SIZE_TOLERANCE_PT
                || Math.abs(size.height - height) > SIZE_TOLERANCE_PT) {
            throw new Error(`Cover page is ${size.width}x${size.height}pt but the interior's`
                + ` are ${width}x${height}pt`)
        }
        set_trim(page, insets)
    }

    doc.insertPage(0, front)
    set_trim(doc.insertPage(1, [width, height]), insets)
    set_trim(doc.addPage([width, height]), insets)
    doc.addPage(back)
    return await doc.save()
}
