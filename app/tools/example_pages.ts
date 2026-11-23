// Writing recounted page counts into example_designs.ts (see --pages in gen_example_images.ts),
// kept apart from the generator so it can be tested without a browser

import {join, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'


// This file lives in <repo>/app/tools/
const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

export const EXAMPLE_DESIGNS_PATH = join(APP_DIR, 'src', 'services', 'example_designs.ts')


// Set each example's `pages` in example_designs.ts' source to its count, returning the new source
// and a line per example whose count changed. Each example must open `id: '…', pages: N` (as they
// all do), so a count never lands on the wrong one
export function set_example_pages(source:string, counts:Record<string, number>)
        :{text:string, changes:string[]}{
    const changes:string[] = []
    let text = source
    for (const [id, count] of Object.entries(counts)){
        const pattern = new RegExp(`(\\bid: '${id}',\\s*pages: )(\\d+)`)
        const match = pattern.exec(text)
        if (!match){
            throw new Error(`No "id: '${id}', pages: N" in example_designs.ts`)
        }
        if (Number(match[2]) !== count){
            changes.push(`${id}: ${match[2]} -> ${count} pages`)
            text = text.replace(pattern, `$1${count}`)
        }
    }
    return {text, changes}
}
