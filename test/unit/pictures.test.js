import {afterEach, describe, expect, it, vi} from 'vitest'
import '../../src/components/GrampsjsGallery.js'
import '../../src/views/GrampsjsViewSearch.js'
import {getImageUrl} from '../../src/charts/util.js'
import {fireEvent} from '../../src/util.js'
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

  it('uses the saved thumbnail region in the chart and refreshes a previous search', async () => {
    const first = {ref: 'synthetic-photo', rect: [6, 24, 97, 78]}
    const last = {...first, rect: [12, 26, 92, 74]}
    const result = ref => ({
      total_count: '1',
      data: [
        {
          object_type: 'person',
          object: {
            gramps_id: 'I1',
            handle: 'P1',
            profile: {},
            media_list: [ref],
          },
        },
      ],
    })
    const apiGet = vi
      .fn()
      .mockResolvedValueOnce(result(first))
      .mockResolvedValue(result(last))
    const view = mount('grampsjs-view-search', {
      appState: {...appState, apiGet},
      active: true,
    })
    await view.updateComplete
    fireEvent(window, 'search:query', {query: 'Rowan Vale'})
    const avatar = () =>
      view.renderRoot
        .querySelector('grampsjs-search-result-list')
        .renderRoot.querySelector('grampsjs-img')
    await vi.waitFor(() => expect(avatar()?.rect).toEqual(first.rect))
    fireEvent(view, 'photo:updated')
    await vi.waitFor(() => expect(avatar()?.rect).toEqual(last.rect))
    expect(getImageUrl({media_list: [last]}, 100)).toContain(
      '/synthetic-photo/cropped/12/26/92/74/thumbnail/100'
    )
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

  it('shows a companion-cropped main picture whole in the gallery', async () => {
    const rect = [6, 24, 97, 78]
    const gallery = mount('grampsjs-gallery', {
      media,
      mediaRef: [
        {
          ...mediaRef[0],
          rect,
          attribute_list: [
            {type: 'Companion main picture crop', private: true},
          ],
        },
        {...mediaRef[1], rect},
        mediaRef[2],
      ],
      linkedTo: 'people',
      linkedHandle: 'P1',
      appState: {...appState, apiGet: async () => ({data: {}})},
    })
    await gallery.updateComplete
    const [managed, legacy] =
      gallery.renderRoot.querySelectorAll('.tile grampsjs-img')
    expect(managed.rect).toEqual([])
    expect(managed.square).toBe(false)
    expect(managed.hasAttribute('contain')).toBe(true)
    expect(legacy.rect).toEqual(rect)
  })

  it('opens a photo from a keyboard-focusable gallery tile', async () => {
    const gallery = mount('grampsjs-gallery', {
      media,
      mediaRef,
      linkedTo: 'people',
      linkedHandle: 'P1',
      appState: {...appState, apiGet: async () => ({data: {}})},
    })
    await gallery.updateComplete
    const tile = gallery.renderRoot.querySelector(
      '.tile button[aria-label="b"]'
    )
    expect(tile).toBeTruthy()
    tile.focus()
    expect(gallery.renderRoot.activeElement).toBe(tile)
    tile.click()
    await gallery.updateComplete
    const lightbox = gallery.renderRoot.querySelector('#gallery-lightbox-view')
    expect(lightbox.handle).toBe('b')
    expect(lightbox.renderRoot.querySelector('grampsjs-lightbox').open).toBe(
      true
    )
  })

  it('keeps the selected photo open after its promotion reorders the gallery', async () => {
    const gallery = mount('grampsjs-gallery', {
      media,
      mediaRef,
      linkedTo: 'people',
      linkedHandle: 'P1',
      appState: {...appState, apiGet: async () => ({data: {}})},
    })
    await gallery.updateComplete
    gallery._handleClick(1)
    await gallery.updateComplete
    gallery.media = [media[1], media[0], media[2]]
    gallery.mediaRef = [mediaRef[1], mediaRef[0], mediaRef[2]]
    await gallery.updateComplete
    expect(
      gallery.renderRoot.querySelector('#gallery-lightbox-view').handle
    ).toBe('b')
  })

  it('keeps photo actions on the same scrollable toolbar row as other lightbox controls', async () => {
    const view = mount('grampsjs-view-media-lightbox', {
      active: true,
      appState: {...appState, apiGet: async () => ({data: {}})},
    })
    await view.updateComplete
    view.open()
    await view.updateComplete
    const toolbar = view.renderRoot.querySelector('[slot=button]')
    expect(getComputedStyle(toolbar).display).toBe('flex')
    expect(getComputedStyle(toolbar).flexShrink).toBe('0')
  })
})
