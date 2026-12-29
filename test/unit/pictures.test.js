import {afterEach, describe, expect, it} from 'vitest'
import '../../src/components/GrampsjsGallery.js'
import {distinctPictures, mainPictureIndex} from '../../src/pictures.js'
import {appState, mount} from './companionFixtures.js'

const image = (desc, checksum = desc) => ({
  handle: desc,
  desc,
  checksum,
  mime: 'image/jpeg',
})

afterEach(() => document.body.replaceChildren())

describe('the main picture', () => {
  it.each([
    [['1920 United States Federal Census', 'Ada in 1931'], 1],
    [['Birth certificate', 'Draft card', 'Passenger manifest'], 0],
    [['Ada in 1931', 'Death record'], 0],
    [[], 0],
  ])('prefers a photo over a document: %j', (titles, index) => {
    const media = titles.map(title => image(title))
    expect(
      mainPictureIndex(
        media.map(() => ({})),
        media
      )
    ).toBe(index)
  })

  it('takes a document file last, but a marked face first', () => {
    const pdf = {handle: 'pdf', desc: 'Scan', mime: 'application/pdf'}
    const media = [pdf, image('1920 census'), image('Ada')]
    expect(mainPictureIndex([{}, {}, {}], media)).toBe(2)
    expect(mainPictureIndex([{}, {rect: [1, 2, 3, 4]}, {}], media)).toBe(1)
  })

  it('uses the next visible portrait when the marked main picture is taken down', () => {
    const media = [image('Census record'), image('Main'), image('Other')]
    const refs = media.map(({handle}) => ({ref: handle}))
    refs[1].attribute_list = [{type: 'Main picture', value: '1', private: true}]
    expect(mainPictureIndex(refs, media)).toBe(1)
    const hidden = {handles: [], checksums: ['Main']}
    expect(mainPictureIndex(refs, media, hidden)).toBe(2)
  })
})

describe('the gallery', () => {
  const media = [image('a', 'same'), image('b', 'other'), image('c', 'same')]
  const mediaRef = [
    {ref: 'a', citation_list: ['c1'], note_list: [], attribute_list: []},
    {ref: 'b', citation_list: [], note_list: [], attribute_list: []},
    {ref: 'c', citation_list: ['c2'], note_list: [], attribute_list: []},
  ]

  it('groups links to one file', () => {
    expect(distinctPictures(media)).toEqual([
      {index: 0, all: [0, 2]},
      {index: 1, all: [1]},
    ])
    expect(distinctPictures([{handle: 'x'}, {handle: 'y'}])).toHaveLength(2)
  })

  it('shows one copy, with what all links say, and every link in edit mode', async () => {
    const gallery = mount('grampsjs-gallery', {
      media,
      mediaRef,
      appState: {...appState, apiGet: async () => ({data: {}})},
    })
    await gallery.updateComplete
    const tiles = () => gallery.renderRoot.querySelectorAll('.tile').length
    expect(tiles()).toBe(2)
    expect(gallery._mergedRef([0, 2]).citation_list).toEqual(['c1', 'c2'])
    gallery._lightboxSelected = 0
    gallery._handleRight({detail: {id: 'gallery-lightbox'}})
    expect(gallery._lightboxSelected).toBe(1)
    gallery._handleRight({detail: {id: 'gallery-lightbox'}})
    expect(gallery._lightboxSelected).toBe(1)
    gallery._handleLeft({detail: {id: 'gallery-lightbox'}})
    expect(gallery._lightboxSelected).toBe(0)
    gallery.edit = true
    gallery.appState = {...gallery.appState, permissions: {canEdit: true}}
    await gallery.updateComplete
    expect(tiles()).toBe(3)
  })
})
