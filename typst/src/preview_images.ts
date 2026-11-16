// Swapping images for their smaller preview copies. A content image's `url` is the best copy
// available, which a final build embeds; a preview only needs to look right on screen, so it
// takes `preview_url` instead wherever there is one (both are the same picture at the same
// proportions, so the layout and page count come out the same)

import type {ContentItem, ContentImageRef} from './types.js'


// An image pointed at its preview copy, when it has one
function preview_ref<T extends ContentImageRef>(image:T):T {
    if (!image.preview_url){
        return image
    }
    const {preview_url, ...rest} = image
    return {...rest, url: preview_url} as T
}


// A content list with every passage and story-slide image pointed at its preview copy, for the
// live preview, the page estimate and server previews (never a build)
export function with_preview_images(content:ContentItem[]):ContentItem[] {
    return content.map(item => {
        if (item.type === 'passage' && item.image){
            return {...item, image: preview_ref(item.image)}
        }
        if (item.type === 'picture_story'){
            return {...item, slides: item.slides.map(slide => {
                return slide.image ? {...slide, image: preview_ref(slide.image)} : slide
            })}
        }
        return item
    })
}
