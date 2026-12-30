// Offline People and Map UAT against an invented API. Build dist first.
// PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node test/browser/own-family.mjs people
// Use 'map' for the map cases, or 'fixtures' to check the API without launching.
// Optional filters go after the screenshot folder: map /tmp/map-shots 360 dark
import assert from 'node:assert/strict'
import {mkdir, readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve as resolvePath, sep} from 'node:path'
import {Readable} from 'node:stream'

const root = resolvePath(process.env.DIST ?? 'dist')
const [part = 'people', folder = '/tmp/own-family-shots', widthArg, themeArg] =
  process.argv.slice(2)
const widths = widthArg ? [Number(widthArg)] : [360, 390, 1280]
const themes = themeArg ? [themeArg] : ['light', 'dark']
assert(
  ['people', 'map', 'fixtures'].includes(part),
  'Use people, map, or fixtures'
)
assert(
  widths.every(width => [360, 390, 1280].includes(width)),
  'Use width 360, 390, or 1280'
)
assert(
  themes.every(theme => ['light', 'dark'].includes(theme)),
  'Use theme light or dark'
)

const person = (n, given, surname) => ({
  handle: `handle-${n}`,
  gramps_id: `I${n}`,
  primary_name: {first_name: given, surname_list: [{surname}]},
  profile: {name_given: given, name_surname: surname},
  change: 1700000000 + n,
  media_list: [],
})
const me = {...person(1, 'Rowan', 'Finch'), gramps_id: 'I/fixture #1'}
const outsider = person(4200, 'Ash', 'Tern')
const family = [me, person(2, 'Wren', 'Finch')].concat(
  Array.from({length: 25}, (_, i) => person(i + 3, `Cousin ${i + 1}`, 'Finch'))
)
const tree = [
  outsider,
  ...family,
  ...Array.from({length: 4172}, (_, i) =>
    person(i + 28, `Person ${i + 28}`, 'Tern')
  ),
]
const mapPlaces = [
  {handle: 'place-family', name: 'Finch Hollow', lat: 44, long: -94},
  {handle: 'place-story', name: 'Wren Ford', lat: 45, long: -94},
  {handle: 'place-other', name: 'Tern Harbor', lat: 47, long: -91},
]
const date = year => ({
  calendar: 0,
  modifier: 0,
  quality: 0,
  dateval: [1, 1, year, false],
  sortval: 1,
  text: '',
})
const mapEvents = [
  {
    handle: 'event-family',
    place: 'place-family',
    date: date(1900),
    type: {string: 'Birth', value: 12},
  },
  {
    handle: 'story-family',
    place: 'place-story',
    date: date(1925),
    type: {string: 'Story', value: 0},
  },
  {
    handle: 'event-other',
    place: 'place-other',
    date: date(1975),
    type: {string: 'Death', value: 13},
  },
  {
    handle: 'story-other',
    place: 'place-other',
    date: date(1960),
    type: {string: 'Story', value: 0},
  },
]
const mapPeople = [
  {
    handle: me.handle,
    event_ref_list: [{ref: 'event-family'}],
    family_list: [],
    parent_family_list: ['family-finches'],
  },
  {
    handle: family[1].handle,
    event_ref_list: [{ref: 'story-family'}],
    family_list: ['family-finches'],
    parent_family_list: [],
  },
  {
    handle: outsider.handle,
    event_ref_list: [{ref: 'event-other'}, {ref: 'story-other'}],
    family_list: ['family-terns'],
    parent_family_list: [],
  },
]
const mapFamilies = [
  {
    handle: 'family-finches',
    father_handle: family[1].handle,
    mother_handle: '',
    child_ref_list: [{ref: me.handle}],
    event_ref_list: [],
  },
  {
    handle: 'family-terns',
    father_handle: outsider.handle,
    mother_handle: '',
    child_ref_list: [],
    event_ref_list: [],
  },
]
const mediaRules = {
  rules: [{name: 'HasAttribute', values: ['map:bounds', '*'], regex: true}],
}
const tour = {
  key: 'river',
  title: 'The river tour',
  summary: 'Two stops along the river.',
  stops: [mapPlaces[0], mapPlaces[2]].map(({handle, name}) => ({
    handle,
    name,
    type: 'place',
    gramps_id: handle,
    place: handle,
    line: 'A stop on the river.',
    sure: 'documented',
  })),
}
const mapRoutes = {
  coordinates: ['/api/places/coordinates/', null, mapPlaces, 2],
  people: [
    '/api/people/',
    'handle,event_ref_list,family_list,parent_family_list',
    mapPeople,
    2,
  ],
  families: [
    '/api/families/',
    'handle,father_handle,mother_handle,child_ref_list,event_ref_list',
    mapFamilies,
    1,
  ],
  events: ['/api/events/', 'date,handle,place,type', mapEvents, 2],
  tags: [
    '/api/events/',
    'handle,extended',
    mapEvents
      .filter(event => event.type.string === 'Story')
      .map(({handle}) => ({
        handle,
        extended: {tags: [{handle: 'tag-map', name: 'Map highlight'}]},
      })),
    1,
  ],
  layers: [
    '/api/media/',
    null,
    [
      {
        handle: 'shared-layer',
        checksum: 'invented',
        desc: 'Shared overlay',
        mime: 'image/png',
        attribute_list: [{type: 'map:bounds', value: '[[-95,43],[-90,48]]'}],
      },
    ],
    1,
  ],
}

const accounts = {
  linked: {handle: me.handle, role: 1},
  unlinked: {handle: null, role: 1},
  guest: {handle: null, role: 0},
}
const issue = sub =>
  `fixture.${Buffer.from(
    JSON.stringify({
      sub,
      tree: 'invented-tree',
      exp: 9999999999,
      permissions: accounts[sub].role
        ? ['EditOwnUser', 'ViewPrivate']
        : ['EditOwnUser'],
    })
  ).toString('base64url')}.fixture`

const subjects = new Map(
  Object.keys(accounts).map(sub => [`Bearer ${issue(sub)}`, sub])
)

const mime = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
}
const metadata = {
  gramps_webapi: {version: '3.27.0'},
  database: {schema: '21.0.0', actual_schema: '21', name: 'Finches'},
  locale: {language: 'en'},
  search: {},
  object_counts: {people: tree.length, families: 2, events: 3},
}
const identityPeople = [me, outsider].map(item => ({
  handle: item.handle,
  gramps_id: item.gramps_id,
  name: `${item.profile.name_given} ${item.profile.name_surname}`,
  also: [],
  parents: [],
  partners: [],
}))
const listRule = (name, value) =>
  JSON.stringify({rules: [{name, values: [value]}]})
const menuRules = {
  '/api/sources/': ['Blog', 'ToDo'].map(tag => listRule('HasTag', tag)),
  '/api/people/': [listRule('HasAssociationType', 'DNA')],
}
const homeBlogRule = menuRules['/api/sources/'][0]
const linkedPersonKeys = 'handle,gramps_id,media_list,extended'
const linkedPerson = {
  handle: me.handle,
  gramps_id: me.gramps_id,
  media_list: [],
  extended: {media: []},
}

let active

function json(response, data, {status = 200, count = data.length ?? 1} = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'X-Total-Count': String(count),
    'Cache-Control': 'no-store',
  })
  response.end(JSON.stringify(data))
}

function listPeople(response, url, sub) {
  const {searchParams: params} = url
  const rules = JSON.parse(params.get('rules'))?.rules ?? []
  const own = rules.find(rule => rule.name === 'IsOwnFamilyOf')
  const name = rules.find(rule => rule.name === 'SearchName')
  const handles = params.get('handles')?.split(',')
  const id = params.get('gramps_id')
  const lookup = Boolean(handles || id)
  const {phase, calls} = active
  if (sub === 'guest' && (own || !lookup)) {
    calls.push({phase, lookup, own, sub, ids: []})
    return json(response, {}, {status: 403})
  }
  let data = tree
  if (lookup) {
    data = data.filter(p => handles?.includes(p.handle) || p.gramps_id === id)
  } else if (own) {
    data = own.values[0] === me.gramps_id ? family : []
  }
  if (name) {
    data = data.filter(p => p.profile.name_given.includes(name.values[0]))
  }
  const count = data.length
  const size = Number(params.get('pagesize') ?? count)
  const page = Number(params.get('page') ?? 1)
  data = data.slice((page - 1) * size, page * size)
  calls.push({
    phase,
    lookup,
    own,
    name,
    sub,
    page,
    ids: data.map(p => p.gramps_id),
  })
  if (own && active.fail) return json(response, {}, {status: 503})
  return json(response, data, {count})
}

function mapResponse(url, reader, state) {
  const {pathname, searchParams: params} = url
  const route = Object.entries(mapRoutes).find(
    ([, [path, keys]]) => pathname === path && params.get('keys') === keys
  )
  if (!route) return null
  const [kind, [, keys, rows, familySize]] = route
  const own = params.get('own_family')
  const handles = params.get('handles')?.split(',')
  const optionKeys = [
    ...(keys ? ['keys'] : []),
    ...(own !== null ? ['own_family'] : []),
    ...(kind === 'tags' ? ['extend', 'handles'] : []),
    ...(kind === 'layers' ? ['rules'] : []),
  ]
  const errors = []
  if (Array.from(params.keys()).sort().join() !== optionKeys.sort().join()) {
    errors.push('unexpected query parameters')
  }
  if (
    kind === 'layers' &&
    (own !== null || params.get('rules') !== JSON.stringify(mediaRules))
  ) {
    errors.push('shared layer rules')
  }
  let data =
    own === null || kind === 'layers'
      ? rows
      : own === me.gramps_id
      ? rows.slice(0, familySize)
      : []
  if (own && state.empty && ['coordinates', 'events', 'tags'].includes(kind))
    data = []
  if (kind === 'tags') {
    if (
      params.get('extend') !== 'tag_list' ||
      !handles?.length ||
      handles.some(handle => !data.some(row => row.handle === handle))
    ) {
      errors.push('tag expansion exceeds the scoped story handles')
    }
    data = data.filter(row => handles?.includes(row.handle))
  }
  const status = errors.length
    ? 422
    : !reader || (own !== null && reader !== 'linked')
    ? 403
    : own && state.fail === kind
    ? 503
    : 200
  const call = {
    kind,
    phase: state.phase,
    reader,
    own,
    handles,
    status,
    ids: status === 200 ? data.map(row => row.handle) : [],
    errors,
  }
  state.calls.push(call)
  return {
    data: status === 200 ? data : {error: {message: 'Fixture request refused'}},
    status,
    call,
  }
}

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOYuHT7fwAGpQLtgWEGYgAAAABJRU5ErkJggg==',
  'base64'
)
const style = {
  version: 8,
  glyphs: 'https://tiles.fixture.invalid/glyphs/{fontstack}/{range}.pbf',
  sources: {
    base: {
      type: 'raster',
      tiles: ['https://tiles.fixture.invalid/{z}/{x}/{y}.png'],
      tileSize: 256,
    },
  },
  layers: [{id: 'base', type: 'raster', source: 'base'}],
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  const {pathname, searchParams: params} = url
  const {method} = request
  const referringPath = request.headers.referer
    ? new URL(request.headers.referer).pathname
    : ''
  const state = active
  const pagePath = state.currentPath?.()
  const onHome = ['/', '/home'].includes(pagePath)
  const sub = state?.sub
  const account = accounts[sub]
  const reader = subjects.get(request.headers.authorization)
  if (pathname === '/api/metadata/') return json(response, metadata)
  if (pathname === '/api/token/refresh/')
    return json(response, {access_token: issue(sub)})
  if (pathname === '/api/users/-/') {
    if (state.linkGate) await state.linkGate
    return json(response, {
      name: sub,
      role: account.role,
      person_handle: account.handle,
    })
  }
  if (pathname === '/api/trees/-/config') return json(response, {})
  if (pathname === '/companion/api/views' && request.method === 'POST')
    return json(response, {})
  if (pathname === '/api/users/-/reading/') return json(response, {})
  if (pathname === '/api/tasks/' || /^\/api\/translations\//.test(pathname)) {
    return json(response, [])
  }
  if (
    [
      '/me',
      '/me/identity',
      '/companion/api/me',
      '/companion/api/me/identity',
    ].includes(pathname)
  ) {
    return json(response, {
      required: false,
      verified_link: !!account.handle,
      person_handle: account.handle,
      guest_claim: null,
    })
  }
  if (
    pathname === '/companion/api/me/identity/people' &&
    method === 'POST' &&
    pagePath === '/identity' &&
    reader === 'unlinked'
  ) {
    let query
    try {
      let body = ''
      for await (const chunk of request) body += chunk
      query = JSON.parse(body)
    } catch {
      if (request.aborted) return
    }
    if (query?.for === 'me' && typeof query.find === 'string') {
      const find = query.find.trim().toLowerCase()
      return json(response, {
        people: identityPeople.filter(item =>
          item.name.toLowerCase().includes(find)
        ),
        more: false,
      })
    }
  }
  if (['/photos/hidden', '/companion/api/photos/hidden'].includes(pathname)) {
    return json(response, {}, {status: 404})
  }
  if (
    method === 'GET' &&
    pathname === '/companion/api/me/identity/anchors' &&
    onHome &&
    reader === 'guest'
  ) {
    return json(response, {anchors: [], branches: []})
  }
  if (
    method === 'GET' &&
    params.size === 4 &&
    params.get('keys') === 'handle' &&
    params.get('page') === '1' &&
    params.get('pagesize') === '1' &&
    menuRules[pathname]?.includes(params.get('rules'))
  ) {
    return json(response, [])
  }
  if (method === 'GET' && onHome) {
    if (
      pathname === '/api/news/' &&
      params.size === 2 &&
      params.get('page') === '1' &&
      params.get('pagesize') === '100'
    ) {
      return json(response, [])
    }
    if (
      pathname === '/api/sources/' &&
      params.size === 2 &&
      params.get('keys') === 'handle,attribute_list,change' &&
      params.get('rules') === homeBlogRule
    ) {
      return json(response, [])
    }
  }
  if (state.part === 'map' && method === 'GET') {
    const result = mapResponse(url, reader, state)
    if (result) {
      if (
        state.mapGate &&
        result.call.kind === 'coordinates' &&
        !result.call.own
      ) {
        await state.mapGate
      }
      return json(response, result.data, {status: result.status})
    }
    if (pathname === '/companion/api/tours') {
      state.calls.push({kind: 'tours', phase: state.phase, reader})
      return json(response, {tours: [tour]})
    }
    if (/^\/api\/media\/shared-layer\/(tile|thumbnail)\//.test(pathname)) {
      response.writeHead(200, {'Content-Type': 'image/png'}).end(png)
      return
    }
    if (pathname === '/api/search/') {
      const place = mapPlaces[0]
      state.calls.push({
        kind: 'search',
        phase: state.phase,
        reader,
        ids: [place.handle],
      })
      return json(response, [
        {object_type: 'place', object: {handle: place.handle, profile: place}},
      ])
    }
    if (/^\/api\/places\/[^/]+$/.test(pathname)) {
      const place = mapPlaces.find(
        item => item.handle === pathname.split('/').at(-1)
      )
      state.calls.push({
        kind: 'place',
        phase: state.phase,
        reader,
        ids: place ? [place.handle] : [],
      })
      return json(
        response,
        place
          ? {
              ...place,
              name: {value: place.name},
              gramps_id: place.handle,
              profile: place,
              extended: {media: [], backlinks: {event: []}},
            }
          : {},
        {status: place ? 200 : 404}
      )
    }
  }
  if (pathname === '/api/people/' && method === 'GET') {
    if (state.part === 'people') return listPeople(response, url, reader)
    if (
      reader === 'linked' &&
      params.size === 3 &&
      params.get('handles') === linkedPerson.handle &&
      params.get('keys') === linkedPersonKeys &&
      params.get('extend') === 'media_list'
    ) {
      state.calls.push({phase: state.phase, lookup: true, ids: [me.gramps_id]})
      return json(response, [linkedPerson])
    }
  }
  if (state.part === 'people' && /^\/api\/people\/[^/]+\/?$/.test(pathname)) {
    const id = pathname.split('/')[3]
    const data = tree.find(p => id === p.handle || id === p.gramps_id)
    state.calls.push({
      phase: state.phase,
      lookup: true,
      sub: reader,
      ids: data ? [data.gramps_id] : [],
    })
    return json(response, data ?? {}, {status: data ? 200 : 404})
  }
  if (pathname.startsWith('/api/') || pathname.startsWith('/companion/api/')) {
    const strict = state.part === 'map'
    if (strict) {
      state.unexpected.push(
        `${method} ${pathname}${url.search} from ${
          referringPath || '(no referrer)'
        }`
      )
    }
    return strict
      ? json(response, {error: 'Unexpected fixture request'}, {status: 404})
      : json(response, [])
  }
  const file = extname(pathname)
    ? resolvePath(root, `.${pathname}`)
    : join(root, 'index.html')
  const content =
    file.startsWith(root + sep) && (await readFile(file).catch(() => null))
  if (!content) {
    response.writeHead(404).end()
    return
  }
  response.setHeader(
    'Content-Type',
    mime[extname(file)] ??
      (extname(file) === '.html' ? 'text/html' : 'application/octet-stream')
  )
  response.end(content)
})

function verifyFamilyRequests(calls) {
  const inFamily = calls.filter(call => call.phase === 'family')
  const ids = new Set(family.map(p => p.gramps_id))
  assert(
    inFamily.some(call => !call.lookup),
    'Expected a family list request'
  )
  for (const call of inFamily) {
    assert.equal(call.sub, 'linked', 'The list must use the signed-in account')
    if (!call.lookup) {
      assert.deepEqual(call.own, {
        name: 'IsOwnFamilyOf',
        values: [me.gramps_id],
      })
    }
    assert(
      call.ids.every(id => ids.has(id)),
      `Found an out-of-family read: ${JSON.stringify(call)}`
    )
  }
}

async function fixtureContext(
  browser,
  origin,
  width,
  colorScheme,
  sub,
  map = false
) {
  const context = await browser.newContext({
    baseURL: origin,
    viewport: {width, height: width === 1280 ? 900 : 820},
    hasTouch: true,
    colorScheme,
    serviceWorkers: 'block',
  })
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    if (
      map &&
      ((url.hostname === 'tiles.openfreemap.org' &&
        url.pathname.startsWith('/styles/')) ||
        (url.hostname === 'www.openhistoricalmap.org' &&
          url.pathname.endsWith('/main.json')))
    ) {
      return route.fulfill({
        json: style,
        headers: {'Access-Control-Allow-Origin': '*'},
      })
    }
    if (map && url.hostname === 'tiles.fixture.invalid') {
      if (url.pathname.startsWith('/glyphs/')) {
        return route.fulfill({
          body: Buffer.alloc(0),
          headers: {'Access-Control-Allow-Origin': '*'},
        })
      }
      active.tiles += 1
      return route.fulfill({
        body: png,
        contentType: 'image/png',
        headers: {'Access-Control-Allow-Origin': '*'},
      })
    }
    return route.abort()
  })
  await context.addInitScript(
    ({token, id}) => {
      localStorage.setItem(
        'grampsjs_auth_session',
        JSON.stringify({
          id: 'own-family-fixture',
          accessToken: token,
          refreshToken: token,
        })
      )
      localStorage.setItem(
        'grampsjs_settings',
        JSON.stringify({lang: 'en', theme: 'system'})
      )
      if (id) {
        localStorage.setItem(
          'grampsjs_settings_tree',
          JSON.stringify({
            'invented-tree': {homePerson: id},
          })
        )
      }
    },
    {token: issue(sub), id: sub === 'linked' ? outsider.gramps_id : null}
  )
  return context
}

async function runWithCleanup(run, cleanup) {
  const errors = []
  for (const action of [run, cleanup]) {
    try {
      await action()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1)
    throw new AggregateError(errors, 'Case and cleanup both failed')
}

async function peopleScenario(browser, origin, width, colorScheme, sub) {
  const context = await fixtureContext(browser, origin, width, colorScheme, sub)
  const state = {
    sub,
    part: 'people',
    calls: [],
    phase: sub === 'linked' ? 'family' : sub,
  }
  active = state
  let releaseLink
  if (sub === 'linked') {
    state.linkGate = new Promise(resolve => {
      releaseLink = resolve
    })
  }
  await runWithCleanup(
    async () => {
      const page = await context.newPage()
      state.currentPath = () => new URL(page.url()).pathname
      page.setDefaultTimeout(6500)
      const problems = []
      page.on('pageerror', error => problems.push(error.message))
      const file = name =>
        join(folder, `${width}-${colorScheme}-${sub}-${name}.png`)
      await page.goto('/people')
      const view = page.locator('grampsjs-view-people')
      const own = view.getByRole('button', {name: 'My family', exact: true})
      const everyone = view.getByRole('button', {name: 'Everyone', exact: true})
      const pressed = (name, value) =>
        view.getByRole('button', {name, exact: true, pressed: value}).waitFor()
      const see = text => view.getByText(text, {exact: true}).first().waitFor()
      const chosen = view.getByRole('link', {name: 'Choose a person'})
      if (sub === 'guest') {
        await page.waitForURL(url => url.pathname === '/')
        await page.locator('grampsjs-view-dashboard[active]').waitFor()
        assert.equal(await view.locator('.family-buttons').count(), 0)
        assert(state.calls.every(call => !call.own && call.lookup))
        await page.screenshot({path: file('redirect')})
      } else {
        await Promise.all([own.waitFor(), everyone.waitFor()])
        const [left, right] = await Promise.all([
          own.boundingBox(),
          everyone.boundingBox(),
        ])
        assert(left && right && left.height >= 44 && right.height >= 44)
        assert(
          Math.abs(left.y - right.y) < 1,
          'Both controls must be on the same row'
        )
        assert(left.x >= 0 && right.x + right.width <= width)
        assert.equal(
          await page.locator('html').getAttribute('data-theme'),
          colorScheme
        )
        if (sub === 'unlinked') {
          await pressed('Everyone', true)
          await see('Ash')
          assert(await own.isDisabled())
          assert.equal(await chosen.getAttribute('href'), '/identity')
          assert(state.calls.every(call => !call.own))
          await page.screenshot({path: file('everyone')})
          await chosen.tap()
          await page.waitForURL('**/identity')
        } else {
          assert(await own.isDisabled())
          assert(state.calls.every(call => call.lookup))
          releaseLink()
          await see('Showing your own family (27 people).')
          await pressed('My family', true)
          await page.screenshot({path: file('family')})
          await view.getByRole('button', {name: 'Next', exact: true}).tap()
          await view.getByText('25–27 of 27', {exact: true}).waitFor()
          assert(state.calls.some(call => call.page === 2 && !!call.own))
          assert.equal(await view.getByText('Ash', {exact: true}).count(), 0)

          state.phase = 'everyone'
          await own.focus()
          await page.keyboard.press('Tab')
          assert(await everyone.evaluate(button => button.matches(':focus')))
          await page.keyboard.press('Space')
          await pressed('Everyone', true)
          await see('Ash')
          await page.screenshot({path: file('everyone')})
          await page.reload()
          await pressed('Everyone', true)
          await see('Ash')

          state.phase = 'family'
          state.fail = true
          await own.tap()
          await see('Could not load your family.')
          assert.equal(await view.getByText('Ash', {exact: true}).count(), 0)
          await page.screenshot({path: file('retry')})
          state.fail = false
          await view.getByRole('button', {name: 'Try again', exact: true}).tap()
          await see('Showing your own family (27 people).')

          await view
            .locator('grampsjs-filters .filtermenu > md-outlined-button')
            .tap()
          const name = view.locator('details[data-section="SearchName:0"]')
          await name.locator('summary').tap()
          await name.locator('md-outlined-text-field input').fill('Wren')
          await see('Showing your own family (1 person).')
          assert(
            state.calls.some(
              call => call.own && call.name?.values[0] === 'Wren'
            )
          )
          verifyFamilyRequests(state.calls)

          state.phase = 'everyone'
          await everyone.tap()
          await see('Wren')
          await see('1–1 of 1')
          const last = state.calls.at(-1)
          assert(!last.own && last.name?.values[0] === 'Wren')
        }
      }
      assert.deepEqual(problems, [])
    },
    async () => {
      releaseLink?.()
      await context.close()
    }
  )
}

function verifyMapRequests(calls, {empty = false} = {}) {
  const scoped = calls.filter(call => call.phase === 'family')
  for (const [kind, [, , rows, count]] of Object.entries(mapRoutes)) {
    const matches = (kind === 'layers' ? calls : scoped).filter(
      call => call.kind === kind
    )
    if (empty && kind === 'tags') {
      assert.deepEqual(matches, [], 'An empty family needs no tag expansion')
      continue
    }
    assert(
      matches.some(call => call.status === 200),
      `Expected ${kind}`
    )
    const permitted = new Set(
      empty && ['coordinates', 'events'].includes(kind)
        ? []
        : rows.slice(0, count).map(row => row.handle)
    )
    for (const call of matches) {
      assert.equal(call.own, kind === 'layers' ? null : me.gramps_id)
      assert.equal(call.reader, 'linked')
      assert.deepEqual(call.errors, [])
      assert(
        call.ids.every(handle => permitted.has(handle)),
        JSON.stringify(call)
      )
      assert(
        (call.handles ?? []).every(handle => permitted.has(handle)),
        JSON.stringify(call)
      )
    }
  }
  for (const call of scoped.filter(call => !mapRoutes[call.kind])) {
    assert(
      call.lookup && call.ids.every(id => id === me.gramps_id),
      `Unexpected read during family view: ${JSON.stringify(call)}`
    )
  }
  for (const call of calls.filter(
    call => call.phase !== 'family' && mapRoutes[call.kind]
  )) {
    assert.equal(call.own, null)
    assert.deepEqual(call.errors, [])
  }
}

async function checkFixtures() {
  const state = {phase: 'family', calls: []}
  for (const [kind, [path, keys, rows, count]] of Object.entries(mapRoutes)) {
    const url = new URL(path, 'http://fixture.invalid')
    if (keys) url.searchParams.set('keys', keys)
    if (kind !== 'layers') url.searchParams.set('own_family', me.gramps_id)
    if (kind === 'layers')
      url.searchParams.set('rules', JSON.stringify(mediaRules))
    if (kind === 'tags') {
      url.searchParams.set('extend', 'tag_list')
      url.searchParams.set('handles', rows[0].handle)
    }
    const scoped = mapResponse(url, 'linked', state).data
    assert.deepEqual(scoped, rows.slice(0, count))
    const bytes = Buffer.byteLength(JSON.stringify(scoped))
    if (kind !== 'layers') {
      assert.equal(
        mapResponse(url, 'guest', {phase: 'family', calls: []}).status,
        403
      )
      const everyone = new URL(url)
      everyone.searchParams.delete('own_family')
      if (kind === 'tags')
        everyone.searchParams.set(
          'handles',
          rows.map(row => row.handle).join(',')
        )
      assert.deepEqual(
        mapResponse(everyone, 'linked', {phase: 'everyone', calls: []}).data,
        rows
      )
    }
    console.log(`fixture ${kind} passed (${scoped.length} rows, ${bytes} B)`)
  }
  verifyMapRequests(state.calls)

  // Call the HTTP handler directly so bootstrap and auxiliary response shapes
  // can be checked in the sandbox without binding a socket.
  active = {
    part: 'map',
    sub: 'linked',
    phase: 'everyone',
    calls: [],
    unexpected: [],
  }
  const serve = server.listeners('request')[0]
  const responseFor = async (
    url,
    {method = 'GET', sub = active.sub, pagePath = '/map', from, body} = {}
  ) => {
    let status
    let data
    let headers
    const response = {
      setHeader() {},
      writeHead(code, values) {
        status = code
        headers = values
        return this
      },
      end(body) {
        data =
          headers?.['Content-Type'] === 'application/json'
            ? JSON.parse(body)
            : body
      },
    }
    const request = Readable.from(body ? [JSON.stringify(body)] : [])
    Object.assign(request, {
      url,
      method,
      headers: {
        authorization: `Bearer ${issue(sub)}`,
        ...(from ? {referer: `http://localhost${from}`} : {}),
      },
    })
    active.sub = sub
    active.currentPath = () => pagePath
    await serve(request, response)
    active.sub = 'linked'
    return {status, data, headers}
  }
  const cases = [
    [
      '/api/metadata/',
      ({data}) => assert.equal(data.database.actual_schema, '21'),
    ],
    [
      '/api/token/refresh/',
      ({data}) => assert.equal(data.access_token, issue('linked')),
      {method: 'POST'},
    ],
    ['/api/users/-/', ({data}) => assert.equal(data.person_handle, me.handle)],
    [
      `/api/people/?handles=${me.handle}&keys=handle,gramps_id,media_list,extended&extend=media_list`,
      ({data, headers}) => {
        assert.equal(headers['X-Total-Count'], '1')
        assert.deepEqual(data, [linkedPerson])
      },
    ],
    ['/api/tasks/?include_state=true', ({data}) => assert.deepEqual(data, [])],
    ['/api/trees/-/config', ({data}) => assert.deepEqual(data, {})],
    [
      '/api/translations/en?v=3.27.0',
      ({data}) => assert.deepEqual(data, []),
      {method: 'POST'},
    ],
    ['/companion/api/me', ({data}) => assert(data.verified_link)],
    [
      '/companion/api/me/identity',
      ({data}) => assert.equal(data.required, false),
    ],
    ['/companion/api/photos/hidden', ({status}) => assert.equal(status, 404)],
    [
      '/companion/api/views',
      ({status}) => assert.equal(status, 200),
      {method: 'POST'},
    ],
    [
      '/companion/api/me/identity/people',
      ({data}) => assert.deepEqual(data, {people: identityPeople, more: false}),
      {
        method: 'POST',
        sub: 'unlinked',
        pagePath: '/identity',
        body: {for: 'me', find: ''},
      },
    ],
    [
      '/companion/api/me/identity/people',
      ({data}) =>
        assert.deepEqual(data, {people: [identityPeople[0]], more: false}),
      {
        method: 'POST',
        sub: 'unlinked',
        pagePath: '/identity',
        body: {for: 'me', find: 'Rowan'},
      },
    ],
    [
      '/companion/api/me/identity/anchors',
      ({data}) => assert.deepEqual(data, {anchors: [], branches: []}),
      {sub: 'guest', pagePath: '/'},
    ],
    [
      '/companion/api/tours',
      ({data}) => assert.equal(data.tours[0].stops.length, 2),
    ],
    [
      '/api/search/?query=Finch',
      ({data}) => assert.equal(data[0].object.profile.name, 'Finch Hollow'),
    ],
    [
      '/api/places/place-family?extend=media_list',
      ({data}) => assert.deepEqual(data.extended.media, []),
    ],
    [
      '/api/media/shared-layer/tile/0/0/0',
      ({data, headers}) => {
        assert.equal(headers['Content-Type'], 'image/png')
        assert(data.equals(png))
      },
    ],
  ]
  const noRows = ({data, headers}) => {
    assert.deepEqual(data, [])
    assert.equal(headers['X-Total-Count'], '0')
  }
  for (const [path, rules] of Object.entries(menuRules)) {
    for (const rule of rules) {
      const params = new URLSearchParams({
        rules: rule,
        keys: 'handle',
        page: '1',
        pagesize: '1',
      })
      cases.push([`${path}?${params}`, noRows])
    }
  }
  const news = '/api/news/?page=1&pagesize=100'
  const recentBlog = `/api/sources/?rules=${encodeURIComponent(
    homeBlogRule
  )}&keys=handle,attribute_list,change`
  cases.push(
    [news, noRows, {pagePath: '/'}],
    [recentBlog, noRows, {pagePath: '/'}]
  )
  for (const [url, check, options] of cases) {
    const result = await responseFor(url, options)
    check(result)
    const bytes = Buffer.isBuffer(result.data)
      ? result.data.length
      : Buffer.byteLength(JSON.stringify(result.data))
    console.log(`fixture ${url.split('?')[0]} passed (${bytes} B)`)
  }
  assert.deepEqual(active.unexpected, [])
  const unexpected = [
    [news],
    [recentBlog],
    ['/api/people/?gramps_id=I4200&profile=self&extend=media_list'],
    [
      '/api/people/?keys=handle,gramps_id,family_list,parent_family_list,media_list,death_ref_index',
    ],
    [
      '/companion/api/me/identity/people',
      {
        method: 'POST',
        sub: 'unlinked',
        body: {for: 'me', find: ''},
      },
    ],
    ['/companion/api/me/identity/anchors', {sub: 'guest'}],
    ['/companion/api/me/identity/anchors', {sub: 'guest', from: '/'}],
  ]
  for (const [url, options] of unexpected) {
    assert.equal((await responseFor(url, options)).status, 404)
    assert.equal(
      active.unexpected.at(-1),
      `${options?.method ?? 'GET'} ${url} from ${
        options?.from ?? '(no referrer)'
      }`
    )
    console.log(`fixture rejects ${url} on /map passed`)
  }
  assert.equal(active.unexpected.length, unexpected.length)
  const primary = new Error('Case assertion')
  const cleanup = new Error('Unexpected fixture request')
  await assert.rejects(
    runWithCleanup(
      () => {
        throw primary
      },
      () => {
        throw cleanup
      }
    ),
    error =>
      error instanceof AggregateError &&
      error.errors[0] === primary &&
      error.errors[1] === cleanup
  )
  console.log('fixture preserves case and cleanup failures passed')
}

const mapCases = [
  'linked-family',
  'everyone',
  'quick-switching',
  'failed-request',
  'family-without-places',
  'tour-link',
  'unlinked',
  'guest',
]

async function mapScenario(browser, origin, width, colorScheme, name) {
  const sub = ['unlinked', 'guest'].includes(name) ? name : 'linked'
  const state = {
    sub,
    part: 'map',
    calls: [],
    unexpected: [],
    tiles: 0,
    phase: name === 'tour-link' ? 'tour' : sub === 'linked' ? 'family' : sub,
    empty: name === 'family-without-places',
  }
  active = state
  const context = await fixtureContext(
    browser,
    origin,
    width,
    colorScheme,
    sub,
    true
  )
  const problems = []
  let releaseMap
  await runWithCleanup(
    async () => {
      const page = await context.newPage()
      state.currentPath = () => new URL(page.url()).pathname
      page.setDefaultTimeout(6500)
      page.on('pageerror', error => problems.push(error.message))
      const view = page.locator('grampsjs-view-map')
      const scope = view.locator('grampsjs-own-family-scope')
      const own = scope.getByRole('button', {name: 'My family', exact: true})
      const everyone = scope.getByRole('button', {
        name: 'Everyone',
        exact: true,
      })
      const layer = view.locator('grampsjs-map-places-layer')
      const screenshot = async () => {
        await view.locator('.maplibregl-canvas').waitFor()
        await page.screenshot({
          path: join(folder, `map-${width}-${colorScheme}-${name}.png`),
        })
      }
      const pins = handles =>
        page.waitForFunction(expected => {
          const app = document.querySelector('gramps-js')
          const view = app?.shadowRoot
            ?.querySelector('grampsjs-pages')
            ?.shadowRoot?.querySelector('grampsjs-view-map')
          const layer = view?.shadowRoot?.querySelector(
            'grampsjs-map-places-layer'
          )
          return (
            JSON.stringify(layer?.places.map(place => place.handle).sort()) ===
            JSON.stringify(expected)
          )
        }, [...handles].sort())
      const familyPins = () => pins(['place-family'])
      const everyonePins = () => pins(['place-family', 'place-other'])
      const showEveryone = async () => {
        state.phase = 'everyone'
        await Promise.all([
          page.waitForResponse(
            response =>
              new URL(response.url()).pathname === '/companion/api/tours'
          ),
          everyone.tap(),
        ])
        await everyonePins()
        assert.equal(await everyone.getAttribute('aria-pressed'), 'true')
      }
      const hasFamily = async () => {
        await familyPins()
        await scope
          .getByText('Showing your own family (2 people).', {exact: true})
          .waitFor()
        assert.equal(await own.getAttribute('aria-pressed'), 'true')
      }

      await page.goto(name === 'tour-link' ? '/map?tour=river&stop=0' : '/map')
      if (name === 'guest') {
        await page.waitForURL(url => url.pathname === '/')
        await page
          .getByRole('heading', {name: 'Welcome to the family tree'})
          .waitFor()
        assert.equal(await scope.count(), 0)
        assert(state.calls.every(call => !call.own && call.lookup))
        return
      }
      if (name === 'unlinked') {
        await everyonePins()
        assert(await own.isDisabled())
        assert.equal(await everyone.getAttribute('aria-pressed'), 'true')
        const chosen = scope.getByRole('link', {name: 'Choose a person'})
        assert.equal(await chosen.getAttribute('href'), '/identity')
        assert(state.calls.every(call => !call.own && !call.errors?.length))
        await screenshot()
        await chosen.tap()
        await page.waitForURL('**/identity')
        const identity = page.locator('grampsjs-view-identity')
        await identity
          .getByRole('heading', {name: 'Which one is you?'})
          .waitFor()
        await identity
          .getByRole('button', {name: 'Rowan Finch', exact: true})
          .waitFor()
        return
      }
      if (name === 'tour-link') {
        const panel = view.locator('grampsjs-map-tours')
        await panel
          .getByRole('heading', {name: 'Finch Hollow', exact: true})
          .waitFor()
        await view
          .getByText('Showing everyone for this map selection.', {exact: true})
          .waitFor()
        assert.deepEqual(
          await view
            .locator('grampsjs-map-tour-layer')
            .evaluate(item => item.stops.map(stop => stop.place)),
          ['place-family', 'place-other']
        )
        await screenshot()
        state.phase = 'family'
        await panel
          .getByRole('button', {name: 'Leave the tours', exact: true})
          .tap()
        await hasFamily()
      } else if (name === 'family-without-places') {
        await scope
          .getByText('Your family has no places on the map yet.', {exact: true})
          .waitFor()
        await pins([])
        assert(await everyone.isEnabled())
        await screenshot()
        await showEveryone()
      } else if (name === 'failed-request') {
        await hasFamily()
        await showEveryone()
        state.phase = 'family'
        state.fail = 'tags'
        await own.tap()
        await scope
          .getByRole('alert')
          .filter({hasText: 'Could not load your family.'})
          .waitFor()
        await pins([])
        assert.deepEqual(await layer.evaluate(el => el.stories), [])
        assert(
          state.calls.some(call => call.kind === 'tags' && call.status === 503)
        )
        await screenshot()
        state.fail = null
        await scope.getByRole('button', {name: 'Try again', exact: true}).tap()
        await hasFamily()
      } else {
        await hasFamily()
        if (name === 'linked-family') {
          const zoom = view.locator('.maplibregl-ctrl-zoom-in')
          const layerButton = view
            .locator('grampsjs-map-layer-switcher')
            .getByRole('button')
            .first()
          await Promise.all([zoom.waitFor(), layerButton.waitFor()])
          const [left, right, zoomBox, layerBox] = await Promise.all(
            [own, everyone, zoom, layerButton].map(control =>
              control.boundingBox()
            )
          )
          assert(
            left &&
              right &&
              zoomBox &&
              layerBox &&
              left.height >= 44 &&
              right.height >= 44
          )
          assert(left.x >= 0 && right.x + right.width <= width)
          for (const mapButton of [zoomBox, layerBox]) {
            assert(
              left.y + left.height <= mapButton.y &&
                right.y + right.height <= mapButton.y
            )
          }
          assert.equal(
            await page.locator('html').getAttribute('data-theme'),
            colorScheme
          )
          assert.deepEqual(
            await layer.evaluate(el => el.stories.map(item => item.handle)),
            ['place-story']
          )
          const search = view.getByPlaceholder('Search')
          await search.fill('Finch')
          await view.getByText('Finch Hollow', {exact: true}).waitFor()
          assert(!state.calls.some(call => call.kind === 'search'))
          await view.getByRole('button', {name: 'Clear', exact: true}).tap()
          await screenshot()
          assert(state.tiles > 0, 'Expected locally faked raster tiles')
        } else if (name === 'everyone') {
          await showEveryone()
          await screenshot()
        } else {
          const search = view.getByPlaceholder('Search')
          await search.fill('Finch')
          await view.getByText('Finch Hollow', {exact: true}).waitFor()
          state.phase = 'everyone'
          state.mapGate = new Promise(resolve => {
            releaseMap = resolve
          })
          await own.focus()
          await page.keyboard.press('Tab')
          assert(await everyone.evaluate(button => button.matches(':focus')))
          const unscoped = path => resource => {
            const url = new URL(resource.url())
            return url.pathname === path && !url.searchParams.has('own_family')
          }
          const coordinates = unscoped('/api/places/coordinates/')
          await Promise.all([
            page.waitForRequest(coordinates),
            ...[
              '/api/people/',
              '/api/families/',
              '/api/events/',
              '/companion/api/tours',
            ].map(path => page.waitForResponse(unscoped(path))),
            page.keyboard.press('Space'),
          ])
          await scope.getByText('Loading…', {exact: true}).waitFor()
          await pins([])
          state.phase = 'family'
          await own.tap()
          await hasFamily()
          const late = page.waitForResponse(coordinates)
          releaseMap()
          state.mapGate = null
          await (await late).finished()
          await page.evaluate(
            () =>
              new Promise(resolve =>
                requestAnimationFrame(() => requestAnimationFrame(resolve))
              )
          )
          await hasFamily()
          assert.equal(await search.inputValue(), 'Finch')
        }
      }
      verifyMapRequests(state.calls, {empty: state.empty})
    },
    async () => {
      releaseMap?.()
      await context.close()
      assert.deepEqual(
        {pageErrors: problems, unexpectedRequests: state.unexpected},
        {pageErrors: [], unexpectedRequests: []}
      )
    }
  )
}

if (part === 'fixtures') {
  await checkFixtures()
} else {
  const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
  await mkdir(folder, {recursive: true})
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  const runCase = part === 'map' ? mapScenario : peopleScenario
  const cases = part === 'map' ? mapCases : Object.keys(accounts)
  let browser
  let failures = 0
  let total = 0
  await runWithCleanup(
    async () => {
      browser = await chromium.launch({args: ['--enable-unsafe-swiftshader']})
      for (const width of widths) {
        for (const theme of themes) {
          for (const name of cases) {
            const label = `${part} ${width}px ${theme} ${name}`
            total += 1
            try {
              await runCase(browser, origin, width, theme, name)
              console.log(`${label} passed`)
            } catch (error) {
              failures += 1
              console.error(`${label} failed`, error)
            }
          }
        }
      }
    },
    async () => {
      await runWithCleanup(
        () => browser?.close(),
        () =>
          new Promise((resolve, reject) => {
            server.close(error => {
              if (error) reject(error)
              else resolve()
            })
          })
      )
    }
  )
  console.log(`${part} ${total - failures}/${total} passed`)
  if (failures) process.exitCode = 1
}
