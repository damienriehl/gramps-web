import {afterEach, expect, it, vi} from 'vitest'
import {render} from 'lit'
import {fetchAllTags, clearTagCache} from '../../src/tags.js'
import {fetchLinkedPeople} from '../../src/userPersonLink.js'
import {loadWrittenStories} from '../../src/stories.js'
import {GrampsjsViewSearch} from '../../src/views/GrampsjsViewSearch.js'
import {GrampsjsViewPlaces} from '../../src/views/GrampsjsViewPlaces.js'
import {GrampsjsViewMap} from '../../src/views/GrampsjsViewMap.js'
import {GrampsjsViewTimeline} from '../../src/views/GrampsjsViewTimeline.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import {GrampsjsViewPerson} from '../../src/views/GrampsjsViewPerson.js'
import {GrampsjsViewDnaMatches} from '../../src/views/GrampsjsViewDnaMatches.js'
import {GrampsjsViewYDna} from '../../src/views/GrampsjsViewYDna.js'
import {GrampsjsViewObjectNotes} from '../../src/views/GrampsjsViewObjectNotes.js'
import {GrampsjsViewSourceCitations} from '../../src/views/GrampsjsViewSourceCitations.js'
import {GrampsjsViewTasks} from '../../src/views/GrampsjsViewTasks.js'
import {GrampsjsViewBlog} from '../../src/views/GrampsjsViewBlog.js'
import {GrampsjsViewRecentBlogPosts} from '../../src/views/GrampsjsViewRecentBlogPosts.js'
import {GrampsjsViewTree} from '../../src/views/GrampsjsViewTree.js'
import {GrampsjsMediaStatus} from '../../src/components/GrampsjsMediaStatus.js'
import {GrampsjsMediaFileStatus} from '../../src/components/GrampsjsMediaFileStatus.js'
import {GrampsjsFilterTags} from '../../src/components/GrampsjsFilterTags.js'
import {GrampsjsConnectionChart} from '../../src/components/GrampsjsConnectionChart.js'
import {MEDIA_URL, STORIES_URL} from '../../src/personalHome.js'
import '../../src/components/GrampsjsPersonalHome.js'
import '../../src/components/GrampsjsMemberHome.js'
import '../../src/components/GrampsjsRecordChanges.js'

const rows = Array.from({length: 205}, (_, i) => ({
  handle: 'h' + i,
  gramps_id: 'I' + i,
  type: 'Story',
  change: i,
  extended: {tags: [{name: 'Map highlight'}]},
}))
const handles = rows.map(row => row.handle)
const checkRows = (actual, expected = rows) => {
  expect(actual).toHaveLength(expected.length)
  expect(actual).toEqual(expected)
}

async function capped(url) {
  const params = new URL(url, 'https://example.invalid').searchParams
  const requested = params.get('handles')?.split(',')
  const matches = requested
    ? rows.filter(row => requested.includes(row.handle))
    : rows
  if (
    url.includes('keys=date,handle,place,type') ||
    url.includes('keys=handle,name')
  )
    return {data: matches}
  const size = Math.min(100, Number(params.get('pagesize') || 100))
  const start = (Number(params.get('page') || 1) - 1) * size
  return {
    data: matches.slice(start, start + size),
    total_count: String(matches.length),
  }
}

function viewFor(View, apiGet = vi.fn(capped)) {
  const view =
    typeof View === 'string' ? document.createElement(View) : new View()
  view.appState = {
    apiGet,
    i18n: {lang: 'en', strings: {}},
    permissions: {},
    settings: {},
    dbInfo: {},
  }
  return view
}

afterEach(clearTagCache)

it('Places selects every matching backlink row', async () => {
  const view = viewFor(GrampsjsViewPlaces)
  Object.defineProperty(view, '_filters', {value: {filters: []}})
  await view._selectAllMatching()
  checkRows(view._selectedHandles, handles)
})

it('Map gets all family events', async () => {
  const view = viewFor(GrampsjsViewMap)
  const family = {event_ref_list: handles.map(ref => ({ref}))}
  checkRows(await view._fetchFamilyEvents({extended: {families: [family]}}))
})

it('Map highlights include the last story', async () => {
  const view = viewFor(GrampsjsViewMap)
  const tags = await view._loadMapHighlights(rows, null, view.appState.apiGet, {
    scope: 'everyone',
  })
  expect(tags).toHaveLength(handles.length)
})

it('Map layers include the last media record', async () => {
  const view = viewFor(GrampsjsViewMap)
  await view._fetchDataLayers()
  checkRows(view._dataLayers)
})

it.each(['click', 'zoom'])('Timeline %s loads every detail', async action => {
  const view = viewFor(GrampsjsViewTimeline)
  view._timelineEl = () => null
  view._data = rows.map(row => ({...row, jsDate: new Date(0)}))
  if (action === 'click') await view._handleDotClick(handles.at(-1))
  else await view._handleZoomEnd({detail: {handles, innerWidth: 100000}})
  checkRows(Object.values(view._details))
})

it('keeps a slash inside the person ID through routing and lookup', () => {
  const app = {
    _disableEditMode: vi.fn(),
    _closeDrawer: vi.fn(),
    _updateAppState: vi.fn(),
  }
  GrampsJs.prototype._loadPage.call(app, '/person/I%2F20')
  const {path} = app._updateAppState.mock.calls[0][0]
  expect(path).toEqual({page: 'person', pageId: 'I/20', pageId2: ''})
  const url = GrampsjsViewPerson.prototype.getUrl.call({
    grampsId: path.pageId,
    appState: {i18n: {lang: 'en'}},
  })
  expect(url).toContain('gramps_id=I%2F20&')
})

it('Person timeline includes later events', async () => {
  const view = viewFor(GrampsjsViewPerson)
  view._data = rows[0]
  view._fetchTimeline()
  await vi.waitFor(() => checkRows(view._timelineData))
})

it.each([GrampsjsViewDnaMatches, GrampsjsViewYDna])(
  '%p has all DNA choices',
  async View => {
    const view = viewFor(View)
    await view._fetchSelectData()
    checkRows(view._data)
  }
)

it.each([GrampsjsViewSourceCitations, GrampsjsViewObjectNotes])(
  '%p gets every referenced object in order',
  async View => {
    const view = viewFor(View)
    view.handles = [...handles].reverse()
    view._updateData()
    await vi.waitFor(() => expect(view.loading).toBe(false))
    checkRows(view._data, [...rows].reverse())
  }
)

it('ObjectNotes reloads every note', async () => {
  const view = viewFor(GrampsjsViewObjectNotes)
  view.handles = handles
  await view._reloadNotes()
  checkRows(view._data)
})

it('Tasks gets all matching sources', async () => {
  const view = viewFor(GrampsjsViewTasks)
  await view._fetchData()
  checkRows(view._data)
})

it('Blog sorts the entire index before choosing a page', async () => {
  const view = viewFor(GrampsjsViewBlog)
  const posts = await view._fetchSortedPosts()
  checkRows(posts, [...rows].reverse())
})

it('Blog reuses the sorted index while changing pages', async () => {
  const view = viewFor(
    GrampsjsViewBlog,
    vi.fn(async url => {
      if (url.includes('attribute_list')) return capped(url)
      return {data: rows.slice(-12)}
    })
  )
  await view._fetchData()
  view._page = 2
  await view._fetchData()
  expect(
    view.appState.apiGet.mock.calls.filter(([url]) =>
      url.includes('attribute_list')
    )
  ).toHaveLength(3)
  expect(view._dataSources).toEqual(rows.slice(-12, -6).reverse())
})

it('RecentBlogPosts chooses a post from the last page', async () => {
  const view = viewFor(
    GrampsjsViewRecentBlogPosts,
    vi.fn(url =>
      url.includes('/sources/?') ? capped(url) : {data: rows.at(-1)}
    )
  )
  await view._updateGetData(view.getUrl())
  expect(view.appState.apiGet.mock.lastCall[0]).toContain('/sources/h204?')
})

it.each([STORIES_URL, MEDIA_URL])(
  'PersonalHome reads the whole tagged list %s',
  async url => {
    const home = viewFor('grampsjs-personal-home')
    checkRows(await home._get(url))
  }
)

it('PersonalHome gets all cached face media', async () => {
  const home = viewFor('grampsjs-personal-home')
  checkRows(
    await home._get(
      '/api/media/?handles=' + handles.join(',') + '&extend=tag_list'
    )
  )
})

it('MemberHome keeps the requested order across batches', async () => {
  const home = viewFor('grampsjs-member-home')
  checkRows(await home._people([...handles].reverse()), [...rows].reverse())
})

it('linked users get all their people', async () => {
  const people = await fetchLinkedPeople({apiGet: vi.fn(capped)}, handles)
  checkRows(Object.values(people))
})

it('RecordChanges resolves every record', async () => {
  const list = viewFor('grampsjs-record-changes')
  await list._fetchRecords(
    handles.map(handle => ({
      handle,
      type: 'update',
      objClass: 'person',
      rows: [],
    }))
  )
  checkRows(Object.values(list._objects))
})

it('the shared tag cache includes all tags', async () => {
  const result = await fetchAllTags({apiGet: vi.fn(capped)})
  checkRows(result.data)
})

it.each([GrampsjsFilterTags, GrampsjsMediaStatus, GrampsjsMediaFileStatus])(
  '%p loads all entries',
  async View => {
    const view = viewFor(View)
    await view._updateGetData(view.getUrl())
    checkRows(view._data.data)
  }
)

it('written stories also work below the default cap', async () => {
  const stories = await loadWrittenStories(
    url => capped(url.replace('handles=', 'pagesize=40&handles=')),
    'en'
  )
  checkRows(stories)
})

it('a failed later page never becomes a complete task list', async () => {
  const view = viewFor(
    GrampsjsViewTasks,
    vi
      .fn(capped)
      .mockImplementationOnce(capped)
      .mockResolvedValueOnce({error: 'Unavailable'})
  )
  await view._fetchData()
  expect(view.error).toBe(true)
  expect(view._data).toEqual([])
})

const tooLarge = {
  error: 'Too large',
  errorDetail: {status: 422, response: {error: {type: 'chart_too_large'}}},
}
const message = 'This chart is too large. Please choose fewer generations.'
it.each([GrampsjsViewTree, GrampsjsConnectionChart])(
  '%p displays the chart limit locally',
  async View => {
    const view = viewFor(View, vi.fn().mockResolvedValue(tooLarge))
    const container = document.createElement('div')
    if (view instanceof GrampsjsViewTree) {
      view.grampsId = 'I1'
      await view._fetchData('/api/people/')
      render(view.renderChart(), container)
    } else {
      view.grampsId1 = 'I1'
      view.grampsId2 = 'I2'
      await view._updateData()
      render(view.render(), container)
    }
    expect(container.textContent).toContain(message)
    expect(view.error).toBe(false)
    view.appState.apiGet.mockResolvedValue({data: []})
    if (view instanceof GrampsjsViewTree) {
      await view._fetchData('/api/people/?smaller')
      render(view.renderChart(), container)
    } else {
      await view._updateData()
      render(view.render(), container)
    }
    expect(container.textContent).not.toContain(message)
  }
)

it('Timeline keeps the family filter available when the chart is too large', async () => {
  const view = viewFor(
    GrampsjsViewTimeline,
    vi.fn().mockResolvedValue(tooLarge)
  )
  view._activeFilter = {object_type: 'person', object: rows[0]}
  view._personFilterMode = 'ancestors'
  await view._fetchPersonEvents()
  const container = document.createElement('div')
  render(view.renderContent(), container)
  expect(container.querySelector('grampsjs-pill-toggle')).toBeTruthy()
  expect(container.querySelector('grampsjs-timeline').chartError).toBe(message)
})

it('MemberHome reads through a smaller news cap until the first screen is ready', async () => {
  const news = rows.map((row, i) => ({
    timestamp: (205 - i) * 86400,
    changes: [{obj_class: 'Person', trans_type: 1, obj_handle: row.handle}],
  }))
  const home = viewFor(
    'grampsjs-member-home',
    vi.fn(async url => {
      if (!url.startsWith('/api/news/')) return capped(url)
      const params = new URL(url, 'https://example.invalid').searchParams
      const start = (Number(params.get('page')) - 1) * 3
      return {data: news.slice(start, start + 3), total_count: '205'}
    })
  )
  await home._loadNews()
  expect(home._news.length).toBeGreaterThan(6)
  expect(home._news.length).toBeLessThan(20)
  expect(
    home.appState.apiGet.mock.calls.slice(0, -1).map(([url]) => url)
  ).toEqual([
    '/api/news/?page=1&pagesize=100',
    '/api/news/?page=2&pagesize=3',
    '/api/news/?page=3&pagesize=3',
  ])
  expect(home.appState.apiGet.mock.lastCall[0]).toContain('profile=name')
  expect(home.appState.apiGet.mock.lastCall[0]).not.toContain(
    'extend=media_list'
  )
})

const mediaAdded = handle => ({
  obj_class: 'Media',
  trans_type: 0,
  obj_handle: handle,
})
const personEdited = handle => ({
  obj_class: 'Person',
  trans_type: 1,
  obj_handle: handle,
})
const newsItem = (...changes) => ({
  timestamp: 1234,
  user: {name: 'iris_test', full_name: 'Iris Thorne'},
  changes,
})

function homeWithNews(news, lookup) {
  return viewFor(
    'grampsjs-member-home',
    vi.fn(async url => {
      if (url.startsWith('/api/news/'))
        return {data: news, total_count: String(news.length)}
      return lookup(url)
    })
  )
}

function newsPage(url, rows, cap = 200) {
  const query = new URLSearchParams(url.split('?')[1])
  const size = Math.min(cap, Number(query.get('pagesize')))
  const start = (Number(query.get('page')) - 1) * size
  return {
    data: rows.slice(start, start + size),
    total_count: String(rows.length),
  }
}

it.each([100, 150, 200])(
  'MemberHome stops at the first 100 rows with a news cap of %i',
  async cap => {
    const people = rows.slice(0, 7)
    const history = Array.from({length: 1000}, (_, i) => ({
      timestamp: (1000 - i) * 86400,
      changes: i < people.length ? [personEdited(people[i].handle)] : [],
    }))
    history[99].changes = [mediaAdded('recent-photo')]
    history[100].changes = [mediaAdded('old-photo'), personEdited('old-person')]
    history[101].changes = [mediaAdded('old-managed-photo')]
    const apiGet = vi.fn(async url => {
      if (url.startsWith('/api/news/')) return newsPage(url, history, cap)
      if (url.startsWith('/api/media/'))
        return {data: [{handle: 'recent-photo', mime: 'image/jpeg'}]}
      return {data: people}
    })
    const home = viewFor('grampsjs-member-home', apiGet)
    home.appState.permissions = {canViewPrivate: true}
    home.appState.hiddenPhotos = {
      managed: ['old-managed-photo'],
      handles: [],
      checksums: [],
    }
    await home._loadNews()

    expect(apiGet.mock.calls.map(([url]) => url)).toEqual([
      '/api/news/?page=1&pagesize=100',
      '/api/media/?handles=recent-photo&keys=handle,mime&pagesize=1',
      `/api/people/?handles=${handles
        .slice(0, 7)
        .join(',')}&locale=en&profile=name&keys=handle,gramps_id,profile`,
    ])
    const container = document.createElement('div')
    render(home._renderNews(), container)
    expect(
      Array.from(container.querySelectorAll('#news a'), a =>
        a.getAttribute('href')
      )
    ).toEqual(people.slice(0, 6).map(person => '/person/' + person.gramps_id))
    expect(home._news.map(({kind}) => kind)).toEqual([
      ...people.map(() => 'page'),
      'photo',
    ])
    expect(home._deferredPhotos).toEqual([])
  }
)

const newsPaths = [
  '/api/news/?page=1&pagesize=100',
  '/api/news/?page=2&pagesize=100',
  ...[2, 3, 4, 5].map(page => `/api/news/?page=${page}&pagesize=200`),
]

it.each([
  [0, 1],
  [1, 1],
  [99, 1],
  [100, 1],
  [101, 2],
  [200, 2],
  [201, 3],
  [660, 5],
  [999, 6],
  [1000, 6],
  [1092, 6],
])(
  'MemberHome reads a history of %i rows in %i requests',
  async (length, requests) => {
    const history = Array.from({length}, (_, i) =>
      newsItem({obj_class: 'Family', trans_type: 1, obj_handle: `family-${i}`})
    )
    const apiGet = vi.fn(async url => newsPage(url, history))
    const home = viewFor('grampsjs-member-home', apiGet)
    await home._loadNews()

    const count = Math.min(length, 1000)
    expect(home._news).toMatchObject(
      count ? [{kind: 'family', count, partial: count < length}] : []
    )
    expect(apiGet.mock.calls.map(([url]) => url)).toEqual(
      newsPaths.slice(0, requests)
    )
  }
)

it.each([
  [60, 60],
  [100, 100],
  [101, 101],
  [660, 660],
  [1000, 1000],
  [1092, 1020],
])(
  'MemberHome keeps a server page size of 60 for a history of %i rows',
  async (length, count) => {
    const history = Array.from({length}, (_, i) =>
      newsItem({obj_class: 'Family', trans_type: 1, obj_handle: `family-${i}`})
    )
    const apiGet = vi.fn(async url => newsPage(url, history, 60))
    const home = viewFor('grampsjs-member-home', apiGet)
    await home._loadNews()

    expect(home._news).toMatchObject([
      {kind: 'family', count, partial: count < length},
    ])
    expect(apiGet.mock.calls.map(([url]) => url)).toEqual([
      newsPaths[0],
      ...Array.from(
        {length: Math.ceil(count / 60) - 1},
        (_, i) => `/api/news/?page=${i + 2}&pagesize=60`
      ),
    ])
  }
)

it.each([
  [100, 2],
  [200, 3],
])(
  'MemberHome stops after seven stories starting at row index %i',
  async (start, requests) => {
    const history = Array.from({length: 660}, (_, i) => ({
      timestamp: (660 - i) * 86400,
      changes: i >= start && i < start + 7 ? [personEdited('h1')] : [],
    }))
    history[start + 100].changes = [mediaAdded('older-photo')]
    const apiGet = vi.fn(async url =>
      url.startsWith('/api/news/') ? newsPage(url, history) : {data: [rows[1]]}
    )
    const home = viewFor('grampsjs-member-home', apiGet)
    await home._loadNews()

    expect(
      home._news.map(({handle, timestamp}) => [handle, timestamp])
    ).toEqual(
      history.slice(start, start + 7).map(({timestamp}) => ['h1', timestamp])
    )
    expect(apiGet.mock.calls.map(([url]) => url)).toEqual([
      ...newsPaths.slice(0, requests),
      '/api/people/?handles=h1&locale=en&profile=name&keys=handle,gramps_id,profile',
    ])
  }
)

const noteEdited = handle => ({...personEdited(handle), obj_class: 'Note'})

function denseNews(lastRow) {
  const history = Array.from({length: 100}, () => newsItem())
  history[0] = {
    ...newsItem(
      ...Array.from({length: 4901}, (_, index) => noteEdited(`note-${index}`))
    ),
    partial: true,
    timestamp: 90000,
  }
  history.push(lastRow)
  return url => {
    const result = newsPage(url, history)
    // A page spanning both hundreds used to leave only one slot for row 101.
    if (result.data.length > 100)
      result.data[100] = {
        ...lastRow,
        changes: lastRow.changes.slice(0, 1),
        partial: true,
      }
    return result
  }
}

it.each(['failed', 'pending'])(
  'MemberHome hides the photo count after a dense page when visibility is %s',
  async photoStatus => {
    const read = denseNews(
      newsItem(mediaAdded('portrait'), {
        ...personEdited('hidden-person'),
        trans_type: 0,
      })
    )
    const apiGet = vi.fn(async url =>
      url.startsWith('/api/news/') ? read(url) : {data: []}
    )
    const home = viewFor('grampsjs-member-home', apiGet)
    home.appState.photoStatus = photoStatus
    await home._loadNews()

    expect(home._news).toEqual([])
    const container = document.createElement('div')
    render(home._renderNews(), container)
    expect(container.querySelectorAll('#news li')).toHaveLength(0)
    expect(apiGet.mock.calls.map(([url]) => url)).toEqual([
      ...newsPaths.slice(0, 2),
      '/api/people/?handles=hidden-person&locale=en&profile=name&keys=handle,gramps_id,profile',
    ])
  }
)

it('MemberHome finds the person after a Note at row 101 following a dense page', async () => {
  const read = denseNews(newsItem(noteEdited('last-note'), personEdited('h1')))
  const apiGet = vi.fn(async url =>
    url.startsWith('/api/news/') ? read(url) : {data: [rows[1]]}
  )
  const home = viewFor('grampsjs-member-home', apiGet)
  await home._loadNews()

  expect(home._news).toMatchObject([{kind: 'page', handle: 'h1', count: 1}])
  expect(apiGet.mock.calls.map(([url]) => url)).toEqual([
    ...newsPaths.slice(0, 2),
    '/api/people/?handles=h1&locale=en&profile=name&keys=handle,gramps_id,profile',
  ])
})

it('MemberHome preserves news and lookup order across page sizes', async () => {
  const history = Array.from({length: 660}, (_, index) => ({
    ...newsItem(),
    timestamp: (660 - index) * 86400,
  }))
  const changes = [
    [99, personEdited('h1')],
    [100, mediaAdded('portrait')],
    [149, mediaAdded('hidden')],
    [150, mediaAdded('recording')],
    [599, personEdited('h2')],
    [659, personEdited('h3')],
  ]
  for (const [index, change] of changes) history[index].changes = [change]
  const apiGet = vi.fn(async url => {
    if (url.startsWith('/api/news/')) return newsPage(url, history)
    if (url.startsWith('/api/media/'))
      return {
        data: [
          {handle: 'recording', mime: 'audio/mpeg'},
          {handle: 'portrait', mime: 'image/jpeg'},
        ],
      }
    return {data: [rows[3], rows[2], rows[1]]}
  })
  const home = viewFor('grampsjs-member-home', apiGet)
  home.appState.hiddenPhotos = {handles: ['hidden'], checksums: []}
  await home._loadNews()

  expect(
    home._news.map(({kind, handle, count}) => [kind, handle, count])
  ).toEqual([
    ['page', 'h1', 1],
    ['photo', undefined, 1],
    ['voice', undefined, 1],
    ['page', 'h2', 1],
    ['page', 'h3', 1],
  ])
  expect(Object.keys(home._newsPeople)).toEqual(['h1', 'h2', 'h3'])
  expect(apiGet.mock.calls.slice(-2).map(([url]) => url)).toEqual([
    '/api/media/?handles=portrait,recording&keys=handle,mime&pagesize=2',
    '/api/people/?handles=h1,h2,h3&locale=en&profile=name&keys=handle,gramps_id,profile',
  ])
})

it('MemberHome reports an incomplete history after a truncated wide page', async () => {
  const history = Array.from({length: 500}, () => newsItem())
  const get = vi.fn(async url => {
    const result = newsPage(url, history)
    if (url === newsPaths[2]) result.data.pop()
    return result
  })
  const home = viewFor('grampsjs-member-home', get)
  await expect(home._readNews(get)).resolves.toEqual({
    error: 'The list could not be loaded. Please try again.',
  })
})

it('MemberHome looks up the clip before people and keeps its person link', async () => {
  const home = homeWithNews(
    [newsItem(mediaAdded('clip'), personEdited('p1'))],
    url =>
      url.startsWith('/api/media/')
        ? {data: [{handle: 'clip', mime: 'audio/ogg'}]}
        : {
            data: [
              {
                handle: 'p1',
                gramps_id: 'I1',
                profile: {name_given: 'Bram', name_surname: 'Wren'},
              },
            ],
          }
  )
  await home._loadNews()

  expect(home.appState.apiGet.mock.calls.map(([url]) => url)).toEqual([
    expect.stringMatching(/^\/api\/news\//),
    '/api/media/?handles=clip&keys=handle,mime&pagesize=1',
    expect.stringMatching(/^\/api\/people\/\?handles=p1&/),
  ])
  const container = document.createElement('div')
  render(home._renderNews(), container)
  expect(container.querySelector('a[href="/person/I1"]').textContent).toContain(
    'Iris Thorne added a voice clip of Bram Wren.'
  )
})

it('MemberHome keeps a clip with no readable person and defaults an omitted media record to photo', async () => {
  const home = homeWithNews(
    [
      newsItem(
        mediaAdded('clip'),
        mediaAdded('omitted'),
        personEdited('hidden')
      ),
    ],
    url =>
      url.startsWith('/api/media/')
        ? {data: [{handle: 'clip', mime: 'audio/wav'}], total_count: '1'}
        : {data: []}
  )
  await home._loadNews()

  const container = document.createElement('div')
  render(home._renderNews(), container)
  expect(container.querySelectorAll('li')).toHaveLength(2)
  expect(container.textContent).toContain('Iris Thorne added a voice clip.')
  expect(container.textContent).toContain('Iris Thorne added a photo.')
  expect(container.querySelector('a')).toBeNull()
  expect(container.querySelector('grampsjs-img')).toBeNull()
})

it.each([
  [
    'ready',
    true,
    'clip,ordinary,service',
    [
      ['photo', 1],
      ['voice', 1],
      ['photo', 1],
    ],
  ],
  [
    'pending',
    false,
    'clip,ordinary,suggested,unfinished,taken-down,alias,service',
    [['voice', 1]],
  ],
  [
    'failed',
    false,
    'clip,ordinary,suggested,unfinished,taken-down,alias,service',
    [
      ['photo', 5],
      ['voice', 1],
      ['photo', 1],
    ],
  ],
  [
    'failed',
    true,
    'clip,ordinary,service',
    [
      ['photo', 1],
      ['voice', 1],
      ['photo', 1],
    ],
  ],
])(
  'MemberHome renders visible news with photo status %s and a saved list %s',
  async (photoStatus, hasList, handles, news) => {
    const home = homeWithNews(
      [
        newsItem(
          mediaAdded('clip'),
          mediaAdded('ordinary'),
          mediaAdded('suggested'),
          mediaAdded('unfinished'),
          mediaAdded('taken-down'),
          {...mediaAdded('alias'), new_data: {checksum: 'hidden-checksum'}}
        ),
        {...newsItem(mediaAdded('service')), user: {name: 'companion-service'}},
      ],
      () => ({data: [{handle: 'clip', mime: 'audio/ogg'}]})
    )
    home.appState = {
      ...home.appState,
      photoStatus,
      hiddenPhotos: hasList
        ? {
            handles: ['taken-down'],
            checksums: ['hidden-checksum'],
            managed: ['suggested', 'unfinished'],
          }
        : null,
    }
    await home._loadNews()
    expect(home.appState.apiGet.mock.lastCall[0]).toBe(
      `/api/media/?handles=${handles}&keys=handle,mime&pagesize=${
        handles.split(',').length
      }`
    )
    expect(home._news.map(({kind, count}) => [kind, count])).toEqual(news)
    const container = document.createElement('div')
    render(home._renderNews(), container)
    expect(container.querySelectorAll('li')).toHaveLength(news.length)
    expect(container.textContent).toContain('Iris Thorne added a voice clip.')
  }
)

it.each(['returns an error', 'rejects'])(
  'MemberHome falls back to photos when an optional media lookup %s',
  async failure => {
    const home = homeWithNews([newsItem(mediaAdded('clip'))], () => {
      if (failure === 'rejects') throw new Error('Unavailable')
      return {error: 'Unavailable'}
    })
    await home._loadNews()

    expect(home.appState.apiGet).toHaveBeenLastCalledWith(
      expect.stringMatching(/^\/api\/media\//),
      expect.objectContaining({background: true})
    )
    expect(home._news).toMatchObject([{kind: 'photo', count: 1}])
  }
)

it('MemberHome shows media news on a reading refusal and resumes people without replaying media', async () => {
  const auth = {claims: {sub: 'reader'}, session: {}}
  const home = homeWithNews(
    [newsItem(mediaAdded('clip'), personEdited('p1'))],
    url => {
      if (url.startsWith('/api/media/'))
        auth.readingBlock = {code: 'member_break'}
      return auth.readingBlock
        ? {error: 'break'}
        : {data: [{handle: 'p1', gramps_id: 'I1'}]}
    }
  )
  home.appState.auth = auth
  await home._loadNews()

  expect(home._news).toMatchObject([{kind: 'photo', count: 1}])
  expect(home._newsPeople).toEqual({})
  auth.readingBlock = null
  home._resumeReading({detail: {auth}})
  await vi.waitFor(() => expect(home._newsPeople.p1?.gramps_id).toBe('I1'))
  expect(
    home.appState.apiGet.mock.calls.map(([url]) => url.split('?')[0])
  ).toEqual(['/api/news/', '/api/media/', '/api/people/', '/api/people/'])
})

it('MemberHome does not repeat an optional media refusal on reading resume when news is already ready', async () => {
  const auth = {claims: {sub: 'reader'}, session: {}}
  const home = homeWithNews([newsItem(mediaAdded('clip'))], () => {
    auth.readingBlock = {code: 'member_break'}
    return {error: 'break'}
  })
  home.appState.auth = auth
  await home._loadNews()
  expect(home._news).toMatchObject([{kind: 'photo', count: 1}])
  expect(auth.readingBlock).toEqual({code: 'member_break'})
  auth.readingBlock = null
  home._resumeReading({detail: {auth}})
  expect(
    home.appState.apiGet.mock.calls.map(([url]) => url.split('?')[0])
  ).toEqual(['/api/news/', '/api/media/'])
})

it('MemberHome looks up at most five batches of 100 unique media handles, newest first', async () => {
  const media = Array.from({length: 515}, (_, i) => `m${i}`)
  const home = homeWithNews(
    [
      {
        ...newsItem(mediaAdded('skipped'), {
          ...personEdited('p1'),
          trans_type: 0,
        }),
        timestamp: 90300,
      },
      {...newsItem(mediaAdded('undone')), undo: true, timestamp: 90200},
      {...newsItem(...media.slice(0, 250).map(mediaAdded)), timestamp: 90100},
      newsItem(mediaAdded(media[0]), ...media.slice(250).map(mediaAdded)),
    ],
    url => {
      const params = new URL(url, 'https://example.invalid').searchParams
      return url.startsWith('/api/media/')
        ? {
            data: params
              .get('handles')
              .split(',')
              .slice(0, Number(params.get('pagesize')))
              .map(handle => ({handle, mime: 'audio/ogg'})),
          }
        : {data: [{handle: 'p1', gramps_id: 'I1'}]}
    }
  )
  await home._loadNews()

  const lookups = home.appState.apiGet.mock.calls
    .map(([url]) => url)
    .filter(url => url.startsWith('/api/media/'))
    .map(url => new URL(url, 'https://example.invalid').searchParams)
  expect(lookups.map(params => params.get('pagesize'))).toEqual(
    Array(5).fill('100')
  )
  expect(lookups.flatMap(params => params.get('handles').split(','))).toEqual(
    media.slice(0, 500)
  )
  expect(
    home._news.filter(({kind}) => kind === 'voice').map(({count}) => count)
  ).toEqual([250, 251])
  expect(home._news.filter(({kind}) => kind === 'photo')).toMatchObject([
    {count: 15},
  ])
})

it('MemberHome skips the media lookup when no transaction qualifies', async () => {
  const home = homeWithNews(
    [
      newsItem(mediaAdded('hiddenByPerson'), {
        ...personEdited('p1'),
        trans_type: 0,
      }),
      newsItem({...mediaAdded('edited'), trans_type: 1}),
      {...newsItem(mediaAdded('undone')), undo: true},
    ],
    () => ({data: [{handle: 'p1', gramps_id: 'I1'}]})
  )
  await home._loadNews()
  expect(
    home.appState.apiGet.mock.calls.map(([url]) => url.split('?')[0])
  ).toEqual(['/api/news/', '/api/people/'])
  expect(home._news.map(({kind}) => kind)).toEqual(['person', 'pictures'])
})

it.each(['session', 'account', 'hidden photos'])(
  'MemberHome ends its read and skips people if %s changes during the media lookup',
  async reason => {
    const auth = {claims: {sub: 'reader'}, session: {}}
    const home = homeWithNews(
      [newsItem(mediaAdded('clip'), personEdited('p1'))],
      url => {
        if (url.startsWith('/api/media/')) {
          if (reason === 'session') auth.session = {}
          if (reason === 'account') auth.claims = {sub: 'other'}
          if (reason === 'hidden photos')
            home.appState = {
              ...home.appState,
              hiddenPhotos: {handles: ['clip'], checksums: []},
            }
          return {data: [{handle: 'clip', mime: 'audio/ogg'}]}
        }
        return {data: [{handle: 'p1', gramps_id: 'I1'}]}
      }
    )
    home.appState.auth = auth
    const previous = [{handle: 'old'}]
    home._news = previous
    await home._loadNews()

    expect(
      home.appState.apiGet.mock.calls.map(([url]) => url.split('?')[0])
    ).toEqual(['/api/news/', '/api/media/'])
    expect(home._news).toBe(previous)
    expect(home._newsPeople).toEqual({})
  }
)

it('Search counts pages using the effective page size', async () => {
  const view = viewFor(
    GrampsjsViewSearch,
    vi.fn().mockResolvedValue({
      data: rows.slice(0, 10).map(object => ({object, object_type: 'person'})),
      total_count: '205',
    })
  )
  view._query = 'x'
  await view._executeSearch()
  expect(view._pages).toBe(21)
})

it('Object lists use the smaller server page size for the page count', async () => {
  const view = viewFor(
    GrampsjsViewPlaces,
    vi.fn().mockResolvedValue({
      data: rows.slice(0, 10).map(row => ({...row, name: {value: ''}})),
      total_count: '205',
    })
  )
  Object.defineProperty(view, '_filters', {value: {filters: []}})
  view._fetchData()
  await vi.waitFor(() => expect(view._pages).toBe(21))
  expect(view._pageSize).toBe(10)
})

it('retains a complete note list and resumes only the failed batch', async () => {
  const view = viewFor(GrampsjsViewObjectNotes)
  view.appState.auth = {claims: {sub: 'reader'}, session: {}}
  view.handles = handles
  view.active = true
  document.body.append(view)
  await vi.waitFor(() => checkRows(view._data))
  const {auth, apiGet} = view.appState
  apiGet.mockClear()
  apiGet.mockImplementation(async url => {
    if (url.includes('h100') && auth.readingBlock) return {error: 'break'}
    return capped(url)
  })
  auth.readingBlock = {code: 'member_break'}
  view._updateData()
  await vi.waitFor(() => expect(view.loading).toBe(false))
  checkRows(view._data)
  auth.readingBlock = null
  window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth}}))
  await vi.waitFor(() => expect(apiGet).toHaveBeenCalledTimes(4))
  expect(apiGet.mock.calls[2][0]).toContain('h100')
  checkRows(view._data)
  view.remove()
})

it.each(['ancestors', 'enclosed'])(
  'retries the interrupted %s filter on resume',
  async mode => {
    const view = viewFor(GrampsjsViewTimeline)
    const auth = {readingBlock: {code: 'member_break'}}
    view.appState.auth = auth
    view.active = true
    const person = mode === 'ancestors'
    view._activeFilter = {
      object_type: person ? 'person' : 'place',
      object: rows[0],
    }
    view._personFilterMode = mode
    view._placeFilterMode = mode
    const fetchFilter = person ? '_fetchPersonEvents' : '_fetchEnclosedPlaces'
    view.appState.apiGet.mockResolvedValueOnce({error: 'break'})
    await view[fetchFilter]()
    auth.readingBlock = null
    view._resumeReading({detail: {auth}})
    await vi.waitFor(() =>
      expect(
        person ? view._filterEventHandles : view._filterPlaceHandles
      ).toBeInstanceOf(Set)
    )
  }
)

it('keeps the previous news on a refused person lookup', async () => {
  const home = viewFor(
    'grampsjs-member-home',
    vi.fn(async url =>
      url.startsWith('/api/news/')
        ? {
            data: [
              {
                timestamp: 1234,
                changes: [
                  {obj_class: 'Person', trans_type: 1, obj_handle: 'h1'},
                ],
              },
            ],
          }
        : {error: 'break'}
    )
  )
  const news = [{handle: 'old'}]
  home._news = news
  await home._loadNews()
  expect(home._news).toBe(news)
})

it('keeps the map filter pending on a failed second family batch', async () => {
  const view = viewFor(GrampsjsViewMap)
  const family = {event_ref_list: handles.map(ref => ({ref}))}
  view._personFilter = {person: rows[0], eventHandles: null}
  view.appState.apiGet
    .mockResolvedValueOnce({
      data: {extended: {families: [family], events: [rows[0]]}},
    })
    .mockResolvedValueOnce({data: rows.slice(0, 100)})
    .mockResolvedValueOnce({error: 'break'})
  expect(await view._loadPersonDetails(view._personFilter)).toBeNull()
})

it('ignores a failed old blog page and its loading flag', async () => {
  const view = viewFor(GrampsjsViewBlog)
  view._postIndex = {posts: Promise.resolve(rows)}
  let release
  view.appState.apiGet.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve
      })
  )
  const first = view._fetchData()
  await Promise.resolve()
  view._page = 2
  await view._fetchData()
  const shown = view._dataSources
  release({error: 'old'})
  await first
  expect(view.error).toBe(false)
  expect(view._dataSources).toBe(shown)
  expect(view.loading).toBe(false)
})

it('does not automatically repeat the same failed blog batch twice', async () => {
  const view = viewFor(GrampsjsViewBlog)
  view.active = true
  const auth = {claims: {sub: 'reader'}, session: {}}
  view.appState.auth = auth
  view.appState.apiGet.mockImplementation(async url => {
    if (url.includes('page=2')) {
      auth.readingBlock = {code: 'member_break'}
      return {error: 'break'}
    }
    return capped(url)
  })
  await view._fetchData()
  for (let i = 0; i < 2; i += 1) {
    auth.readingBlock = null
    view._resumeReading({detail: {auth}})
    // eslint-disable-next-line no-await-in-loop
    await vi.waitFor(() => expect(view.loading).toBe(false))
    expect(view.appState.apiGet).toHaveBeenCalledTimes(3)
  }
})

it('retries a blocked note reload without clearing the last good list', async () => {
  const view = viewFor(GrampsjsViewObjectNotes)
  const auth = {claims: {sub: 'reader'}, session: {}}
  view.appState.auth = auth
  view.handles = handles
  view.active = true
  await view._updateData()
  view.appState.apiGet.mockClear()
  auth.readingBlock = {code: 'member_break'}
  view.appState.apiGet
    .mockResolvedValueOnce({data: rows.slice(0, 100)})
    .mockResolvedValueOnce({error: 'break'})
  await view._reloadNotes()
  checkRows(view._data)
  auth.readingBlock = null
  view._resumeReading({detail: {auth}})
  await vi.waitFor(() => expect(view.appState.apiGet).toHaveBeenCalledTimes(4))
  expect(view.appState.apiGet.mock.calls[2][0]).toContain('h100')
})

it('does not replay the news pages after a person lookup is refused', async () => {
  const auth = {claims: {sub: 'reader'}, session: {}}
  const news = [
    {
      timestamp: 1234,
      changes: [{obj_class: 'Person', trans_type: 1, obj_handle: 'h1'}],
    },
  ]
  const home = viewFor(
    'grampsjs-member-home',
    vi.fn(async url => {
      if (url.startsWith('/api/news/')) return {data: news, total_count: '1'}
      if (auth.readingBlock) return {error: 'break'}
      return capped(url)
    })
  )
  home.appState.auth = auth
  auth.readingBlock = {code: 'member_break'}
  await home._loadNews()
  auth.readingBlock = null
  await home._loadNews()
  expect(
    home.appState.apiGet.mock.calls.filter(([url]) =>
      url.startsWith('/api/news/')
    )
  ).toHaveLength(1)
  expect(home._news).toHaveLength(1)
})

it('restarts Home news once when the total changes on the second page', async () => {
  const before = Array.from({length: 101}, () => newsItem(personEdited('h1')))
  const after = Array.from({length: 102}, () => newsItem(personEdited('h2')))
  let changed = false
  const apiGet = vi.fn(async url => {
    if (!url.startsWith('/api/news/')) return {data: [rows[2]]}
    const result = newsPage(url, changed ? after : before)
    changed = true
    return result
  })
  const home = viewFor('grampsjs-member-home', apiGet)
  await home._loadNews()
  expect(home._news).toMatchObject([{handle: 'h2', kind: 'page'}])
  expect(apiGet.mock.calls.map(([url]) => url)).toEqual([
    '/api/news/?page=1&pagesize=100',
    '/api/news/?page=2&pagesize=100',
    '/api/news/?page=1&pagesize=100',
    '/api/news/?page=2&pagesize=100',
    '/api/people/?handles=h2&locale=en&profile=name&keys=handle,gramps_id,profile',
  ])
})
