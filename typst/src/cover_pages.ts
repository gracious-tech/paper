
// Binding a cover into the interior PDF, for printing services that take the cover as the
// document's outer pages rather than as a file of its own (see cover_in_interior), and for home
// printing (see cover_bound_in): front, blank, the content, blank, back. The insides of the cover
// are left blank to be safe, as some services won't print there, and content on the back of a
// cover isn't nice to read anyway. A fold-at-home booklet's cover is instead one wraparound sheet
// laid on top of its imposed sheets (see bind_cover_sheet).

import {PDFDocument, PDFPage} from 'pdf-lib'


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


// Bind a cover into an interior: a booklet's as an extra outer sheet (see bind_cover_sheet), any
// other's as split pages round it (see bind_cover_pages)
export async function bind_cover(interior:Uint8Array, cover:Uint8Array, booklet:boolean)
        :Promise<Uint8Array> {
    return booklet ? bind_cover_sheet(interior, cover) : bind_cover_pages(interior, cover)
}


// Throw if a cover page isn't the interior's size, as a mismatch is a bug that would otherwise
// produce a file a printer would reject
function check_size(page:PDFPage, width:number, height:number):void {
    const size = page.getSize()
    if (Math.abs(size.width - width) > SIZE_TOLERANCE_PT
            || Math.abs(size.height - height) > SIZE_TOLERANCE_PT) {
        throw new Error(`Cover page is ${size.width}x${size.height}pt but the interior's`
            + ` are ${width}x${height}pt`)
    }
}


// Make a page for each cover page that draws it as one Form XObject, for home prints. libcupsfilters
// 2.2 (Linux printing, OpenPrinting/libcupsfilters#550) fits a page to the paper by transforming its
// content but leaves its patterns where they were, so a cover's gradient and texture printed shifted
// or turned. A form's patterns belong to the form, so they move with it
async function wrap_in_forms(doc:PDFDocument, pages:PDFPage[]):Promise<PDFPage[]> {
    // Boxed by each MediaBox explicitly, as pdf-lib otherwise assumes it starts at the origin
    const boxes = pages.map(page => {
        const {x, y, width, height} = page.getMediaBox()
        return {left: x, bottom: y, right: x + width, top: y + height}
    })
    const forms = await doc.embedPages(pages, boxes)
    return forms.map(form => {
        const page = PDFPage.create(doc)
        page.setSize(form.width, form.height)
        page.drawPage(form, {x: 0, y: 0})
        return page
    })
}


// Wrap an interior PDF in its cover: bookcover's split cover PDF (front page, then back) goes
// first and last, each followed or preceded by a blank inside. The interior must already be
// padded to whole sheets (see pad_multiple), so the back lands on the last sheet's back. Every
// page must be one size, which the printing service's shared cover and interior bleed guarantees
// (home printing has none), so a mismatch throws (see check_size). The cover pages are copied whole
// (bookcover boxes each face out of one wraparound, so their MediaBox needn't start at the
// origin) and given the interior's trim insets, so every page tells a print workflow where it's
// cut. Home prints' are drawn as forms instead (see wrap_in_forms). Metadata is left as the
// interior's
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

    // Only home printing has no bleed, as a service that binds the cover in always bleeds
    const is_home_print = Object.values(insets).every(inset => inset === 0)
    const [front, back] = (is_home_print
        ? await wrap_in_forms(doc, cover_doc.getPages())
        : await doc.copyPages(cover_doc, [0, 1])) as [PDFPage, PDFPage]
    for (const page of [front, back]) {
        check_size(page, width, height)
        set_trim(page, insets)
    }

    doc.insertPage(0, front)
    set_trim(doc.insertPage(1, [width, height]), insets)
    set_trim(doc.addPage([width, height]), insets)
    doc.addPage(back)
    return await doc.save()
}


// Put a fold-at-home booklet's wraparound cover (back and front side by side, the size of one
// imposed sheet) on top of its imposed interior as a sheet of its own: the cover's outside, then
// its blank inside. The interior's first two pages are a sheet's front and back, so the cover
// sheet copies their rotation (see booklet_portrait in apply_booklet) and every later sheet keeps
// its side. Home printing never bleeds, so there's no trim to carry over
export async function bind_cover_sheet(interior:Uint8Array, cover:Uint8Array)
        :Promise<Uint8Array> {
    const doc = await PDFDocument.load(interior, {updateMetadata: false})
    const cover_doc = await PDFDocument.load(cover)
    if (doc.getPageCount() < 2 || cover_doc.getPageCount() !== 1) {
        throw new Error(`Can't bind a ${cover_doc.getPageCount()}-page cover onto a`
            + ` ${doc.getPageCount()}-page booklet`)
    }

    const sheet_front = doc.getPage(0)
    const sheet_back = doc.getPage(1)
    const {width, height} = sheet_front.getSize()

    const [outside] = await wrap_in_forms(doc, cover_doc.getPages()) as [PDFPage]
    check_size(outside, width, height)
    outside.setRotation(sheet_front.getRotation())

    doc.insertPage(0, outside)
    doc.insertPage(1, [width, height]).setRotation(sheet_back.getRotation())
    return await doc.save()
}
