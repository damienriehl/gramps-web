import {afterEach, expect, test, vi} from 'vitest'
import '../../src/components/GrampsjsPhotoActions.js'
import '../../src/components/GrampsjsGallery.js'
import '../../src/views/GrampsjsViewMedia.js'
import '../../src/views/GrampsjsViewSearch.js'
import '../../src/views/GrampsjsViewMediaObjects.js'
import '../../src/components/GrampsjsWhatsNew.js'
import {reviewCard} from '../../src/reviewCard.js'
import {treeNews, photoNews} from '../../src/treeNews.js'
import {loadHiddenPhotos, visibleResults} from '../../src/photoVisibility.js'
import {purgeHiddenMedia} from '../../src/mediaCache.js'
import {appState, mount, reply} from './companionFixtures.js'
import '../../src/components/GrampsjsMemberHome.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import '../../src/views/GrampsjsViewHelp.js'
import '../../src/views/GrampsjsViewReview.js'
import {render} from 'lit'

const photo = {
  id: 2,
  handle: 'M1',
  state: 'shown',
  author: {display_name: 'Ada Finch'},
  added_at: '2026-12-24T14:00:00Z',
  people: [
    {
      link_id: 9,
      handle: 'P1',
      name: 'Iris Finch',
      state: 'shown',
      actions: ['accept', 'close'],
    },
  ],
}
const down = {
  version: 4,
  preview: 'data:image/jpeg;base64,AA==',
  objections: [{display_name: 'Ash Finch'}, {display_name: 'Iris Finch'}],
}
const translate = (s, name) => s.replace('%s', name)
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

test.each([
  ['take_back', 'Take back my photo'],
  ['take_down', 'Please take this picture of me down'],
  ['remove', 'Remove this photo'],
  ['report', 'Something’s wrong with this photo'],
])('only offers the permitted action %s', async (action, label) => {
  const fetch = vi.fn(() => reply({photo, actions: [action], down: null}))
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-photo-actions', {handle: 'M1'})
  const root = panel.renderRoot
  await vi.waitFor(() =>
    expect(
      root.querySelector('grampsjs-companion-photo-report')?.renderRoot
        .textContent ?? root.textContent
    ).toContain(label)
  )
  expect(root.querySelectorAll('[data-action]')).toHaveLength(1)
  if (action === 'report') return
  root.querySelector('[data-action]').click()
  await panel.updateComplete
  expect(fetch).toHaveBeenCalledOnce()
  expect(root.querySelector('dialog').textContent).toContain('photo')
  root.querySelector('[data-confirm]').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(fetch.mock.calls[1][0]).toBe('/companion/api/photos/media/M1/removal')
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({action})
  expect(fetch.mock.calls[1][1].headers['Idempotency-Key']).toBeTruthy()
})

test('shows a sentence for a removed picture without a broken image', async () => {
  vi.stubGlobal('fetch', () => reply({photo: null, actions: [], down: {}}))
  const panel = mount('grampsjs-photo-actions', {handle: 'M1'})
  await vi.waitFor(() =>
    expect(panel.renderRoot.textContent).toContain(
      'This photo has been taken down.'
    )
  )
  expect(panel.renderRoot.querySelector('img')).toBeNull()
})

test('review uses the exact link, the saved preview and the current objection version', async () => {
  const suggestion = {
    id: 'photo-9',
    type: 'photo',
    photo: {...photo, people: [{link_id: 1, name: 'Will'}, ...photo.people]},
  }
  expect(reviewCard(suggestion, translate).question).toBe(
    'Is this a photo of Iris Finch?'
  )
  const fetch = vi.fn(() => reply(photo))
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-photo-actions', {item: suggestion})
  await panel.updateComplete
  expect(panel.renderRoot.textContent).toContain('Not this person')
  panel.renderRoot.querySelector('[data-action=accept]').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  expect(fetch.mock.calls[0][0]).toBe(
    '/companion/api/photos/2/people/P1/accept'
  )
  panel.item = {
    id: 'photo-down-1',
    type: 'photo_down',
    photo,
    down,
    actions: ['restore'],
  }
  await panel.updateComplete
  expect(panel.renderRoot.querySelector('img').src).toBe(down.preview)
  expect(panel.renderRoot.textContent).toContain('Ash Finch')
  expect(panel.renderRoot.textContent).toContain('Iris Finch')
  panel.renderRoot.querySelector('[data-action=restore]').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({version: 4})
  expect(fetch.mock.calls[1][0]).toBe('/companion/api/photos/media/M1/restore')
})

test('the queue shows each suggestion and saved preview beside one question', () => {
  const view = document.createElement('grampsjs-view-review')
  view.appState = appState
  const host = document.createElement('div')
  const item = {id: 'photo-9', type: 'photo', photo}
  render(view._renderRow(item), host)
  expect(host.querySelector('img').src).toContain('/media/M1/')
  expect(host.querySelectorAll('strong')).toHaveLength(1)
  expect(host.textContent).toContain('Is this a photo of Iris Finch?')
  render(
    view._renderRow({
      id: 'photo-down-1',
      type: 'photo_down',
      handle: 'M9',
      photo: null,
      down,
    }),
    host
  )
  expect(host.querySelector('img').src).toBe(down.preview)
  expect(host.textContent).toContain('Should this photo stay down?')
})

test('home and activity use the relative once and preserve imports', () => {
  const media = handle => ({
    obj_class: 'Media',
    trans_type: 0,
    obj_handle: handle,
  })
  const raw = {
    user: {name: 'companion-service'},
    changes: [media('M1')],
    timestamp: Date.parse(photo.added_at) / 1000,
  }
  const imported = {changes: [media('M3')], timestamp: raw.timestamp - 100}
  const photos = [
    photo,
    photo,
    {...photo, id: 3, handle: 'M2', state: 'suggested'},
  ]
  const hidden = {handles: ['M2'], checksums: []}
  const news = treeNews(
    [raw, raw, {...raw, changes: [media('M2')]}, imported],
    {photos, hidden}
  )
  expect(news.map(row => row.author.name)).toEqual(['Ada Finch', undefined])
  expect(news[0].photo).toEqual(photo)
  expect(photoNews(photos, hidden)).toHaveLength(1)
  expect(treeNews([raw, imported])).toHaveLength(2)
})

test('filters managed history even when the companion lookup fails or the photo is older than recent', () => {
  const hidden = {handles: [], checksums: [], managed: ['M1']}
  const history = [0, 1, 2].map(type => ({
    changes: [{obj_class: 'Media', obj_handle: 'M1', trans_type: type}],
    timestamp: 10,
  }))
  expect(treeNews(history, {hidden})).toEqual([])
  expect(treeNews(history, {hidden, photos: [photo]})).toEqual(
    photoNews([photo])
  )
})

test('restores a legacy case by its own handle and shows the media description', async () => {
  const item = {
    type: 'photo_down',
    id: 'photo-down-2',
    handle: 'M9',
    photo: null,
    down,
    actions: ['restore'],
  }
  const apiGet = vi.fn(async () => ({
    data: {handle: 'M9', desc: 'Garden party'},
  }))
  const fetch = vi.fn(() => reply({...item, down: null}))
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-photo-actions', {
    item,
    appState: {...appState, apiGet},
  })
  await vi.waitFor(() =>
    expect(panel.renderRoot.textContent).toContain('Garden party')
  )
  expect(panel.renderRoot.querySelector('img').src).toBe(down.preview)
  panel.renderRoot.querySelector('[data-action=restore]').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  expect(fetch.mock.calls[0][0]).toBe('/companion/api/photos/media/M9/restore')
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({version: 4})
})

test('a missing or failing hidden route keeps the old behavior', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementationOnce(() => reply({}, 404))
      .mockRejectedValueOnce(new Error('offline'))
  )
  expect(await loadHiddenPhotos(appState.auth)).toBeNull()
  expect(await loadHiddenPhotos(appState.auth)).toBeNull()
})

test('a 304 retains the last hidden list for this reader', async () => {
  const previous = {handles: ['M1'], checksums: ['old'], etag: '"v1"'}
  const fetch = vi.fn(() => new Response(null, {status: 304}))
  vi.stubGlobal('fetch', fetch)
  expect(await loadHiddenPhotos(appState.auth, previous)).toBe(previous)
  expect(fetch.mock.calls[0][1].headers['If-None-Match']).toBe('"v1"')
})

test('a failed refresh keeps the last known hidden photos and managed history', async () => {
  const previous = {handles: ['M1'], checksums: ['old'], managed: ['M2']}
  vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('offline')))
  expect(await loadHiddenPhotos(appState.auth, previous)).toBe(previous)
})

test('an older server keeps its existing help and media report', async () => {
  const state = {...appState, hiddenPhotos: null}
  const view = mount('grampsjs-view-help', {active: true, appState: state})
  await view.updateComplete
  expect(view.renderRoot.textContent).not.toContain('Add a photo')
  vi.stubGlobal('fetch', () => reply({}, 404))
  const panel = mount('grampsjs-photo-actions', {handle: 'M1', appState: state})
  await vi.waitFor(() =>
    expect(
      panel.renderRoot.querySelector('grampsjs-companion-photo-report')
    ).toBeTruthy()
  )
  expect(panel.renderRoot.querySelector('[data-action]')).toBeNull()
})

test('a legacy media action uses the handle from the response even without a photo', async () => {
  const fetch = vi.fn(() =>
    reply({photo: null, handle: 'M9', actions: ['remove'], down: null})
  )
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-photo-actions', {handle: 'M1'})
  await vi.waitFor(() =>
    expect(panel.renderRoot.querySelector('[data-action=remove]')).toBeTruthy()
  )
  panel.renderRoot.querySelector('[data-action=remove]').click()
  await panel.updateComplete
  panel.renderRoot.querySelector('[data-confirm]').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(fetch.mock.calls[1][0]).toBe('/companion/api/photos/media/M9/removal')
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({action: 'remove'})
})

test('one session shares a hidden read and a guest starts none', async () => {
  const fetch = vi.fn(() =>
    reply({handles: [], checksums: [], managed: ['M1']})
  )
  vi.stubGlobal('fetch', fetch)
  const session = {}
  const root = {
    _photoSession: session,
    appState: {...appState, auth: {...appState.auth, session}},
    _updateAppState: vi.fn(),
    _refreshHiddenPhotos: GrampsJs.prototype._refreshHiddenPhotos,
  }
  await Promise.all([root._refreshHiddenPhotos(), root._refreshHiddenPhotos()])
  expect(fetch).toHaveBeenCalledOnce()
  expect(root._updateAppState).toHaveBeenCalledOnce()
  root.appState.permissions = {canViewPrivate: false}
  await root._refreshHiddenPhotos()
  expect(fetch).toHaveBeenCalledOnce()
})

test('a guest never loads media actions or recent photos even with a stale list', async () => {
  const fetch = vi.fn(() => reply({joins: [], stories: []}))
  vi.stubGlobal('fetch', fetch)
  const state = {
    ...appState,
    permissions: {canEdit: true, canViewPrivate: false},
    hiddenPhotos: {handles: [], checksums: [], managed: ['M1']},
    apiGet: async () => ({data: []}),
  }
  const feed = mount('grampsjs-whats-new', {appState: state})
  const panel = mount('grampsjs-photo-actions', {handle: 'M1', appState: state})
  await vi.waitFor(() => expect(feed._loading).toBe(false))
  expect(fetch.mock.calls.filter(([url]) => url.includes('/photos'))).toEqual(
    []
  )
  expect(
    panel.renderRoot.querySelector('grampsjs-companion-photo-report')
  ).toBeNull()
})

test('a failed media refresh keeps a known take-down visible', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() =>
      reply({photo: null, handle: 'M1', actions: [], down: {}})
    )
    .mockRejectedValueOnce(new Error('offline'))
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-photo-actions', {handle: 'M1'})
  await vi.waitFor(() =>
    expect(panel.renderRoot.textContent).toContain('taken down')
  )
  await panel._load()
  await panel.updateComplete
  expect(panel.renderRoot.textContent).toContain('taken down')
  expect(
    panel.renderRoot.querySelector('grampsjs-companion-photo-report')
  ).toBeNull()
})

test('a known take-down has one message on the media page', async () => {
  vi.stubGlobal('fetch', () =>
    reply({photo: null, handle: 'M1', actions: [], down: {}})
  )
  const view = document.createElement('grampsjs-view-media')
  view.appState = {...appState, hiddenPhotos: {handles: ['M1'], checksums: []}}
  view._data = {handle: 'M1', mime: 'image/jpeg'}
  const host = document.createElement('div')
  document.body.append(host)
  render(view.renderElement(), host)
  const panel = host.querySelector('grampsjs-photo-actions')
  await vi.waitFor(() => expect(panel._media).toBeTruthy())
  expect(host.textContent + panel.renderRoot.textContent).not.toContain(
    'This photo has been taken down.'
  )
  expect(host.textContent).toContain('This photo is no longer available.')
})

test('a suggestion announces the outcome once and does not vote again on a refresh', async () => {
  const suggestion = {
    ...photo,
    people: [{...photo.people[0], actions: ['agree'], state: 'suggested'}],
  }
  const fetch = vi.fn(() => reply(photo))
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-photo-actions', {person: 'P1', suggestion})
  await panel.updateComplete
  panel.renderRoot.querySelector('[data-action=agree]').click()
  await vi.waitFor(() =>
    expect(panel.renderRoot.querySelector('[role=status]')).toBeTruthy()
  )
  expect(panel.renderRoot.querySelector('[role=status]').textContent).toContain(
    'On the page now'
  )
  expect(panel.renderRoot.querySelectorAll('[role=status]')).toHaveLength(1)
  expect(fetch).toHaveBeenCalledOnce()
})

test('a failed recent read leaves ordinary history usable and a malformed photo cannot break the feed', async () => {
  const state = {
    ...appState,
    permissions: {canEdit: true, canViewPrivate: true},
    hiddenPhotos: {handles: [], checksums: [], managed: ['M1']},
    apiGet: async () => ({
      data: [
        {
          id: 1,
          timestamp: 10,
          changes: [
            {
              obj_class: 'Media',
              trans_type: 0,
              obj_handle: 'M2',
              new_data: {mime: 'image/jpeg'},
            },
          ],
        },
      ],
    }),
  }
  vi.stubGlobal('fetch', url =>
    url.endsWith('/photos/recent')
      ? reply({photos: [{state: 'shown', handle: 'M1'}]})
      : reply({joins: [], stories: []})
  )
  const feed = mount('grampsjs-whats-new', {appState: state})
  await vi.waitFor(() => expect(feed.renderRoot.textContent).toContain('Photo'))
  expect(feed.renderRoot.querySelector('li.photo')).toBeNull()
  expect(photoNews([null, photo])).toHaveLength(1)
})

test('member news resolves only managed media, even with no service name in history', async () => {
  const fetch = vi.fn(() => reply({handle: 'M1', photo, down: null}))
  vi.stubGlobal('fetch', fetch)
  const home = document.createElement('grampsjs-member-home')
  home.appState = {
    ...appState,
    hiddenPhotos: {handles: [], checksums: [], managed: ['M1']},
  }
  home._people = async () => []
  const changes = ['M1', 'M3'].map(handle => ({
    obj_class: 'Media',
    obj_handle: handle,
    trans_type: 0,
  }))
  const {data} = await home._readNews(async () => ({
    data: [{changes, timestamp: 1}],
    total_count: 1,
  }))
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/photos/media/M1',
  ])
  expect(data.news[0].author.name).toBe('Ada Finch')
  expect(data.news[1].count).toBe(1)
})

test('member news still finds the finished photo if only its later edit is in history', async () => {
  const fetch = vi.fn(() => reply({handle: 'M1', photo, down: null}))
  vi.stubGlobal('fetch', fetch)
  const home = document.createElement('grampsjs-member-home')
  home.appState = {
    ...appState,
    hiddenPhotos: {handles: [], checksums: [], managed: ['M1']},
  }
  home._people = async () => []
  const changes = [{obj_class: 'Media', trans_type: 1, obj_handle: 'M1'}]
  const {data} = await home._readNews(async () => ({
    data: [{changes, timestamp: 1}],
    total_count: 1,
  }))
  expect(data.news).toEqual(photoNews([photo]))
  expect(fetch).toHaveBeenCalledOnce()
})

test('purges old thumbnails, crops and tiles by handle or checksum only', async () => {
  const urls = [
    '/api/media/M1/thumbnail/100',
    '/api/media/M1/cropped/1/2/3/4/thumbnail/100',
    '/api/media/M2/tile/1/2/3?checksum=old',
    '/api/media/M3/thumbnail/100',
  ]
  const keys = urls.map(url => new Request('https://example.test' + url))
  const cache = {keys: async () => keys, delete: vi.fn()}
  await purgeHiddenMedia(cache, {handles: ['M1'], checksums: ['old']})
  expect(cache.delete.mock.calls.map(([req]) => req)).toEqual(keys.slice(0, 3))
})

test('hides handles and aliases in galleries, lists and search without shifting the linked crop', async () => {
  const hiddenPhotos = {handles: ['M1'], checksums: ['old']}
  const media = [
    {handle: 'M1'},
    {handle: 'M2', checksum: 'old'},
    {handle: 'M3', mime: 'image/jpeg'},
  ]
  const state = {...appState, hiddenPhotos, apiGet: async () => ({data: {}})}
  const gallery = mount('grampsjs-gallery', {
    media,
    mediaRef: media.map(({handle}) => ({ref: handle})),
    appState: state,
  })
  await gallery.updateComplete
  expect(gallery._pictures).toEqual([{index: 2, all: [2]}])
  expect(gallery.renderRoot.querySelector('.tile grampsjs-img').handle).toBe(
    'M3'
  )
  const list = document.createElement('grampsjs-view-media-objects')
  list.appState = state
  expect(list._visibleRows({data: media, total_count: 3}).data).toEqual([
    media[2],
  ])
  const search = {
    data: media.map(object => ({object_type: 'media', object})),
    total_count: 3,
  }
  expect(visibleResults(search, hiddenPhotos).data).toEqual([search.data[2]])
  expect(visibleResults(search, null)).toBe(search)
})

test('an open lightbox drops the image when another window takes it down', async () => {
  const data = {
    handle: 'M1',
    mime: 'image/jpeg',
    gramps_id: 'O1',
    checksum: 'old',
  }
  const state = {...appState, apiGet: async () => ({data})}
  vi.stubGlobal('fetch', () =>
    reply({photo, actions: ['take_back'], down: null})
  )
  const view = mount('grampsjs-view-media-lightbox', {
    appState: state,
    active: true,
    handle: 'M1',
  })
  await vi.waitFor(() =>
    expect(view.renderRoot.querySelector('grampsjs-img')).toBeTruthy()
  )
  view.open()
  await view.updateComplete
  expect(view.renderRoot.querySelector('grampsjs-photo-actions')).toBeTruthy()
  view.appState = {
    ...state,
    hiddenPhotos: {handles: ['M1'], checksums: ['old']},
  }
  await view.updateComplete
  expect(view.renderRoot.querySelector('grampsjs-img')).toBeNull()
  expect(view.renderRoot.textContent).toContain(
    'This photo has been taken down.'
  )
})

test('keeps a case down and replaces a stale preview with all the objections', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() =>
      reply(
        {
          code: 'case_changed',
          down: {
            ...down,
            version: 5,
            objections: [...down.objections, {display_name: 'Rae Finch'}],
          },
        },
        409
      )
    )
    .mockImplementation(() => reply({photo, down, actions: []}))
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-photo-actions', {
    item: {
      id: 'photo-down-1',
      type: 'photo_down',
      photo,
      down,
      actions: ['restore'],
    },
  })
  await panel.updateComplete
  panel.renderRoot.querySelector('[data-action=restore]').click()
  await vi.waitFor(() =>
    expect(panel.renderRoot.textContent).toContain('Rae Finch')
  )
  expect(panel.renderRoot.textContent).toContain(
    'Somebody else asked for this too. Please look again.'
  )
  panel.renderRoot.querySelector('[data-action=keep]').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({kept_down: true})
})

test('shows capacity and one finished photo with the relative and Remove for admins', async () => {
  const hiddenPhotos = {handles: ['M2'], checksums: []}
  const state = {
    ...appState,
    hiddenPhotos,
    permissions: {canEdit: true, canViewPrivate: true},
    apiGet: async () => ({data: []}),
  }
  vi.stubGlobal('fetch', url => {
    if (url.endsWith('/photos/recent'))
      return reply({
        photos: [photo, photo, {...photo, handle: 'M2', state: 'suggested'}],
        room: {
          used_bytes: 600000000,
          total_bytes: 750000000,
          notice: true,
          accepting: true,
        },
      })
    if (url.endsWith('/photos/media/M1'))
      return reply({photo, actions: ['remove'], down: null})
    return reply({joins: [], stories: []})
  })
  const feed = mount('grampsjs-whats-new', {appState: state})
  await vi.waitFor(() =>
    expect(feed.renderRoot.querySelector('li.photo')).toBeTruthy()
  )
  expect(feed.renderRoot.textContent).toContain('600 of 750 MB')
  expect(feed.renderRoot.textContent).toContain('80%')
  expect(feed.renderRoot.textContent).toContain(
    'Ada Finch added a photo of Iris Finch.'
  )
  expect(feed.renderRoot.querySelectorAll('li.photo')).toHaveLength(1)
  const actions = feed.renderRoot.querySelector('grampsjs-photo-actions')
  await vi.waitFor(() =>
    expect(actions.renderRoot.textContent).toContain('Remove')
  )
})
