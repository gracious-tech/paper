// Choosing which copy of an image a document embeds. A content image's `url` is good enough to
// print anywhere but across a whole page, `large_url` is for that, and `preview_url` for the screen
// (all are the same picture at the same proportions, so the layout and page count come out the
// same whichever is used)

import {slide_has_body} from './framed_images.js'

import type {Blueprint, ContentItem, ContentImageRef} from './types.js'


// An image pointed at its preview copy, when it has one, forgetting any larger ones
function preview_ref<T extends ContentImageRef>(image:T):T {
    if (!image.preview_url){
        return image
    }
    const {preview_url, large_url: _, ...rest} = image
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


// A blueprint with each image that fills a page pointed at its large copy, when it has one: those
// of slides without text, in stories laid out one slide per page. Content already swapped to
// preview copies has no large ones left, so it's unchanged
export function with_large_images(blue:Blueprint):Blueprint {
    if (blue.story_layout !== 'single'){
        return blue
    }
    return {...blue, content: blue.content.map(item => {
        if (item.type !== 'picture_story'){
            return item
        }
        return {...item, slides: item.slides.map(slide => {
            return slide.image?.large_url && !slide_has_body(slide)
                ? {...slide, image: {...slide.image, url: slide.image.large_url}} : slide
        })}
    })}
}
