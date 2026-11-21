
// User-uploaded passage image support: content-addressed Storage upload into the open design's
// own prefix (mirrors cover.ts's bg image handling) + freeze-time snapshotting so an immutable
// version never depends on what the live design still references. Painted/torn images are framed
// only as they're compiled (see image_frame.ts), so the upload itself is never touched.

import {ref as storage_ref, uploadBytes} from 'firebase/storage'
import {cloneDeep} from 'lodash-es'
import {toRaw} from 'vue'
import {design_assets_prefix, to_version_asset, asset_basename, sniff_image_mime}
    from 'paper-bible-typst'

import {firebase_storage} from '@/services/firebase'
import {hash_bytes} from '@/services/cover'
import {storage_public_url} from '@/services/design_assets'

import type {AssetCopy} from '@/services/design_assets'
import type {Blueprint, ContentImageRef, ContentItem, ContentPassageImage} from '@/services/types'


// Upload types accepted for passage images, and their Storage path extensions
const IMAGE_MIME_EXT:Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
}
const IMAGE_EXT_MIME = Object.fromEntries(
    Object.entries(IMAGE_MIME_EXT).map(([mime, ext]) => [ext, mime]))


function mime_for_path(path:string):string {
    // The content type an asset path implies, for re-uploading bytes read back out of Storage
    return IMAGE_EXT_MIME[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'image/jpeg'
}


// Upload a passage image into the design's own asset prefix, content-addressed so re-uploading
// an unchanged image is idempotent. Returns the ContentPassageImage to store on the content item
export async function upload_passage_image(design_id:string, bytes:Uint8Array, label:string)
        :Promise<ContentPassageImage> {
    const hash = await hash_bytes(bytes)
    // Stored as what the bytes really are, not what the browser guessed from the file's name
    const sniffed = sniff_image_mime(bytes)
    const mime = sniffed && sniffed in IMAGE_MIME_EXT ? sniffed : label
    const ext = IMAGE_MIME_EXT[mime] ?? 'jpg'
    const path = `${design_assets_prefix(design_id)}${hash}.${ext}`
    await uploadBytes(storage_ref(firebase_storage, path), bytes, {contentType: mime})
    return {source: 'upload', url: storage_public_url(path), path, hash, original: null}
}


// Point an image reference at the given design's copy of the same asset. The basename is
// content-addressed and identical in every prefix, so this is a pure path swap — the bytes
// themselves are moved (once) by the copy jobs the callers collect alongside it
function repath_ref<T extends ContentImageRef>(ref:T, prefix:string):T {
    if (ref.source !== 'upload' || !ref.path){
        return ref
    }
    const path = prefix + asset_basename(ref.path)
    return {...ref, path, url: storage_public_url(path)}
}


// Bring a passage image that lives in a version's snapshot prefix back into a live design —
// the inverse of plan_version_images() below, for when a frozen blueprint becomes an editable
// design again (see version_assets.ts). The same basename in the design's own prefix, so
// copying the same image twice reuses the one object
export function plan_image_into_design(image:ContentPassageImage, design_id:string)
        :{image:ContentPassageImage, copies:AssetCopy[]} {
    const prefix = design_assets_prefix(design_id)
    const copies:AssetCopy[] = []
    const move = <T extends ContentImageRef>(ref:T):T => {
        const next = repath_ref(ref, prefix)
        if (next.path && ref.path && next.path !== ref.path){
            copies.push({from: ref.path, to: next.path, content_type: mime_for_path(next.path)})
        }
        return next
    }
    const moved = move(image)
    return {
        image: {...moved, original: image.original ? move(image.original) : null},
        copies,
    }
}


// Whether any item carries an interior image: a passage's, or a picture-story slide's (the only
// places one can go)
export function has_interior_images(content:ContentItem[]):boolean {
    return content.some(item => (item.type === 'passage' && !!item.image)
        || (item.type === 'picture_story' && item.slides.some(slide => !!slide.image)))
}

// Snapshot every uploaded passage image a blueprint's content references into the design's
// append-only version_assets prefix (mirrors plan_version_cover), so a version keeps rendering
// exactly as frozen no matter what the live design does afterwards. URL-sourced images need no
// snapshot — the frozen blueprint just keeps the same external url. Purely a path calculation:
// the returned copy jobs are what actually moves any bytes, and most of the time they're all
// already in place (see apply_asset_copies)
export function plan_version_images(design_id:string, blueprint:Blueprint)
        :{frozen:ContentItem[], copies:AssetCopy[]} {
    const copies:AssetCopy[] = []

    // Freeze one uploaded image reference into the version prefix. URL-sourced (or absent)
    // images need no snapshot — they pass through unchanged
    const freeze_ref = <T extends ContentImageRef>(ref:T):T => {
        if (ref.source !== 'upload' || !ref.path){
            return ref
        }
        const path = to_version_asset(ref.path, design_id)
        copies.push({from: ref.path, to: path, content_type: mime_for_path(path)})
        return {...ref, path, url: storage_public_url(path)}
    }

    // Freeze an image and, for a masked (painted/torn) one, the unmasked original beside it.
    // Both are needed: the render uses the masked copy, while turning this version back into an
    // editable design has to recover what the user actually supplied (see version_assets.ts)
    const freeze_image = (image:ContentPassageImage):ContentPassageImage => {
        const frozen = freeze_ref(image)
        if (!image.original){
            return frozen
        }
        return {...frozen, original: freeze_ref(image.original)}
    }

    const map_item = (raw_item:ContentItem):ContentItem => {
        const item = cloneDeep(toRaw(raw_item))
        if (item.type === 'passage' && item.image){
            return {...item, image: freeze_image(item.image)}
        }
        if (item.type === 'picture_story'){
            item.slides = item.slides.map(slide => {
                if (!slide.image){
                    return slide
                }
                return {...slide, image: freeze_image(slide.image)}
            })
            return item
        }
        return item
    }
    return {frozen: blueprint.content.map(map_item), copies}
}
