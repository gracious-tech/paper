// How long a version's PDFs are kept, decided from the interior PDF's size (see LARGE_PDF_BYTES)

import {Timestamp} from 'firebase-admin/firestore'
import {PDF_LIFETIME_MS, LARGE_PDF_BYTES, LARGE_PDF_LIFETIME_MS} from 'paper-bible-typst'


// What saving a version's PDFs at `now` means for their lifetime: the version doc's
// pdf_expires, and the customTime to stamp on doc.pdf and cover.pdf (null for a normal-sized
// PDF, which the age rule expires instead)
export interface PdfRetention {
    pdf_expires:Timestamp
    custom_time:string|null
}


// Retention for an interior PDF of `bytes` bytes saved at `now`
export function pdf_retention(bytes:number, now = Date.now()):PdfRetention {
    // Both PDFs are stamped, not just the large interior, so they go together: a cover left
    // behind would block a browser's create-once re-upload when the version is rebuilt
    if (bytes >= LARGE_PDF_BYTES){
        return {
            pdf_expires: Timestamp.fromMillis(now + LARGE_PDF_LIFETIME_MS),
            custom_time: new Date(now).toISOString(),
        }
    }
    return {pdf_expires: Timestamp.fromMillis(now + PDF_LIFETIME_MS), custom_time: null}
}


// The Storage metadata that applies a retention to a saved PDF
export function retention_metadata(retention:PdfRetention):{customTime?:string} {
    return retention.custom_time ? {customTime: retention.custom_time} : {}
}
