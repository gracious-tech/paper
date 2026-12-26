
// A sheet too long for paper.bible/one arriving as a booklet (see app/src/services/from_one.ts).
// That app is a repo of its own, so its half is only its address here

import {test, expect} from './fixtures'


// The address paper.bible/one sends a sheet to
function sheet_url(blocks:unknown[]):string{
    const sheet = {title: '', bible: 'eng_bsb', paper: 'a4', verse_nums: true, headings: true, blocks}
    return `/from-one#${Buffer.from(JSON.stringify(sheet)).toString('base64url')}`
}

const PASSAGE = {id: 'p', type: 'passage', book: 'jud', start_chapter: null, start_verse: null,
    end_chapter: null, end_verse: null}


test('a sheet from paper.bible/one becomes a design', async ({page}) => {
    await page.goto(sheet_url([PASSAGE, {id: 'q', type: 'text', title: 'Questions',
        text: '1. Why?\n2. How?', questions: true, space: false}]))
    await expect(page).toHaveURL(/\/designs\/[\w-]+$/)
    await expect(page.getByText('Questions').first()).toBeVisible()
})


test('an address with no sheet in it goes to the designs list', async ({page}) => {
    await page.goto('/from-one#junk')
    await expect(page).toHaveURL(/\/designs$/)
})
