import {afterEach, expect, test, vi} from 'vitest'
import '../../src/components/GrampsjsPhotoActions.js'
import '../../src/components/GrampsjsGallery.js'
import '../../src/views/GrampsjsViewMedia.js'
import '../../src/views/GrampsjsViewSearch.js'
import '../../src/views/GrampsjsViewMediaObjects.js'
import '../../src/views/GrampsjsViewRecentlyChanged.js'
import '../../src/components/GrampsjsWhatsNew.js'
import {reviewCard} from '../../src/reviewCard.js'
import {treeNews, photoNews, visibleHistory} from '../../src/treeNews.js'
import {loadHiddenPhotos, visibleResults} from '../../src/photoVisibility.js'
import {purgeHiddenMedia} from '../../src/mediaCache.js'
import {appState, mount, reply} from './companionFixtures.js'
import '../../src/components/GrampsjsMemberHome.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import {apiGet, clearReadingBlock, readingStatusPath} from '../../src/api.js'
import '../../src/views/GrampsjsViewHelp.js'
import '../../src/views/GrampsjsViewReview.js'
import {render} from 'lit'
import english from '../../lang/en.json'
import '../../src/components/GrampsjsRelationshipChart.js'
import {GrampsjsViewMap} from '../../src/views/GrampsjsViewMap.js'

const photo = {
  id: 2,
  handle: 'M1',
  state: 'shown',
  author: {display_name: 'Ada Finch'},
  added_at: '2026-12-24T14:00:00Z',
  people: [
    {
      link_id: 9,
      revision: 1,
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
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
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

test.each(['take_back', 'remove'])(
  'explains a retained reference for %s and leaves the photo and action visible',
  async action => {
    const message =
      "This photo is still linked to this person in the family tree, so we couldn't remove it here. Ask a family admin."
    const data = {handle: 'M1', mime: 'image/jpeg', gramps_id: 'O1'}
    const fetch = vi.fn((url, init) =>
      init?.method === 'POST'
        ? reply({code: 'reference_kept', message: 'Server refusal text.'}, 409)
        : reply({photo, actions: [action], down: null})
    )
    vi.stubGlobal('fetch', fetch)
    const view = mount('grampsjs-view-media-lightbox', {
      appState: {...appState, apiGet: async () => ({data})},
      active: true,
      handle: 'M1',
    })
    await vi.waitFor(() =>
      expect(view.renderRoot.querySelector('grampsjs-img')).toBeTruthy()
    )
    view.open()
    await view.updateComplete
    const panel = view.renderRoot.querySelector('grampsjs-photo-actions')
    const root = panel.renderRoot
    const answered = vi.fn()
    panel.addEventListener('photo:answered', answered)
    const button = () => root.querySelector(`[data-action=${action}]`)
    await vi.waitFor(() =>
      expect(root.querySelector('[data-action=actions]')).toBeTruthy()
    )
    root.querySelector('[data-action=actions]').click()
    await panel.updateComplete
    button().click()
    await panel.updateComplete
    root.querySelector('[data-confirm]').click()
    const dialog = root.querySelector('dialog')
    await vi.waitFor(() =>
      expect(dialog.querySelector('[role=alert]')?.textContent.trim()).toBe(
        message
      )
    )
    expect(answered).not.toHaveBeenCalled()
    expect(view.renderRoot.querySelector('grampsjs-img')).toBeTruthy()
    dialog.querySelector('md-text-button').click()
    await panel.updateComplete
    root.querySelector('[data-action=actions]').click()
    await panel.updateComplete
    expect(button()).toBeTruthy()
    expect(english[message]).toBe(message)
  }
)

const stillLinkedMessage =
  'Your tag is gone, but the photo is still linked in the family tree. Ask a family admin if it should come down.'
const askAdminLabel = 'Ask an admin to take this down'
const askAdminConfirmation =
  'An admin will look at your request. The photo stays up until then.'
const photoStillVisible =
  'An admin will review your request. The photo is still visible.'

test.each([
  {page: 'media page', outcome: {}, message: 'Done'},
  {
    page: 'media page',
    outcome: {result: 'still_linked'},
    message: stillLinkedMessage,
  },
  {
    page: 'person gallery',
    outcome: {result: 'still_linked'},
    message: stillLinkedMessage,
  },
  {
    page: 'media page',
    action: 'take_down',
    outcome: {down: null},
    message: photoStillVisible,
  },
  {
    page: 'person gallery',
    action: 'take_down',
    outcome: {},
    message: photoStillVisible,
  },
])(
  'reports "$message" after a photo action on the $page',
  async ({page, action: removal = 'take_back', outcome, message}) => {
    const gallery = page === 'person gallery'
    const asksAdmin = removal === 'take_down'
    const data = {
      handle: 'M1',
      mime: 'image/jpeg',
      gramps_id: 'O1',
      backlinks: {},
    }
    const after = {
      handle: 'M1',
      photo: {...photo, people: []},
      actions: [],
    }
    let submitted = false
    const fetch = vi.fn((url, init) => {
      if (init?.method === 'POST') {
        expect(url).toBe('/companion/api/photos/media/M1/removal')
        expect(JSON.parse(init.body)).toEqual({action: removal})
        submitted = true
        return reply({...after, ...outcome})
      }
      return reply(
        submitted
          ? after
          : {...after, photo, actions: [removal], take_down_asks: asksAdmin}
      )
    })
    vi.stubGlobal('fetch', fetch)
    const state = {
      ...appState,
      apiGet: async url => ({
        data: url.startsWith('/api/media/?') ? [data] : data,
      }),
    }
    const view = gallery
      ? mount('grampsjs-gallery', {
          media: [data],
          mediaRef: [{ref: 'M1'}],
          linkedTo: 'people',
          linkedHandle: 'P1',
          appState: state,
        })
      : mount('grampsjs-view-media', {
          active: true,
          grampsId: 'O1',
          appState: state,
        })
    const surface = () =>
      view.renderRoot.querySelector(
        gallery ? 'grampsjs-view-media-lightbox' : 'grampsjs-media-object'
      )
    if (gallery) {
      await view.updateComplete
      view.renderRoot.querySelector('.open-photo').click()
    }
    const panel = () =>
      surface()?.renderRoot.querySelector('grampsjs-photo-actions')
    const action = name =>
      panel()?.renderRoot.querySelector(`[data-action=${name}]`)
    if (gallery) {
      await vi.waitFor(() => expect(action('actions')).toBeTruthy())
      action('actions').click()
    }
    await vi.waitFor(() => expect(action(removal)).toBeTruthy())
    if (asksAdmin)
      expect(action(removal).textContent.trim()).toBe(askAdminLabel)
    action(removal).click()
    await panel().updateComplete
    const dialog = panel().renderRoot.querySelector('dialog')
    const confirm = dialog.querySelector('[data-confirm]')
    if (asksAdmin) {
      expect(confirm.textContent.trim()).toBe(askAdminLabel)
      expect(dialog.querySelector('p').textContent.trim()).toBe(
        askAdminConfirmation
      )
      expect(english[askAdminLabel]).toBe(askAdminLabel)
      expect(english[askAdminConfirmation]).toBe(askAdminConfirmation)
    }
    confirm.click()

    await vi.waitFor(() => expect(submitted).toBe(true))
    const refreshedState = {
      ...state,
      hiddenPhotos: {handles: [], checksums: []},
    }
    view.appState = refreshedState
    await vi.waitFor(() =>
      expect(
        fetch.mock.calls.filter(
          ([url, init]) =>
            url === '/companion/api/photos/media/M1' && init.method === 'GET'
        ).length
      ).toBeGreaterThan(1)
    )
    const status = () => panel().renderRoot.querySelector('[role=status]')
    await vi.waitFor(() => expect(status()?.textContent.trim()).toBe(message))
    expect(surface().renderRoot.querySelector('grampsjs-img')).toBeTruthy()
    expect(action(gallery ? 'actions' : removal)).toBeNull()
    expect(panel().renderRoot.querySelector('dialog').open).toBe(false)
    if (outcome.result) {
      expect(panel().renderRoot.activeElement).toBe(status())
      expect(english[stillLinkedMessage]).toBe(stillLinkedMessage)
    }
  }
)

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

test.each([undefined, false])(
  'keeps the original take-down copy when take_down_asks is %s',
  async takeDownAsks => {
    vi.stubGlobal('fetch', () =>
      reply({
        handle: 'M1',
        photo,
        actions: ['take_down', 'report'],
        take_down_asks: takeDownAsks,
        down: null,
      })
    )
    const panel = mount('grampsjs-photo-actions', {handle: 'M1'})
    const root = panel.renderRoot
    const button = () => root.querySelector('[data-action=take_down]')
    const label = 'Please take this picture of me down'
    await vi.waitFor(() => expect(button()?.textContent.trim()).toBe(label))
    button().click()
    await panel.updateComplete
    const dialog = root.querySelector('dialog')
    const confirm = dialog.querySelector('[data-confirm]')
    expect(confirm.textContent.trim()).toBe(label)
    expect(dialog.querySelector('p').textContent.trim()).toBe(
      'An admin will review your request. The photo may be taken down right away.'
    )
    confirm.click()
    await vi.waitFor(() =>
      expect(root.querySelector('[role=status]')?.textContent.trim()).toBe(
        photoStillVisible
      )
    )
  }
)

test.each(['accept', 'close', 'take_back_agreement'])(
  'review sends the exact link for %s',
  async action => {
    const link = {...photo.people[0], actions: [action]}
    const suggestion = {
      id: 'photo-9',
      type: 'photo',
      photo: {...photo, people: [{...link, link_id: 1, name: 'Will'}, link]},
    }
    expect(reviewCard(suggestion, translate).question).toBe(
      'Is this a photo of Iris Finch?'
    )
    const fetch = vi.fn(() => reply(photo))
    vi.stubGlobal('fetch', fetch)
    const panel = mount('grampsjs-photo-actions', {item: suggestion})
    await panel.updateComplete
    panel.renderRoot.querySelector(`[data-action=${action}]`).click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    expect(fetch.mock.calls[0][0]).toBe(
      `/companion/api/photos/2/people/P1/${action.replaceAll('_', '-')}`
    )
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({link_id: 9})
  }
)

test.each([
  ['Ada Finch', 'At the lake', ['Ajoutée par Ada Finch', 'At the lake']],
  ['Ada Finch', '', ['Ajoutée par Ada Finch']],
  ['', 'At the lake', ['At the lake']],
  [undefined, undefined, []],
])(
  'review renders the author %s and description %s separately',
  async (displayName, description, paragraphs) => {
    const panel = mount('grampsjs-photo-actions', {
      appState: {
        ...appState,
        i18n: {lang: 'fr', strings: {'Added by %s': 'Ajoutée par %s'}},
      },
      item: {
        id: 'photo-9',
        type: 'photo',
        photo: {...photo, author: {display_name: displayName}, description},
      },
    })
    await panel.updateComplete
    expect(
      [...panel.renderRoot.querySelectorAll('p')].map(p => p.textContent.trim())
    ).toEqual(paragraphs)
  }
)

test('has a translatable photo byline', () => {
  expect(english['Added by %s']).toBe('Added by %s')
  expect(english['Taken down by %s']).toBe('Taken down by %s')
})

test('review restores with the saved preview and the current objection version', async () => {
  const item = {
    id: 'photo-down-1',
    type: 'photo_down',
    photo,
    down: {
      ...down,
      objections: [
        {...down.objections[0], note: 'Please keep it down.'},
        down.objections[1],
      ],
    },
    actions: ['restore'],
  }
  const fetch = vi.fn(() => reply({photo, down: null, actions: []}))
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-photo-actions', {item})
  await panel.updateComplete
  expect(panel.renderRoot.querySelector('img').src).toBe(down.preview)
  expect(
    [...panel.renderRoot.querySelectorAll('p')].map(p => p.textContent.trim())
  ).toEqual([
    'Taken down by Ash Finch',
    'Please keep it down.',
    'Taken down by Iris Finch',
  ])
  panel.renderRoot.querySelector('[data-action=restore]').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({version: 4})
  expect(fetch.mock.calls[0][0]).toBe('/companion/api/photos/media/M1/restore')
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

const missingTag = {
  ...photo.people[0],
  name: "This person's entry was merged or removed. Check where the photo belongs.",
  outcome_reason: 'person_missing',
  state: 'suggested',
  actions: ['close', 'move', 'unlink'],
}
const missingQuestion = 'Where does this photo belong?'
const missingExplanation = "This person's entry was merged or removed."

test('an ordinary photo tag can still use the queue person’s name', () => {
  const item = {
    id: 'photo-9',
    type: 'photo',
    person: {name: 'Iris Finch'},
    photo: {...photo, people: [{link_id: 9, actions: ['accept']}]},
  }
  expect(reviewCard(item, translate).question).toBe(
    'Is this a photo of Iris Finch?'
  )
})

test.each([
  {
    actions: ['close', 'move', 'unlink'],
    question: missingQuestion,
    explanation: missingExplanation,
    canMove: true,
  },
  {
    actions: ['close', 'unlink'],
    question: 'Does this photo still belong here?',
    explanation:
      "This person is back in the tree, but the photo's link to them is gone.",
    canMove: false,
  },
])(
  'the queue and detail give the matching tag the heading "$question"',
  async ({actions, question, explanation, canMove}) => {
    const other = {...photo.people[0], link_id: 1, handle: 'P2'}
    const item = {
      id: 'photo-9',
      type: 'photo',
      person: {name: missingTag.name},
      photo: {...photo, people: [other, {...missingTag, actions}]},
    }
    vi.stubGlobal('fetch', url =>
      url.includes('/queue?')
        ? reply({items: [item, {...item, id: 'photo-1', person: other}]})
        : reply({role: 4})
    )
    const view = mount('grampsjs-view-review', {
      active: true,
      appState: {
        ...appState,
        permissions: {
          canEdit: true,
          canViewPrivate: true,
          canManageUsers: true,
        },
      },
    })
    const root = view.renderRoot
    await vi.waitFor(() =>
      expect(root.querySelectorAll('.queue-row')).toHaveLength(2)
    )
    const row = root.querySelector('[value="photo-9"]')
    const normal = root.querySelector('[value="photo-1"]')
    expect(normal.textContent).toContain('Is this a photo of Iris Finch?')
    expect(normal.textContent).not.toContain(explanation)
    row.click()
    await vi.waitFor(() =>
      expect(root.querySelector('.selection h2')).toBeTruthy()
    )
    for (const heading of [
      row.querySelector('strong'),
      root.querySelector('.selection h2'),
    ]) {
      expect(heading.textContent.trim()).toBe(question)
      expect(heading.nextElementSibling.textContent.trim()).toBe(explanation)
    }
    expect(root.textContent).not.toContain(missingTag.name)
    const controls = root.querySelector('grampsjs-photo-actions').renderRoot
    expect(controls.querySelector('[data-action=close]')).toBeTruthy()
    expect(Boolean(controls.querySelector('[data-action=move]'))).toBe(canMove)
    expect(english[question]).toBe(question)
    expect(english[explanation]).toBe(explanation)
  }
)

test.each(['review', 'suggestion'])(
  'a missing person never offers Yes in a %s even with stale actions',
  async surface => {
    const link = {
      ...missingTag,
      name: 'Unrelated placeholder',
      actions: ['accept', 'agree', 'close', 'move'],
    }
    const tagged = {...photo, people: [link]}
    const panel = mount(
      'grampsjs-photo-actions',
      surface === 'review'
        ? {item: {id: 'photo-9', type: 'photo', photo: tagged}}
        : {suggestion: tagged, person: link.handle}
    )
    await panel.updateComplete
    const root = panel.renderRoot
    expect(
      root.querySelector('[data-action=accept], [data-action=agree]')
    ).toBeNull()
    if (surface === 'suggestion') {
      expect(root.textContent).toContain(missingQuestion)
      expect(root.textContent).toContain(missingExplanation)
      expect(root.textContent).not.toContain(link.name)
    }
  }
)

test('a refused Review thumbnail checks for a reading break', async () => {
  const view = document.createElement('grampsjs-view-review')
  const auth = {...appState.auth, claims: {sub: 'reviewer', tree: 'tree'}}
  const apiGet = vi.fn(async () => ({data: {state: 'break'}}))
  view.appState = {...appState, auth, apiGet}
  const host = document.createElement('div')
  render(view._renderRow({id: 'photo-9', type: 'photo', photo}), host, {
    host: view,
  })
  host.querySelector('img').dispatchEvent(new Event('error'))
  await vi.waitFor(() => expect(auth.readingBlock?.code).toBe('member_break'))
  expect(apiGet).toHaveBeenCalledWith(readingStatusPath, {background: true})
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

test('suppresses transactions naming companion or hidden photos by whole handle', () => {
  const hidden = {handles: ['abc123'], checksums: [], managed: ['ftp601b9']}
  const history = [
    'Photo add ftp601b9',
    'Photo unlink (ftp601b9)',
    'Photo remove abc123',
    'Photo restore abc123',
    'Photo caption corrected',
    'Photo add ftp601b90',
    'Photo unlink other_ftp601b9',
    'Photo restore abc1234',
  ].map((description, id) => ({
    id,
    description,
    timestamp: 10,
    changes: [{obj_class: 'Person', obj_handle: `P${id}`, trans_type: 1}],
  }))
  expect(visibleHistory(history, [], hidden).map(row => row.id)).toEqual([
    4, 5, 6, 7,
  ])
  expect(treeNews(history, {hidden})[0].count).toBe(4)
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

test('a missing hidden route stops photo calls for this session, while a failure can retry', async () => {
  const auth = {...appState.auth, session: {}}
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementationOnce(() => reply({}, 404))
      .mockRejectedValueOnce(new Error('offline'))
  )
  expect(await loadHiddenPhotos(auth)).toBeNull()
  expect(await loadHiddenPhotos(auth)).toBeNull()
  const panel = mount('grampsjs-photo-actions', {
    handle: 'M1',
    appState: {...appState, auth},
  })
  await panel.updateComplete
  expect(fetch).toHaveBeenCalledOnce()
  expect(await loadHiddenPhotos({...auth, session: {}})).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(2)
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

test.each([
  ['family', {enabled: false}],
  ['family', {enabled: true, can_add: true}],
  ['editor', {enabled: false}],
  ['editor', {enabled: true, can_add: true}],
  ['family', null],
  ['editor', null],
])(
  'photo help for a %s follows its upload options %j',
  async (role, options) => {
    let respond
    const fetch = vi.fn(
      () =>
        new Promise(resolve => {
          respond = resolve
        })
    )
    vi.stubGlobal('fetch', fetch)
    const view = mount('grampsjs-view-help', {
      appState: {
        ...appState,
        permissions: {...appState.permissions, canEdit: role === 'editor'},
        ...(role === 'editor'
          ? {dbInfo: {default_person: 'P1'}}
          : {linkedPerson: {handle: 'P1'}}),
        hiddenPhotos: {handles: [], checksums: []},
      },
    })
    await view.updateComplete
    expect(fetch).not.toHaveBeenCalled()
    view.active = true
    await view.updateComplete
    const legacyHelp = view.renderRoot.textContent
    expect(legacyHelp).not.toContain('Add a photo')
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/companion/api/photos/options?person=P1',
        expect.objectContaining({method: 'GET'})
      )
    )
    const response = await reply(options ?? {}, options ? 200 : 503)
    const read = vi.spyOn(response, 'json')
    respond(response)
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
    await view.updateComplete
    if (options?.enabled)
      expect(view.renderRoot.textContent).toContain('Add a photo')
    else expect(view.renderRoot.textContent).toBe(legacyHelp)
  }
)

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

test('What’s new skips a repeated transaction when an edit shifts the pages', async () => {
  const edit = id => ({
    id,
    timestamp: id,
    description: `Edit ${id}`,
    changes: [{obj_class: 'Person', trans_type: 1}],
  })
  const apiGet = vi.fn(async url => ({
    data: url.includes('page=1&') ? [edit(4), edit(3)] : [edit(3), edit(2)],
    total_count: 4,
  }))
  vi.stubGlobal('fetch', () => reply({joins: [], stories: []}))
  const feed = mount('grampsjs-whats-new', {
    appState: {...appState, permissions: {canEdit: true}, apiGet},
  })
  await vi.waitFor(() => expect(feed._loading).toBe(false))
  expect(feed._items.map(item => item.href)).toEqual([
    '/revision/4',
    '/revision/3',
    '/revision/2',
  ])
})

test('What’s new withholds media and link edits until visibility is known', async () => {
  const changes = [
    {obj_class: 'Media', trans_type: 1},
    {
      obj_class: 'Person',
      trans_type: 1,
      old_data: {},
      new_data: {media_list: [{ref: 'M1'}]},
    },
    {obj_class: 'Person', trans_type: 1},
    {obj_class: 'Person', trans_type: 1},
  ]
  const apiGet = async () => ({
    data: changes.map((change, id) => ({
      id,
      timestamp: id + 1,
      changes: [change],
      description: id === 3 ? 'Photo add ftp601b9' : 'Edit',
    })),
  })
  vi.stubGlobal('fetch', () => reply({joins: [], stories: [], photos: []}))
  const state = {...appState, permissions: {canEdit: true}, apiGet}
  const feed = mount('grampsjs-whats-new', {
    appState: {...state, photoStatus: 'pending'},
  })
  await vi.waitFor(() => expect(feed._loading).toBe(false))
  expect(feed._items.map(item => item.href)).toEqual(['/revision/2'])
  feed.appState = {
    ...state,
    photoStatus: 'ready',
    hiddenPhotos: {handles: [], checksums: []},
  }
  await vi.waitFor(() => expect(feed._items).toHaveLength(4))
  feed.appState = {...state, photoStatus: 'pending'}
  await feed.updateComplete
  expect(feed.renderRoot.querySelector('[href="/revision/0"]')).toBeNull()
  expect(feed.renderRoot.querySelector('[href="/revision/1"]')).toBeNull()
  expect(feed.renderRoot.textContent).not.toContain('ftp601b9')
})

test('What’s new reads past a page of photo link transactions', async () => {
  const history = Array.from({length: 71}, (_, index) => ({
    id: 71 - index,
    timestamp: 71 - index,
    description: index < 50 ? 'Photo add ftp601b9' : `Edited person ${index}`,
    changes: [{obj_class: 'Person', trans_type: 1}],
  }))
  const apiGet = vi.fn(async url => {
    const params = new URL(url, 'https://example.invalid').searchParams
    const size = Number(params.get('pagesize'))
    const start = (Number(params.get('page')) - 1) * size
    return {data: history.slice(start, start + size), total_count: '71'}
  })
  vi.stubGlobal('fetch', () => reply({joins: [], photos: [], stories: []}))
  const feed = mount('grampsjs-whats-new', {
    appState: {
      ...appState,
      permissions: {...appState.permissions, canEdit: true},
      hiddenPhotos: {handles: [], checksums: [], managed: ['ftp601b9']},
      apiGet,
    },
  })
  await vi.waitFor(() => expect(feed._loading).toBe(false))
  const root = feed.renderRoot
  expect(root.textContent).not.toContain('Photo add ftp601b9')
  expect(root.querySelectorAll('li')).toHaveLength(20)
  expect(root.textContent).toContain('Edited person 50')
  root.querySelector('button').click()
  await feed.updateComplete
  expect(root.querySelectorAll('li')).toHaveLength(21)
  expect(root.textContent).toContain('Edited person 70')
  expect(root.querySelector('button')).toBeNull()
})

test('member news reads past a page of photo transactions when descriptions are supplied', async () => {
  const home = document.createElement('grampsjs-member-home')
  home.appState = {
    ...appState,
    hiddenPhotos: {handles: ['ftp601b9'], checksums: []},
  }
  home._people = async () => []
  const rows = ['Photo remove ftp601b9', 'Photo caption corrected'].map(
    (description, index) => ({
      description,
      timestamp: 10 - index,
      changes: [{obj_class: 'Person', obj_handle: `P${index}`, trans_type: 1}],
    })
  )
  const {data} = await home._readNews(async url => {
    const page = new URL(url, 'https://example.invalid').searchParams.get(
      'page'
    )
    return {data: [rows[Number(page) - 1]], total_count: 2}
  })
  expect(data.news.map(row => row.handle)).toEqual(['P1'])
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

test.each(['grampsjs-view-search', 'grampsjs-view-media-objects'])(
  '%s keeps the last page reachable after filtering a hidden photo',
  async tag => {
    const view = document.createElement(tag)
    const search = tag === 'grampsjs-view-search'
    const rows = ['M1', 'M2'].map(handle => {
      const object = {handle, change: 1}
      return search ? {object_type: 'media', object} : object
    })
    view.appState = {
      ...appState,
      hiddenPhotos: {handles: ['M1'], checksums: []},
      apiGet: async () => ({data: rows, total_count: '3'}),
    }
    view._pageSize = 2
    if (search) {
      view._query = 'photo'
      await view._executeSearch()
    } else {
      Object.defineProperty(view, '_filterQuery', {value: ''})
      view._fetchData()
      await vi.waitFor(() => expect(view.loading).toBe(false))
    }
    expect(view._data).toHaveLength(1)
    expect(view._pages).toBe(2)
  }
)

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

test.each([null, {handles: ['M1'], checksums: []}])(
  'recently changed follows photo visibility from the initial load (%j)',
  async hiddenPhotos => {
    const row = {
      object_type: 'media',
      object: {handle: 'M1', desc: 'Family reunion', checksum: 'old'},
    }
    const apiGet = vi.fn(async () => ({data: [row]}))
    const state = {...appState, apiGet}
    const view = mount('grampsjs-view-recently-changed', {
      appState: {...state, hiddenPhotos},
    })
    const results = () =>
      view.renderRoot.querySelector('grampsjs-search-result-list')
    const expectEmpty = () => {
      expect(results()).toBeNull()
      expect(view.renderRoot.querySelector('p')?.textContent).toBe('None.')
    }
    await vi.waitFor(() => expect(view.loading).toBe(false))
    if (hiddenPhotos) expectEmpty()
    else expect(results()?.data).toEqual([row])

    view.appState = {...state, hiddenPhotos: {handles: [], checksums: ['old']}}
    await view.updateComplete
    expectEmpty()

    view.appState = {...state, hiddenPhotos: {handles: [], checksums: []}}
    await view.updateComplete
    expect(results()?.data).toEqual([row])

    view.appState = {...state, hiddenPhotos: {handles: ['M1'], checksums: []}}
    await view.updateComplete
    expectEmpty()
    expect(apiGet).toHaveBeenCalledOnce()
  }
)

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

test('another admin can restore the photo in the same open lightbox', async () => {
  const state = {
    ...appState,
    hiddenPhotos: {handles: [], checksums: []},
    apiGet: async () => ({data: {handle: 'M1', mime: 'image/jpeg'}}),
  }
  vi.stubGlobal('fetch', () => reply({photo, down: {}, actions: []}))
  const view = mount('grampsjs-view-media-lightbox', {
    appState: state,
    active: true,
    handle: 'M1',
  })
  await vi.waitFor(() =>
    expect(view.renderRoot.querySelector('grampsjs-img')).toBeTruthy()
  )
  view.open()
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain('taken down')
  )
  view.appState = {...state, hiddenPhotos: {handles: ['M1'], checksums: []}}
  await view.updateComplete
  vi.stubGlobal('fetch', () => reply({photo, down: null, actions: []}))
  view.appState = {...state}
  await vi.waitFor(() =>
    expect(view.renderRoot.querySelector('grampsjs-img')).toBeTruthy()
  )
})

test('Escape in the actions dialog leaves the viewer open', async () => {
  vi.stubGlobal('fetch', () => reply({photo, actions: ['remove'], down: null}))
  const viewer = mount('grampsjs-lightbox', {open: true})
  const panel = mount('grampsjs-photo-actions', {handle: 'M1', compact: true})
  await viewer.updateComplete
  // happy-dom does not route events through slots.
  viewer.renderRoot.querySelector('#button-container').append(panel)
  await vi.waitFor(() =>
    expect(panel.renderRoot.querySelector('[data-action=actions]')).toBeTruthy()
  )
  panel.renderRoot.querySelector('[data-action=actions]').click()
  await panel.updateComplete
  const dialog = panel.renderRoot.querySelector('dialog')
  expect(dialog.open).toBe(true)
  dialog.dispatchEvent(
    new KeyboardEvent('keydown', {
      code: 'Escape',
      key: 'Escape',
      bubbles: true,
      composed: true,
    })
  )
  dialog.dispatchEvent(new Event('cancel', {cancelable: true}))
  expect(dialog.open).toBe(false)
  expect(viewer.open).toBe(true)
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
  panel.renderRoot.querySelector('[data-action=keep]').click()
  await vi.waitFor(() =>
    expect(panel.renderRoot.textContent).toContain('Rae Finch')
  )
  expect(panel.renderRoot.textContent).toContain(
    'Somebody else asked for this too. Please look again.'
  )
  panel.renderRoot.querySelector('[data-action=keep]').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
    {kept_down: true, version: 4},
    {kept_down: true, version: 5},
  ])
})

test.each(['restore', 'keep'])(
  'shows the server message after %s on the media page',
  async action => {
    const message = 'The photo review is complete.'
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => reply({photo, down, actions: ['restore']}))
      .mockImplementationOnce(() =>
        reply({
          photo,
          down: action === 'keep' ? {} : null,
          actions: [],
          message,
        })
      )
    vi.stubGlobal('fetch', fetch)
    const panel = mount('grampsjs-photo-actions', {handle: photo.handle})
    const button = () =>
      panel.renderRoot.querySelector(`[data-action=${action}]`)
    await vi.waitFor(() => expect(button()).toBeTruthy())
    button().click()
    await vi.waitFor(() =>
      expect(
        panel.renderRoot.querySelector('[role=status]')?.textContent.trim()
      ).toBe(message)
    )
  }
)

const restoreConflict =
  'Somebody linked this photo again while it was down. Remove that link, then restore.'
const refreshedDown = {
  ...down,
  version: 5,
  objections: [{display_name: 'Rae Finch'}],
}

test.each([
  [restoreConflict, 'Remove the new link before restoring.'],
  [undefined, 'We could not save this photo.'],
])(
  'keeps the restore conflict alert after refreshing the photo page (%s)',
  async (message, expected) => {
    const actions = ['restore']
    const fetch = vi.fn(url =>
      url.endsWith('/restore')
        ? reply({error: {code: 'conflict', message}}, 409)
        : reply({
            photo,
            actions,
            down: fetch.mock.calls.length === 1 ? down : refreshedDown,
          })
    )
    vi.stubGlobal('fetch', fetch)
    const view = document.createElement('grampsjs-view-media')
    view.appState = {
      ...appState,
      i18n: {
        lang: 'en',
        strings: {[restoreConflict]: 'Remove the new link before restoring.'},
      },
      hiddenPhotos: {handles: ['M1'], checksums: []},
    }
    view._data = {handle: 'M1', mime: 'image/jpeg'}
    const host = document.createElement('div')
    document.body.append(host)
    render(view.renderElement(), host)
    const root = host.querySelector('grampsjs-photo-actions').renderRoot
    await vi.waitFor(() =>
      expect(root.querySelector('[data-action=restore]')).toBeTruthy()
    )
    root.querySelector('[data-action=restore]').click()
    await vi.waitFor(() => expect(root.textContent).toContain('Rae Finch'))
    expect(root.querySelector('[role=alert]')?.textContent.trim()).toBe(
      expected
    )
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/companion/api/photos/media/M1',
      '/companion/api/photos/media/M1/restore',
      '/companion/api/photos/media/M1',
    ])
  }
)

test('keeps the refused restore message on the refreshed Review card', async () => {
  const item = {
    id: 'photo-down-1',
    type: 'photo_down',
    photo,
    down,
    actions: ['restore'],
  }
  const queue = vi
    .fn()
    .mockImplementationOnce(() => reply({items: [item]}))
    .mockImplementationOnce(() =>
      reply({items: [{...item, down: refreshedDown}]})
    )
  const fetch = vi.fn(url => {
    if (url.endsWith('/queue?view=relatives')) return queue()
    if (url.endsWith('/restore'))
      return reply({error: {code: 'conflict', message: restoreConflict}}, 409)
    return reply({role: 3})
  })
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-review', {
    active: true,
    appState: {
      ...appState,
      permissions: {...appState.permissions, canEdit: true},
    },
  })
  const root = view.renderRoot
  await vi.waitFor(() => expect(root.querySelector('.queue-row')).toBeTruthy())
  root.querySelector('.queue-row').click()
  const card = () => root.querySelector('grampsjs-photo-actions')?.renderRoot
  const restore = () => card()?.querySelector('[data-action=restore]')
  await vi.waitFor(() => expect(restore()).toBeTruthy())
  restore().click()
  await vi.waitFor(() => expect(card()?.textContent).toContain('Rae Finch'))
  expect(card().querySelector('[role=alert]')?.textContent.trim()).toBe(
    restoreConflict
  )
  expect(queue).toHaveBeenCalledTimes(2)
})

test('shows capacity and one finished photo with the relative and Remove for admins', async () => {
  const fetch = vi.fn(url => {
    if (url.endsWith('/photos/recent'))
      return reply({
        photos: [
          {...photo, actions: ['remove']},
          photo,
          {...photo, handle: 'M2', state: 'suggested'},
        ],
        room: {
          used_bytes: 600000000,
          total_bytes: 750000000,
          notice: true,
          accepting: true,
        },
      })
    return reply({joins: [], stories: []})
  })
  const hiddenPhotos = {handles: ['M2'], checksums: []}
  const state = {
    ...appState,
    hiddenPhotos,
    permissions: {canEdit: true, canViewPrivate: true},
    apiGet: async () => ({data: []}),
  }
  vi.stubGlobal('fetch', fetch)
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
  expect(
    fetch.mock.calls
      .filter(([url]) => url.includes('/photos/'))
      .map(([url]) => url)
  ).toEqual(['/companion/api/photos/recent'])
})

test('a visible tab refreshes at five minutes and reload keeps only this reader’s hidden handles and checksums', async () => {
  vi.useFakeTimers()
  const claims = {sub: 'iris', tree: 'tree', permissions: ['ViewPrivate']}
  localStorage.setItem(
    'access_token',
    'x.' + btoa(JSON.stringify(claims)) + '.x'
  )
  const fetch = vi.fn(() =>
    reply({handles: ['M1'], checksums: ['old'], managed: ['M2']})
  )
  vi.stubGlobal('fetch', fetch)
  const start = (account = claims) => {
    const root = Object.create(GrampsJs.prototype)
    root.appState = {
      ...appState,
      auth: {...appState.auth, session: {}, claims: account},
    }
    root._noteRole = vi.fn()
    root.setPermissions()
    return root
  }
  const root = start()
  expect(root.appState.photoStatus).toBe('pending')
  const img = mount('grampsjs-img', {
    handle: 'M3',
    mime: 'image/jpeg',
    checksum: 'new',
  })
  await vi.advanceTimersByTimeAsync(299999)
  expect(root.appState.photoStatus).toBe('ready')
  expect(img.renderRoot.querySelector('img')).toBeTruthy()
  fetch.mockImplementationOnce(() =>
    reply({handles: ['M1'], checksums: ['old', 'new'], managed: ['M2']})
  )
  expect(fetch).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(img.renderRoot.querySelector('img')).toBeNull()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  await vi.advanceTimersByTimeAsync(300000)
  expect(fetch).toHaveBeenCalledTimes(2)
  fetch.mockImplementation(() => new Promise(() => {}))
  expect(start().appState.hiddenPhotos).toEqual({
    handles: ['M1'],
    checksums: ['old', 'new'],
  })
  expect(start({...claims, sub: 'ash'}).appState.hiddenPhotos).toBeNull()
  expect(start({...claims, tree: 'other'}).appState.hiddenPhotos).toBeNull()
  expect(root.appState.hiddenPhotos.managed).toEqual(['M2'])
  root._historyPoller = {stop: vi.fn()}
  root.appState.auth.unpinTree = vi.fn()
  root._handleLogout({detail: {redirecting: true}})
  expect(start().appState.hiddenPhotos).toBeNull()
})

test('an existing SVG portrait disappears and returns by checksum', async () => {
  const person = {
    handle: 'P1',
    gramps_id: 'I1',
    profile: {name_given: 'Iris'},
    media_list: [{ref: 'M1'}],
    extended: {
      families: [],
      media: [{handle: 'M1', checksum: 'old', mime: 'image/jpeg'}],
    },
  }
  const chart = mount('grampsjs-relationship-chart', {
    data: [person],
    grampsId: 'I1',
  })
  const image = () => chart.renderRoot.querySelector('image')
  // The chart is laid out in the background, slowly on a busy computer.
  await vi.waitFor(() => expect(image()).toBeTruthy(), {timeout: 10000})
  chart.appState = {
    ...appState,
    hiddenPhotos: {handles: [], checksums: ['old']},
  }
  await chart.updateComplete
  expect(image()).toBeNull()
  chart.appState = appState
  await chart.updateComplete
  expect(image()).toBeTruthy()
}, 15000)

test('the home portrait follows a hidden checksum even with a different handle', () => {
  const home = document.createElement('grampsjs-member-home')
  const person = {
    handle: 'P1',
    gramps_id: 'I1',
    profile: {name_given: 'Iris'},
    media_list: [{ref: 'M1'}],
    extended: {media: [{handle: 'M1', checksum: 'old', mime: 'image/jpeg'}]},
  }
  const host = document.createElement('div')
  const avatar = () => {
    render(home._renderPerson(person), host)
    return host.querySelector('grampsjs-img')
  }
  home.appState = appState
  expect(avatar()).toBeTruthy()
  home.appState = {...appState, hiddenPhotos: {handles: [], checksums: ['old']}}
  expect(avatar()).toBeNull()
  home.appState = appState
  expect(avatar()).toBeTruthy()
})

test('a drawn raster overlay disappears and returns without changing its toggle', () => {
  const view = new GrampsjsViewMap()
  view._dataLayers = [{handle: 'M1', checksum: 'old'}]
  const host = document.createElement('div')
  const layer = () => {
    render(view._renderLayers(), host)
    return host.querySelector('grampsjs-map-tile-layer')
  }
  view.appState = appState
  expect(layer().hidden).toBe(false)
  view.appState = {...appState, hiddenPhotos: {handles: ['M1'], checksums: []}}
  expect(layer()).toBeNull()
  view.appState = appState
  expect(layer().hidden).toBe(false)
})

test('What’s new waits for visibility before showing ordinary photo history', async () => {
  const history = ['companion-service', 'Iris'].map((name, i) => ({
    id: i,
    timestamp: i + 1,
    user: {name},
    connection: {user: {name}},
    changes: [
      {
        obj_class: 'Media',
        obj_handle: 'M' + i,
        trans_type: 0,
        new_data: {mime: 'image/jpeg'},
      },
    ],
  }))
  const apiGet = async () => ({data: history, total_count: 2})
  vi.stubGlobal('fetch', () => reply({joins: [], stories: []}))
  const home = document.createElement('grampsjs-member-home')
  home._people = async () => []
  for (const photoStatus of ['pending', 'failed']) {
    const state = {
      ...appState,
      permissions: {canEdit: true, canViewPrivate: true},
      photoStatus,
      hiddenPhotos: null,
      apiGet,
    }
    home.appState = state
    const {data} = await home._readNews(apiGet)
    expect(data.news).toEqual(
      photoStatus === 'pending'
        ? []
        : [
            expect.objectContaining({kind: 'photo', timestamp: 2, count: 1}),
            expect.objectContaining({kind: 'photo', timestamp: 1, count: 1}),
          ]
    )
    const feed = mount('grampsjs-whats-new', {appState: state})
    await vi.waitFor(() => expect(feed._loading).toBe(false))
    expect(feed._items.map(item => item.name)).toEqual(
      photoStatus === 'pending' ? [] : ['Iris']
    )
  }
})

test('a rename survives a managed link change in the same edit', () => {
  const change = {
    obj_class: 'Person',
    obj_handle: 'P1',
    trans_type: 1,
    old_data: {name: 'Iris', media_list: [{ref: 'M1'}]},
    new_data: {name: 'Rose', media_list: [{ref: 'M1'}, {ref: 'M2'}]},
  }
  const hidden = {handles: [], checksums: [], managed: ['M1']}
  const history = [{timestamp: 1, changes: [change]}]
  expect(treeNews(history, {hidden})[0]?.kind).toBe('page')
  expect(visibleHistory(history, [], hidden)[0].changes[0].new_data).toEqual({
    name: 'Rose',
  })
})

test('home fetches only the six drawn photos, four at a time', async () => {
  const handles = Array.from({length: 10}, (_, i) => 'M' + i)
  const changes = handles.map(handle => ({
    obj_class: 'Media',
    obj_handle: handle,
    trans_type: 0,
  }))
  const home = document.createElement('grampsjs-member-home')
  home.appState = {
    ...appState,
    hiddenPhotos: {managed: handles, handles: [], checksums: []},
  }
  home._people = async () => []
  let active = 0
  let peak = 0
  const fetch = vi.fn(async url => {
    active += 1
    peak = Math.max(peak, active)
    await Promise.resolve()
    active -= 1
    return reply({photo: {...photo, handle: url.split('/').at(-1)}})
  })
  vi.stubGlobal('fetch', fetch)
  const {data} = await home._readNews(async () => ({
    data: [{changes, timestamp: 1}],
    total_count: 1,
  }))
  expect(peak).toBe(4)
  expect(fetch).toHaveBeenCalledTimes(6)
  expect(data.news).toHaveLength(6)
  home.render = () => home._renderNews()
  home._session = home.appState.auth
  document.body.append(home)
  await home.updateComplete
  home._news = data.news
  home._deferredPhotos = data.deferred
  await home._showAllNews()
  expect(fetch).toHaveBeenCalledTimes(10)
  expect(home._news).toHaveLength(10)
})

test('Home retains its photos and See more through an optional MIME refusal', async () => {
  const managed = Array.from({length: 7}, (_, i) => `managed${i}`)
  const auth = {...appState.auth, claims: {sub: 'reader'}}
  const added = handle => ({
    obj_class: 'Media',
    obj_handle: handle,
    trans_type: 0,
  })
  const apiGet = vi.fn(async url => {
    if (url.startsWith('/api/news/'))
      return {
        data: [
          {changes: managed.map(added), timestamp: 2},
          {changes: [added('clip')], timestamp: 1},
        ],
        total_count: 2,
      }
    if (url.startsWith('/api/media/')) {
      auth.readingBlock = {code: 'member_break'}
      return {error: 'Reading break'}
    }
    return {data: {}}
  })
  const fetch = vi.fn(url =>
    reply({photo: {...photo, people: [], handle: url.split('/').at(-1)}})
  )
  vi.stubGlobal('fetch', fetch)
  const home = mount('grampsjs-member-home', {
    appState: {
      ...appState,
      auth,
      apiGet,
      hiddenPhotos: {managed, handles: [], checksums: []},
    },
  })
  const pictures = () => home.renderRoot.querySelectorAll('#news grampsjs-img')
  await vi.waitFor(() => expect(pictures()).toHaveLength(6))
  expect(home.renderRoot.querySelector('#more-news').textContent).toContain(
    'See more'
  )
  expect(home.renderRoot.textContent).toContain('Ada Finch added a photo')
  await home._showAllNews()
  const photoReads = () =>
    fetch.mock.calls
      .map(([url]) => url)
      .filter(url => url.includes('/photos/media/'))
  expect(photoReads()).toHaveLength(6)
  auth.readingBlock = null
  window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
  await vi.waitFor(() => expect(pictures()).toHaveLength(7))
  expect(photoReads().at(-1)).toBe('/companion/api/photos/media/managed6')
  expect(
    apiGet.mock.calls.filter(([url]) => url.startsWith('/api/media/'))
  ).toHaveLength(1)
})

const mediaAdded = handle => ({
  obj_class: 'Media',
  obj_handle: handle,
  trans_type: 0,
})

test.each([
  ['taken down', {photo: {...photo, people: []}, down}],
  ['suggested', {photo: {...photo, state: 'suggested', people: []}}],
])('Home omits a managed photo returned as %s', async (_state, result) => {
  const fetch = vi.fn(() => reply(result))
  vi.stubGlobal('fetch', fetch)
  const home = document.createElement('grampsjs-member-home')
  home.appState = {
    ...appState,
    hiddenPhotos: {handles: [], checksums: [], managed: ['M1']},
    photoStatus: 'ready',
    apiGet: async () => ({
      data: [{timestamp: 1, changes: [mediaAdded('M1')]}],
      total_count: 1,
    }),
  }
  await home._loadNews()
  expect(fetch.mock.calls[0][0]).toContain('/photos/media/M1')
  expect(home._news).toEqual([])
})

test('Home retries a photo lookup interrupted before an optional MIME refusal', async () => {
  const auth = {...appState.auth, claims: {sub: 'reader'}, session: {}}
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({error: 'member_break'}, 429))
    .mockImplementation(() => reply({photo: {...photo, people: []}}))
  vi.stubGlobal('fetch', fetch)
  const reader = vi.fn(async url => {
    if (url.startsWith('/api/news/'))
      return {
        data: [{timestamp: 1, changes: [mediaAdded('M1'), mediaAdded('clip')]}],
        total_count: 1,
      }
    return apiGet(auth, url)
  })
  const home = document.createElement('grampsjs-member-home')
  home.appState = {
    ...appState,
    auth,
    apiGet: reader,
    hiddenPhotos: {handles: [], checksums: [], managed: ['M1']},
    photoStatus: 'ready',
  }
  await home._loadNews()
  expect(auth.readingBlock.code).toBe('member_break')
  expect(home._news).toMatchObject([{kind: 'photo', count: 1}])
  clearReadingBlock(auth)
  home._resumeReading({detail: {auth}})
  await vi.waitFor(() => expect(home._news[0]?.photo?.handle).toBe('M1'))
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/photos/media/M1',
    '/companion/api/photos/media/M1',
  ])
  expect(reader.mock.calls.map(([url]) => url.split('?')[0])).toEqual([
    '/api/news/',
    '/api/media/',
  ])
})

test('a failed visibility read stays retryable, a missing route stops the session', async () => {
  const auth = {...appState.auth, session: {}}
  const root = Object.create(GrampsJs.prototype)
  root.appState = {...appState, auth, photoStatus: 'pending'}
  root._photoSession = auth.session
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(() => reply({}, 404))
  vi.stubGlobal('fetch', fetch)
  await root._refreshHiddenPhotos()
  expect(root.appState.photoStatus).toBe('failed')
  await root._refreshHiddenPhotos()
  expect(root.appState.photoStatus).toBe('unsupported')
  await root._refreshHiddenPhotos()
  const home = document.createElement('grampsjs-member-home')
  home.appState = {
    ...root.appState,
    apiGet: async url =>
      url.startsWith('/api/news/')
        ? {
            data: [{timestamp: 1, changes: [mediaAdded('ordinary')]}],
            total_count: 1,
          }
        : {data: [{handle: 'ordinary', mime: 'image/jpeg'}]},
  }
  await home._loadNews()
  expect(home._news).toMatchObject([{kind: 'photo', count: 1}])
  const feed = mount('grampsjs-whats-new', {
    appState: {
      ...root.appState,
      permissions: {canEdit: true, canViewPrivate: true},
      apiGet: async () => ({data: []}),
    },
  })
  await vi.waitFor(() => expect(feed._loading).toBe(false))
  expect(
    fetch.mock.calls.filter(([url]) => url.includes('/photos'))
  ).toHaveLength(2)
})

test('the phone portrait button keeps its label on one line and a 44px tap target', () => {
  const styles = customElements.get('grampsjs-photo-actions').styles
  expect(styles.at(-1).cssText).toMatch(
    /@container \(width < 600px\)[^}]*:host\(\[portraitonly\]\) \[data-action='portrait'\]\s*{[^}]*white-space: nowrap/
  )
  expect(styles[0].cssText).toMatch(
    /md-outlined-button,[^{]*{[^}]*min-block-size: 44px/
  )
})

test('changing the current portrait uses the matching link and retries the same rectangle', async () => {
  const people = [
    {
      handle: 'P2',
      link_id: 42,
      state: 'shown',
      main: true,
      crop: [0, 10, 100, 70],
      actions: ['edit_crop'],
    },
    {
      handle: 'P1',
      link_id: 13,
      state: 'shown',
      main: true,
      crop: [0, 20, 100, 80],
      actions: ['edit_crop'],
    },
  ]
  let photo = {
    id: 7,
    handle: 'M1',
    width: 300,
    height: 500,
    people,
    actions: [],
  }
  const writes = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url, init) => {
      if (!url.endsWith('/7/main'))
        return reply({handle: 'M1', photo, actions: []})
      writes.push({
        body: JSON.parse(init.body),
        key: init.headers['Idempotency-Key'],
      })
      if (writes.length === 1) return Promise.reject(new Error('offline'))
      photo = {...photo, people: [people[0], {...people[1], crop: null}]}
      return reply(photo)
    })
  )
  const panel = mount('grampsjs-photo-actions', {
    handle: 'M1',
    person: 'P1',
    portraitOnly: true,
  })
  const button = () => panel.renderRoot.querySelector('[data-action=portrait]')
  await vi.waitFor(() => expect(button()?.textContent).toBe('Change crop'))
  button().click()
  const editor = panel.renderRoot.querySelector('grampsjs-photo-crop')
  await vi.waitFor(() =>
    expect(editor.renderRoot.querySelector('dialog').open).toBe(true)
  )
  editor.renderRoot.querySelector('#whole').click()
  await vi.waitFor(() =>
    expect(editor.renderRoot.querySelector('[role=alert]')).toBeTruthy()
  )
  expect(editor.renderRoot.querySelector('dialog').open).toBe(true)
  editor.renderRoot.querySelector('#whole').click()
  await vi.waitFor(() =>
    expect(panel.renderRoot.querySelector('[role=status]')?.textContent).toBe(
      'Done'
    )
  )
  expect(writes).toEqual([
    {
      body: {person: 'P1', link_id: 13, crop: null, from_crop: people[1].crop},
      key: expect.any(String),
    },
    writes[0],
  ])
})

test.each(['save', 'cancel'])(
  'two open crop dialogs preserve the second draft on conflict before %s',
  async next => {
    const original = [0, 20, 100, 80]
    const link = {
      handle: 'P1',
      link_id: 13,
      state: 'shown',
      main: true,
      crop: original,
      actions: ['edit_crop'],
    }
    const photo = {
      id: 7,
      handle: 'M1',
      width: 300,
      height: 500,
      actions: [],
    }
    const writes = []
    const fetch = vi.fn((url, init) => {
      const currentPhoto = () => ({...photo, people: [link]})
      if (!url.endsWith('/7/main'))
        return reply({handle: 'M1', photo: currentPhoto(), actions: []})
      const body = JSON.parse(init.body)
      writes.push({body, key: init.headers['Idempotency-Key']})
      if (JSON.stringify(body.from_crop) !== JSON.stringify(link.crop))
        return reply({code: 'crop_changed', crop: link.crop}, 409)
      link.crop = body.crop
      return reply(currentPhoto())
    })
    vi.stubGlobal('fetch', fetch)
    const openCrop = async portraitOnly => {
      const panel = mount('grampsjs-photo-actions', {
        handle: 'M1',
        person: 'P1',
        portraitOnly,
      })
      const button = () =>
        panel.renderRoot.querySelector('[data-action=portrait]')
      await vi.waitFor(() => expect(button()).toBeTruthy())
      button().click()
      const root = panel.renderRoot.querySelector(
        'grampsjs-photo-crop'
      ).renderRoot
      await vi.waitFor(() =>
        expect(root.querySelector('dialog').open).toBe(true)
      )
      return {panel, root, button}
    }
    const first = await openCrop(true)
    const second = await openCrop(false)
    const refreshed = vi.fn()
    second.panel.addEventListener('photo:loaded', refreshed)
    const {root} = second
    const frame = root.querySelector('#crop-area')
    frame.querySelector('img').dispatchEvent(new Event('load'))
    frame.dispatchEvent(new KeyboardEvent('keydown', {key: '+'}))
    await root.host.updateComplete
    const zoom = root.querySelector('#zoom').value
    const position = root.querySelector('#frame').getAttribute('style')

    first.root.querySelector('#whole').click()
    await vi.waitFor(() =>
      expect(first.root.querySelector('dialog').open).toBe(false)
    )
    await vi.waitFor(() => expect(refreshed).toHaveBeenCalled())
    root.querySelector('#save').click()
    const message =
      'Somebody changed this crop while you were working. Your new crop is still here. Save again to use yours.'
    await vi.waitFor(() =>
      expect(root.querySelector('[role=alert]')?.textContent).toBe(message)
    )
    expect(english[message]).toBe(message)
    expect(root.activeElement).toBe(root.querySelector('[role=alert]'))
    expect(root.querySelector('dialog').open).toBe(true)
    expect(root.querySelector('#zoom').value).toBe(zoom)
    expect(root.querySelector('#frame').getAttribute('style')).toBe(position)
    expect(writes[0].body.from_crop).toEqual(original)
    expect(writes[1].body.from_crop).toEqual(original)
    expect(link.crop).toBeNull()

    refreshed.mockClear()
    root.querySelector(`#${next}`).click()
    await vi.waitFor(() =>
      expect(root.querySelector('dialog').open).toBe(false)
    )
    if (next === 'save') {
      expect(writes[2].body).toEqual({...writes[1].body, from_crop: null})
      expect(writes[2].key).not.toBe(writes[1].key)
      expect(link.crop).toEqual(writes[1].body.crop)
    } else {
      await vi.waitFor(() => expect(refreshed).toHaveBeenCalled())
      expect(writes).toHaveLength(2)
      expect(link.crop).toBeNull()
      second.button().click()
      await vi.waitFor(() =>
        expect(root.querySelector('dialog').open).toBe(true)
      )
      expect(root.querySelector('#zoom').value).toBe('100')
    }
  }
)

test('a lost reply followed by a different current portrait does not report success', async () => {
  const link = {
    handle: 'P1',
    link_id: 13,
    state: 'shown',
    main: true,
    crop: [0, 20, 100, 80],
    actions: ['edit_crop'],
  }
  const portrait = {
    id: 7,
    handle: 'M1',
    width: 300,
    height: 500,
    people: [link],
    actions: [],
  }
  const writes = []
  const updated = vi.fn()
  vi.stubGlobal('fetch', (url, init) => {
    if (!url.endsWith('/7/main'))
      return reply({handle: 'M1', photo: portrait, actions: []})
    writes.push(init.headers['Idempotency-Key'])
    if (writes.length === 1) return reply({}, 503)
    return reply({
      ...portrait,
      people: [{...link, main: false, crop: null, actions: ['make_main']}],
    })
  })
  const panel = mount('grampsjs-photo-actions', {handle: 'M1', person: 'P1'})
  panel.addEventListener('photo:updated', updated)
  const button = () => panel.renderRoot.querySelector('[data-action=portrait]')
  await vi.waitFor(() => expect(button()).toBeTruthy())
  button().click()
  const editor = panel.renderRoot.querySelector('grampsjs-photo-crop')
  const dialog = () => editor.renderRoot.querySelector('dialog')
  await vi.waitFor(() => expect(dialog()?.open).toBe(true))
  editor.renderRoot.querySelector('#whole').click()
  await vi.waitFor(() =>
    expect(editor.renderRoot.querySelector('[role=alert]')).toBeTruthy()
  )
  editor.renderRoot.querySelector('#whole').click()
  await vi.waitFor(() => expect(writes).toHaveLength(2))
  expect(writes[1]).toBe(writes[0])
  await vi.waitFor(() =>
    expect(editor.renderRoot.querySelector('[role=alert]')).toBeTruthy()
  )
  expect(dialog().open).toBe(true)
  expect(updated).not.toHaveBeenCalled()
})

test('a refreshed permission refusal removes the open crop control', async () => {
  const link = {
    handle: 'P1',
    link_id: 13,
    state: 'shown',
    main: true,
    crop: null,
    actions: ['edit_crop'],
  }
  let allowed = true
  vi.stubGlobal('fetch', () =>
    allowed
      ? reply({
          handle: 'M1',
          photo: {...photo, width: 300, height: 500, people: [link]},
          actions: [],
        })
      : reply({}, 403)
  )
  const panel = mount('grampsjs-photo-actions', {handle: 'M1', person: 'P1'})
  const button = () => panel.renderRoot.querySelector('[data-action=portrait]')
  await vi.waitFor(() => expect(button()).toBeTruthy())
  button().click()
  const editor = panel.renderRoot.querySelector('grampsjs-photo-crop')
  const dialog = () => editor.renderRoot.querySelector('dialog')
  await vi.waitFor(() => expect(dialog()?.open).toBe(true))
  allowed = false
  window.dispatchEvent(new Event('db:changed'))
  await vi.waitFor(() => expect(button()).toBeNull())
  expect(dialog().open).toBe(false)
})
