// The review page .bin/gen_wizard_covers writes (see gen_wizard_covers.ts): a grid of every
// distinct cover the wizard creates automatically, with filter buttons per wizard choice (a cover
// shows when any combination that creates it matches every active filter). A cover is selected
// by clicking it, and "Copy ids" copies each selected cover's id with what makes it up, to quote
// when asking for changes to those covers

import {writeFileSync} from 'node:fs'


// A rendered cover (see gen_wizard_covers.ts)
interface PageJob {
    id:string
    combos:{tags:Record<string, string>, label:string}[]
    title?:string
    subtitle?:string
    error?:string
}


// The filter dimensions, in button-row order, with their buttons' labels
const DIMENSIONS:{key:string, label:string, values:Record<string, string>}[] = [
    {key: 'kind', label: 'Design', values: {regular: 'Regular types', picture_story:
        'Picture per verse', illustrated: 'Picture per section'}},
    {key: 'style', label: 'Cover', values: {photo: 'Photo', pattern: 'Pattern', icon: 'Icon',
        minimal: 'Minimal', full_front: 'Full front', two_thirds: 'Two thirds',
        painted: 'Painted'}},
    {key: 'illustration', label: 'Illustrations', values: {sweetpub: 'Sweet Publishing',
        wildbible: 'Wild Bible'}},
]


// Escape text for HTML
function esc(text:string):string{
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}


// Write the page, its cover images being covers/<id>.webp beside it
export function write_page(jobs:PageJob[], file:string):void{
    // Every book that appears, for the book dropdown
    const books = [...new Set(jobs.flatMap(job => job.combos.map(combo => combo.tags['book'])))]
        .filter((book):book is string => !!book && book !== 'multi')

    const rows = DIMENSIONS.map(dim => `<div class="row"><span class="dim">${dim.label}</span>`
        + Object.entries(dim.values).map(([value, label]) =>
            `<button data-key="${dim.key}" data-value="${value}">${esc(label)}</button>`).join('')
        + '</div>').join('\n')

    const cards = jobs.map(job => {
        const labels = job.combos.map(combo => combo.label)
        const head = esc(job.combos[0]!.label)
        const note = job.error ? `<div class="err">Failed: ${esc(job.error)}</div>` : ''
        const img = job.error ? '<div class="missing"></div>'
            : `<img loading="lazy" src="covers/${job.id}.webp" alt="">`
        // What makes up the cover, printing aside (home and professional rarely differ), once
        // per distinct combination it stands for: kind, content and style
        const kinds = DIMENSIONS.find(dim => dim.key === 'kind')!.values
        const styles = DIMENSIONS.find(dim => dim.key === 'style')!.values
        const describe = [...new Set(job.combos.map(combo => `${kinds[combo.tags['kind']!]}: `
            + `${combo.label}, ${styles[combo.tags['style']!]}`))].join('; ')
        return `<figure data-id="${job.id}" data-describe="${esc(describe)}"`
            + ` data-combos="${esc(JSON.stringify(job.combos.map(combo => combo.tags)))}"`
            + ` data-labels="${esc(labels.join(' | ').toLowerCase())}"`
            + `${job.error ? ' data-error' : ''}>`
            + `${img}<figcaption><span class="id">#${job.id}</span> <b>${head}</b>`
            + `<span class="combos"></span>${note}</figcaption></figure>`
    }).join('\n')

    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Wizard covers</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{--bg:#f6f5f2;--fg:#1d1d1b;--muted:#6b6a65;--line:#d9d6cf;--chip:#fff;--on:#1d1d1b;--onfg:#fff;
    color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#171716;--fg:#ecebe7;--muted:#9a988f;--line:#383733;
    --chip:#232321;--on:#ecebe7;--onfg:#171716;color-scheme:dark}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.4 system-ui,sans-serif}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);
    padding:10px 16px}
h1{font-size:17px;margin:0 0 6px}
.row{display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin:4px 0}
.dim{width:96px;color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.05em}
button,select,input{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--chip);
    color:var(--fg);border-radius:999px;padding:3px 11px;cursor:pointer}
button.on{background:var(--on);color:var(--onfg);border-color:var(--on)}
input{border-radius:6px;cursor:text;width:200px}select{border-radius:6px}
#count{color:var(--muted);margin-left:8px}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(var(--w,200px),1fr));gap:18px 14px;
    padding:16px}
figure{margin:0}
figure img,.missing{width:100%;display:block;box-shadow:0 1px 4px rgba(0,0,0,.25);background:#fff}
.missing{aspect-ratio:2/3;background:repeating-linear-gradient(45deg,#c33 0 6px,#e66 6px 12px)}
figcaption{font-size:12px;margin-top:6px}
.combos{display:block;color:var(--muted)}
.err{color:#c33;margin-top:3px}
figure[hidden]{display:none}
figure{cursor:pointer;border-radius:4px;padding:4px;margin:-4px}
figure.selected{background:#2f6fde;color:#fff}
figure.selected .combos,figure.selected .id{color:#dce6fa}
.id{color:var(--muted);font-variant-numeric:tabular-nums}
#selection{position:fixed;top:10px;right:16px;z-index:3;display:flex;gap:6px}
#copy{background:#2f6fde;color:#fff;border-color:#2f6fde;font-weight:600;padding:6px 14px}
#copy:disabled{opacity:.5;cursor:default}
</style></head><body>
<div id="selection"><button id="clear">Clear</button><button id="copy">Copy ids</button></div>
<header>
<h1>Every automatic wizard cover <span id="count"></span></h1>
${rows}
<div class="row"><span class="dim">Other</span>
<select id="book"><option value="">Any book</option>${books.map(book =>
        `<option value="${book}">${book}</option>`).join('')}</select>
<button id="multi">Several books</button>
<input id="search" placeholder="Search title or story" type="search">
<span class="dim" style="width:auto;margin-left:10px">Size</span>
<input id="size" type="range" min="120" max="520" value="200" style="width:140px">
</div>
</header>
<main>
${cards}
</main>
<script>
// Labels for the dimension values, to describe which combinations a card stands for
const DIMS = ${JSON.stringify(DIMENSIONS)}
const active = {}
const figures = [...document.querySelectorAll('figure')].map(el => ({el,
    combos: JSON.parse(el.dataset.combos), labels: el.dataset.labels}))
const caption_keys = ['kind', 'style']

// Whether a combination passes every active filter
function passes(tags){
    for (const [key, values] of Object.entries(active)){
        if (values.size && !values.has(tags[key])) return false
    }
    // Only covers of several books (a part of the Bible, two books, or more)
    if (document.getElementById('multi').classList.contains('on') && tags.group !== 'multi'){
        return false
    }
    const book = document.getElementById('book').value
    return !book || tags.book === book
}

// Show the cards with any passing combination, and list which combinations they stand for
function apply(){
    const search = document.getElementById('search').value.trim().toLowerCase()
    let shown = 0
    for (const fig of figures){
        const matching = fig.combos.filter(passes)
        const show = matching.length && (!search || fig.labels.includes(search))
        fig.el.hidden = !show
        if (show){
            shown += 1
            // Summarise the passing combinations by type, printing and cover style
            const parts = caption_keys.map(key => {
                const dim = DIMS.find(d => d.key === key)
                return [...new Set(matching.map(t => dim.values[t[key]] ?? t[key]))].join('/')
            })
            fig.el.querySelector('.combos').textContent = parts.join(' · ')
        }
    }
    document.getElementById('count').textContent = shown + ' of ' + figures.length + ' distinct covers'
}

// Toggle a filter button
for (const button of document.querySelectorAll('button[data-key]')){
    button.addEventListener('click', () => {
        const set = active[button.dataset.key] ??= new Set()
        button.classList.toggle('on')
        if (set.has(button.dataset.value)) set.delete(button.dataset.value)
        else set.add(button.dataset.value)
        apply()
    })
}
document.getElementById('book').addEventListener('change', apply)
document.getElementById('multi').addEventListener('click', event => {
    event.target.classList.toggle('on')
    apply()
})
document.getElementById('search').addEventListener('input', apply)
document.getElementById('size').addEventListener('input', event => {
    document.querySelector('main').style.setProperty('--w', event.target.value + 'px')
})

// Selected covers' ids, kept across reloads where the browser allows it
const selected = new Set()
try {
    for (const id of JSON.parse(localStorage.getItem('wizard_covers_selected') || '[]')) selected.add(id)
} catch {}

// Show the selection on the cards and the buttons, and remember it
function show_selection(){
    for (const fig of figures) fig.el.classList.toggle('selected', selected.has(fig.el.dataset.id))
    const copy = document.getElementById('copy')
    copy.textContent = selected.size ? 'Copy ' + selected.size + ' id' + (selected.size > 1 ? 's' : '')
        : 'Copy ids'
    copy.disabled = !selected.size
    document.getElementById('clear').hidden = !selected.size
    try { localStorage.setItem('wizard_covers_selected', JSON.stringify([...selected])) } catch {}
}

// Clicking a cover selects or deselects it
for (const fig of figures){
    fig.el.addEventListener('click', () => {
        const id = fig.el.dataset.id
        if (selected.has(id)) selected.delete(id)
        else selected.add(id)
        show_selection()
    })
}

// Copy the selected ids (in page order) to the clipboard, falling back to a hidden text field
document.getElementById('copy').addEventListener('click', async () => {
    const text = figures.filter(fig => selected.has(fig.el.dataset.id))
        .map(fig => '#' + fig.el.dataset.id + ' ' + fig.el.dataset.describe).join('\\n')
    const copy = document.getElementById('copy')
    try {
        await navigator.clipboard.writeText(text)
    } catch {
        const field = document.createElement('textarea')
        field.value = text
        document.body.append(field)
        field.select()
        document.execCommand('copy')
        field.remove()
    }
    copy.textContent = 'Copied'
    setTimeout(show_selection, 1200)
})
document.getElementById('clear').addEventListener('click', () => {
    selected.clear()
    show_selection()
})
show_selection()
apply()
</script>
</body></html>
`
    writeFileSync(file, html)
}
