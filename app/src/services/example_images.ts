
// The 3D pictures of the example designs' covers (see example_designs.ts), one set per UI locale
// since each cover carries the example's translated title. They're rendered ahead of time by
// .bin/gen_example_images and committed — a locale whose covers would read the same as English's
// gets no files of its own, and a locale not rendered yet falls back to English too. An example
// whose cover changes while images of God are hidden (see `cover_picture_no_god`) has a second
// set too, named `<id>_no_god`


// Every rendered picture's URL, keyed by its path (only URLs are bundled, so a visitor downloads
// just the pictures their own locale shows)
const images = import.meta.glob<string>('../assets/images/examples/*/*.webp',
    {eager: true, query: '?url', import: 'default'})


// The picture named `name` in the given UI locale, else English's
function find_image(name:string, locale:string):string|undefined{
    const path = (loc:string) => `../assets/images/examples/${loc}/${name}.webp`
    return images[path(locale)] ?? images[path('en')]
}


// The picture of an example's cover in the given UI locale, else English's, showing the cover
// without God in it while those images are hidden (`hide_god`), if it has one
export function example_image(id:string, locale:string, hide_god:boolean):string{
    const url = (hide_god ? find_image(`${id}_no_god`, locale) : undefined)
        ?? find_image(id, locale)
    if (!url){
        throw new Error(`No rendered picture for example "${id}" (run .bin/gen_example_images)`)
    }
    return url
}
