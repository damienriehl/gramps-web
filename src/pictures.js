// Which pictures a page shows, without changing which ones are linked
import {hiddenPhoto} from './photoVisibility.js'

// Words in the titles of scans and gravestones, which make a poor portrait
const DOCUMENT_WORDS =
  /\b(?:census|certificates?|records?|regist(?:er|ration|ry)|draft card|manifest|passenger list|ship list|obituar(?:y|ies)|obit|probate|last will|deed|licen[cs]e|application|documents?|newspaper|clipping|article|index card|naturali[sz]ation|petition|directory|enumeration|transcript(?:ion)?|headstone|gravestone|tombstone|grave)\b/i

const isDocument = media =>
  !media?.mime?.startsWith('image/') || DOCUMENT_WORDS.test(media.desc ?? '')

export const isMainPicture = ref =>
  ref?.attribute_list?.some(
    ({type, value, private: isPrivate}) =>
      isPrivate && (type?.string ?? type) === 'Main picture' && value === '1'
  )

export const hasCompanionCrop = ref =>
  ref?.attribute_list?.some(
    ({type, private: isPrivate}) =>
      isPrivate && (type?.string ?? type) === 'Companion main picture crop'
  )

// The index of the picture for a person's portrait: the first one, unless it is
// a document and a photo follows. A link that marks a part of the picture was
// made to show the person, whatever the picture is.
export function mainPictureIndex(mediaRefs = [], media = [], hidden) {
  if (!mediaRefs.length) return 0
  const visible = (ref, i) => !hiddenPhoto(hidden, ref.ref, media[i]?.checksum)
  const main = mediaRefs.findIndex(
    (ref, i) => visible(ref, i) && isMainPicture(ref)
  )
  if (main >= 0) return main
  const suits = i => mediaRefs[i]?.rect?.length > 0 || !isDocument(media[i])
  const index = mediaRefs.findIndex(
    (ref, i) => media[i] && visible(ref, i) && suits(i)
  )
  return index === -1 ? mediaRefs.findIndex(visible) : index
}

// The indices of the pictures to show, each file once, with the indices of all
// links to the same file
export function distinctPictures(media = []) {
  const byChecksum = new Map()
  const pictures = []
  media.forEach(({checksum, mime} = {}, i) => {
    const key = checksum ? `${mime}:${checksum}` : null
    const same = key && byChecksum.get(key)
    if (same) {
      same.all.push(i)
      return
    }
    const picture = {index: i, all: [i]}
    pictures.push(picture)
    if (key) byChecksum.set(key, picture)
  })
  return pictures
}
