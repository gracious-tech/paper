// How long a version's PDFs are kept, by the interior's size (see LARGE_PDF_BYTES)

import {describe, it, expect} from 'vitest'

import {PDF_LIFETIME_MS, LARGE_PDF_BYTES, LARGE_PDF_LIFETIME_MS} from 'paper-bible-typst'

import {pdf_retention, retention_metadata} from '../../server/src/retention.ts'


const NOW = Date.UTC(2026, 10, 23)


describe('pdf_retention', () => {

    it('keeps a normal-sized PDF a year, left to the bucket\'s age rule', () => {
        const retention = pdf_retention(LARGE_PDF_BYTES - 1, NOW)
        expect(retention.pdf_expires.toMillis()).toBe(NOW + PDF_LIFETIME_MS)
        expect(retention.custom_time).toBe(null)
        expect(retention_metadata(retention)).toEqual({})
    })

    it('keeps a large PDF only the shorter lifetime, marked from now', () => {
        const retention = pdf_retention(LARGE_PDF_BYTES, NOW)
        expect(retention.pdf_expires.toMillis()).toBe(NOW + LARGE_PDF_LIFETIME_MS)
        expect(retention.custom_time).toBe(new Date(NOW).toISOString())
        expect(retention_metadata(retention)).toEqual({customTime: new Date(NOW).toISOString()})
    })
})
