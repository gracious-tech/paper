// The "Hide images of God" setting, for those who object to such images as breaking the second
// commandment. While it's on, images the collection tags `god` (paper_images' image_tags, in most
// cases Christ) are left out of what the app adds to a new design (picture-story slides become
// text only, an illustrated Bible's sections go without a picture, covers fall back to other
// pictures) and out of what it offers to choose from (story thumbnails, the image chooser, the
// cover editor's Bible tab). Designs already made keep whatever pictures they have.
//
// This browser's choice, in localStorage, so a link can turn it on for someone who isn't signed
// in: paper.bible#2c ("second commandment") does that for a new visitor (see take_hide_god_link).
// Anyone who has used the app before keeps whatever they had, since the link is shared as a
// default for newcomers, not to override a choice already made

import {ref} from 'vue'

import {read_stored, write_stored} from '@/services/stored'


// localStorage key holding '1' while the setting is on
const STORED_KEY = 'hide_god_images'

// The hash of a link that turns the setting on
const LINK_HASH = '#2c'

// The link to share, which opens the app with the setting on
export const HIDE_GOD_LINK = 'https://paper.bible#2c'

// The collection's tag for images of God
const GOD_TAG = 'god'


// Whether images of God are hidden in this browser
export const hide_god_images = ref(read_stored(STORED_KEY) === '1')


// Turn the setting on or off, remembering it in this browser
export function set_hide_god_images(hide:boolean):void{
    hide_god_images.value = hide
    write_stored(STORED_KEY, hide ? '1' : null)
}


// The collection image tags to hide right now
export function hidden_image_tags():string[]{
    return hide_god_images.value ? [GOD_TAG] : []
}


// Whether this page was opened from the shared link, awaiting word of whether the visitor is new
let link_pending = false


// Note whether the page was opened from the shared link, then drop its hash so it doesn't linger
// in the address bar. Called before the router is installed, since the root path's redirect would
// lose the hash
export function take_hide_god_link(where:Pick<Location, 'hash'|'pathname'|'search'>,
        replace:(url:string) => void):void{
    if (where.hash !== LINK_HASH){
        return
    }
    link_pending = true
    replace(where.pathname + where.search)
}


// Act on a shared link noted at boot, once the design list has shown whether the visitor is new:
// only a new one gets the setting turned on. Settles the link either way
export function settle_hide_god_link(is_new_visitor:boolean):void{
    if (link_pending && is_new_visitor){
        set_hide_god_images(true)
    }
    link_pending = false
}
