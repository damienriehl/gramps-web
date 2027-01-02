// Build with npm run build, then run this script on the host.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, resolve, sep} from 'node:path'

const dist = resolve(process.env.DIST ?? 'dist')
const newsUrl = '/api/news/?page=1&pagesize=100'
const longNewsUrls = [
  newsUrl,
  '/api/news/?page=2&pagesize=100',
  '/api/news/?page=2&pagesize=200',
  '/api/news/?page=3&pagesize=200',
]
const timeout = 15000
const phone = process.env.VIEWPORT === 'phone'
const viewport = phone ? {width: 390, height: 844} : {width: 1280, height: 900}
const person = {
  _class: 'Person',
  handle: 'fixture-person',
  gramps_id: 'I0001',
  gender: 1,
  primary_name: {
    _class: 'Name',
    first_name: 'Linden',
    surname_list: [{_class: 'Surname', surname: 'Pine', primary: true}],
  },
  alternate_names: [],
  address_list: [],
  attribute_list: [],
  citation_list: [],
  family_list: [],
  parent_family_list: [],
  media_list: [],
  event_ref_list: [],
  note_list: [],
  person_ref_list: [],
  tag_list: [],
  urls: [],
  birth_ref_index: -1,
  death_ref_index: -1,
  private: false,
  profile: {
    name_given: 'Linden',
    name_surname: 'Pine',
    name_suffix: '',
    birth: {},
    death: {},
    events: [],
    families: [],
    parent_families: [],
  },
  extended: {
    citations: [],
    events: [],
    families: [],
    media: [],
    notes: [],
    parent_families: [],
    tags: [],
  },
  backlinks: {},
}
const hiddenPerson = {
  ...person,
  handle: 'fixture-hidden',
  gramps_id: 'I0002',
  primary_name: {...person.primary_name, first_name: 'Juniper'},
  profile: {...person.profile, name_given: 'Juniper'},
}
const replyPerson = {
  object_type: 'person',
  handle: person.handle,
  object: person,
  score: 1,
}
const memberProfile = {verified_link: true, person_handle: person.handle}
let longNews = false
let personHidden = false
let undone = false

const places = [
  {handle: 'pine-crossing', name: 'Pine Crossing', lat: 44, long: -94},
  {handle: 'tern-bay', name: 'Tern Bay', lat: 46, long: -92},
  {handle: 'reed-ford', name: 'Reed Ford', lat: 45, long: -93},
]
const mapEvents = places.map(({handle}, index) => ({
  handle: `birth-${handle}`,
  place: handle,
  type: {value: 12, string: 'Birth'},
  date: {
    calendar: 0,
    modifier: 0,
    quality: 0,
    dateval: [1, 1, 1900 + index, false],
  },
}))
const mapEndpoints = [
  ['/api/places/coordinates/', null],
  ['/api/people/', 'handle,event_ref_list,family_list,parent_family_list'],
  [
    '/api/families/',
    'handle,father_handle,mother_handle,child_ref_list,event_ref_list',
  ],
  ['/api/events/', 'date,handle,place,type'],
]
const mapRead = ({pathname, searchParams}) =>
  mapEndpoints.findIndex(
    ([path, keys]) => path === pathname && keys === searchParams.get('keys')
  )
const peopleList = ({pathname, searchParams}) =>
  pathname === '/api/people/' && searchParams.get('profile') === 'self,age'
const familyRule = ({searchParams}) =>
  (JSON.parse(searchParams.get('rules'))?.rules ?? []).find(
    ({name}) => name === 'IsOwnFamilyOf'
  )

function token(guest, editor = false) {
  const claims = {
    sub: guest ? 'fixture-guest' : 'fixture-member',
    tree: 'fixture-tree',
    exp: 9999999999,
    permissions: guest
      ? ['EditOwnUser']
      : ['EditOwnUser', 'ViewPrivate', ...(editor ? ['EditObject'] : [])],
  }
  return `fixture.${Buffer.from(JSON.stringify(claims)).toString(
    'base64url'
  )}.fixture`
}

function homePersonRead({pathname, searchParams: query}) {
  return (
    pathname === '/api/people/' &&
    query.has('gramps_id') &&
    query.get('profile') === 'self' &&
    query.get('extend') === 'media_list'
  )
}

function homeRead(url) {
  const {pathname, searchParams: query} = url
  const keys = query.get('keys') ?? ''
  return (
    homePersonRead(url) ||
    pathname === '/api/news/' ||
    pathname === '/api/anniversaries/home/' ||
    (pathname === '/api/people/' &&
      (keys.includes('death_ref_index') ||
        (keys === 'handle,gramps_id,profile' &&
          query.get('profile') === 'name') ||
        query.get('profile') === 'self,families')) ||
    (pathname === '/api/families/' &&
      keys === 'handle,father_handle,mother_handle,child_ref_list') ||
    (['/api/events/', '/api/media/'].includes(pathname) &&
      (query.get('rules') ?? '').includes('Home page')) ||
    (pathname === '/api/sources/' &&
      keys === 'handle,attribute_list,change' &&
      (query.get('rules') ?? '').includes('Blog'))
  )
}

function fixture(url, headers = {}, method = 'GET') {
  const {pathname, searchParams: query} = url
  const auth = headers.authorization
  const guest = auth === `Bearer ${token(true)}`
  const people = personHidden ? [person] : [person, hiddenPerson]
  if (pathname === '/api/oidc/config/') return [200, {enabled: false}]
  if (pathname === '/api/token/')
    return [200, {access_token: token(false), refresh_token: token(false)}]
  if (pathname === '/api/oidc/tokens/' && method === 'POST')
    return [
      200,
      {access_token: token(false, true), refresh_token: token(false, true)},
    ]
  if (pathname === '/api/metadata/') {
    if (!auth) return [401, {}]
    return [
      200,
      {
        gramps_webapi: {version: '3.27.0'},
        database: {schema: '21.0.0', actual_schema: '21', name: 'Fixture tree'},
        object_counts: {people: people.length, events: 1},
        locale: {language: 'en'},
        default_person: person.handle,
        search: {},
      },
    ]
  }
  if (pathname === '/api/users/-/')
    return [
      200,
      {
        name: guest ? 'fixture-guest' : 'fixture-member',
        full_name: guest ? '' : 'Linden Pine',
        person_handle: guest ? null : person.handle,
      },
    ]
  if (pathname === '/api/news/') {
    const path = pathname + url.search
    if (!(longNews ? longNewsUrls : [newsUrl]).includes(path)) return [400, {}]
    const rows = people.map(({handle}, index) => ({
      timestamp: 1700000000 - index * 86400,
      changes: [{obj_class: 'Person', obj_handle: handle, trans_type: 1}],
    }))
    if (!longNews) return [200, rows]
    const size = Number(query.get('pagesize'))
    const start = (Number(query.get('page')) - 1) * size
    const history = [
      ...Array.from({length: 400}, () => ({
        timestamp: 1700100000,
        changes: [],
      })),
      ...rows,
    ]
    return [200, history.slice(start, start + size), history.length]
  }
  const projection = mapRead(url)
  if (projection !== -1) {
    const anchor = query.get('own_family')
    if (anchor !== null && anchor !== person.gramps_id) return [400, {}]
    const indices = [0, ...(anchor === null ? [1] : []), ...(undone ? [2] : [])]
    const projections = [
      indices.map(index => places[index]),
      (anchor === null ? people : [person]).map(({handle}) => ({
        handle,
        family_list: [],
        parent_family_list: [],
        event_ref_list: indices
          .filter(index =>
            handle === person.handle ? index !== 1 : index === 1
          )
          .map(index => ({ref: mapEvents[index].handle})),
      })),
      [],
      indices.map(index => mapEvents[index]),
    ]
    return [200, projections[projection]]
  }
  if (peopleList(url)) {
    const anchor = familyRule(url)?.values
    if (anchor && (anchor.length !== 1 || anchor[0] !== person.gramps_id))
      return [400, {}]
    return [200, anchor ? [person] : people]
  }
  if (pathname === '/api/people/') {
    const handles = query.get('handles')?.split(',')
    const id = query.get('gramps_id')
    return [
      200,
      people.filter(
        row =>
          (!id || id === row.gramps_id) &&
          (!handles || handles.includes(row.handle))
      ),
    ]
  }
  if (pathname.startsWith('/api/people/')) {
    const row = people.find(({handle}) => pathname === `/api/people/${handle}`)
    if (row) return [200, row]
  }
  if (pathname === '/api/search/') return [200, [replyPerson]]
  if (pathname === '/api/tags/')
    return [200, [{handle: 'home-tag', name: 'Home page'}]]
  if (pathname === '/api/anniversaries/home/')
    return [200, {birthdays: [], today: []}]
  if (pathname === '/companion/api/me')
    return [200, guest ? {verified_link: false} : memberProfile]
  if (pathname === '/companion/api/me/identity') {
    return [200, {required: false, verified_link: !guest, guest_claim: null}]
  }
  if (pathname === '/companion/api/me/identity/anchors')
    return [200, {anchors: []}]
  if (pathname === '/companion/api/me/identity/people')
    return [200, {people: []}]
  if (pathname === '/companion/api/photos/hidden') return [404, {}]
  if (pathname === '/companion/api/photos/options')
    return [200, {people: [], media: []}]
  if (pathname === '/api/transactions/history/42/undo') {
    if (method === 'POST') undone = true
    return [200, {can_undo_without_force: true}]
  }
  if (pathname === '/api/transactions/history/42')
    return [
      200,
      {
        id: 42,
        timestamp: 1700000000,
        description: 'Edit Place',
        connection: {user: {name: 'Linden Pine'}},
        changes: [],
      },
    ]
  if (pathname.startsWith('/api/translations/')) return [200, []]
  return [200, /\/config\/?$/.test(pathname) ? {} : []]
}

if (process.argv.includes('--fixture-only')) {
  const url = path => new URL(path, 'http://fixture.invalid')
  assert.equal(fixture(url('/api/metadata/'))[0], 401)
  assert.equal(
    fixture(url('/api/metadata/'), {authorization: 'fixture'})[0],
    200
  )
  assert.ok(homeRead(url(newsUrl)))
  assert.ok(homeRead(url('/api/media/?rules=Home%20page')))
  assert.ok(
    homeRead(url('/api/sources/?keys=handle,attribute_list,change&rules=Blog'))
  )
  assert.ok(
    !homeRead(url('/api/sources/?keys=handle&page=1&pagesize=1&rules=Blog'))
  )
  assert.ok(!homeRead(url('/api/people/?gramps_id=I0001&profile=all')))
  assert.ok(
    homeRead(url('/api/people/?gramps_id=I0001&profile=self&extend=media_list'))
  )
  const [record] = fixture(
    url('/api/people/?gramps_id=I0001&profile=all&backlinks=true&extend=all')
  )[1]
  assert.deepEqual(record.backlinks, {})
  assert.ok(Array.isArray(record.profile.families))
  assert.ok(Array.isArray(record.extended.events))
  assert.equal(fixture(url('/api/search/?query=Linden'))[1][0].object, record)
  assert.equal(
    fixture(url('/api/people/fixture-person?profile=all'))[1],
    record
  )
  assert.deepEqual(fixture(url('/companion/api/me/identity'))[1], {
    required: false,
    verified_link: true,
    guest_claim: null,
  })
  assert.equal(fixture(url(newsUrl))[1].length, 2)
  longNews = true
  const pages = longNewsUrls.map(path => fixture(url(path)))
  assert.deepEqual(
    pages.map(([status]) => status),
    [200, 200, 200, 200]
  )
  assert.deepEqual(
    pages.map(([, rows]) => rows.length),
    [100, 100, 200, 2]
  )
  assert.deepEqual(
    pages.map(([, , total]) => total),
    [402, 402, 402, 402]
  )
  assert.equal(fixture(url('/api/news/?page=1&pagesize=200'))[0], 400)
  longNews = false
  personHidden = true
  assert.deepEqual(
    fixture(url(newsUrl))[1].map(row => row.changes[0].obj_handle),
    [person.handle]
  )
  assert.deepEqual(fixture(url('/api/people/?handles=fixture-hidden'))[1], [])
  personHidden = false
  for (const [path, keys] of mapEndpoints) {
    const request = url(path)
    if (keys) request.searchParams.set('keys', keys)
    assert.notEqual(mapRead(request), -1)
    request.searchParams.set('own_family', 'I0001')
    assert.equal(fixture(request)[0], 200)
    request.searchParams.set('own_family', 'I9999')
    assert.equal(fixture(request)[0], 400)
  }
  assert.deepEqual(
    fixture(url('/api/places/coordinates/?own_family=I0001'))[1],
    [places[0]]
  )
  const list = url('/api/people/?profile=self,age&locale=fr')
  list.searchParams.set(
    'rules',
    JSON.stringify({rules: [{name: 'IsOwnFamilyOf', values: ['I0001']}]})
  )
  assert.deepEqual(fixture(list)[1], [person])
  assert.equal(fixture(url('/api/oidc/tokens/'), {}, 'POST')[0], 200)
  assert.equal(
    fixture(url('/api/transactions/history/42/undo'), {}, 'POST')[0],
    200
  )
  assert.deepEqual(fixture(url('/api/places/coordinates/'))[1], places)
  console.log('Page request fixtures passed')
  process.exit(0)
}

const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const {pathname} = url
  if (pathname.includes('/api/')) {
    const [status, body, total] = fixture(url, req.headers, req.method)
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Total-Count': String(total ?? (Array.isArray(body) ? body.length : 1)),
    })
    return res.end(JSON.stringify(body))
  }
  const ext = extname(pathname)
  const file = resolve(dist, ext ? `.${pathname}` : 'index.html')
  if (!file.startsWith(dist + sep)) return res.writeHead(404).end()
  const body = await readFile(file).catch(() => null)
  if (!body) return res.writeHead(404).end()
  res.setHeader(
    'Content-Type',
    mime[ext || '.html'] ?? 'application/octet-stream'
  )
  return res.end(body)
})

const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const browserName = process.env.BROWSER ?? 'chromium'
const engine = playwright[browserName]
await new Promise(_resolve => server.listen(0, '127.0.0.1', _resolve))
const origin = `http://127.0.0.1:${server.address().port}`
let browser

async function visit(
  path,
  run,
  {account = 'member', lang = 'en', returnPath, prepare} = {}
) {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    locale: 'en-US',
    viewport,
    hasTouch: phone,
  })
  let deadline
  try {
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === origin) return route.continue()
      if (
        url.hostname === 'tiles.openfreemap.org' &&
        url.pathname.startsWith('/styles/')
      ) {
        return route.fulfill({
          json: {version: 8, sources: {}, layers: []},
          headers: {'Access-Control-Allow-Origin': '*'},
        })
      }
      return route.abort()
    })
    await context.addInitScript(
      ({accessToken, homePerson, lang, returnPath}) => {
        if (!localStorage.getItem('grampsjs_settings')) {
          localStorage.setItem('grampsjs_settings', JSON.stringify({lang}))
        }
        if (returnPath && location.pathname === '/oidc/complete') {
          sessionStorage.setItem('oidc_return_path', returnPath)
        }
        if (accessToken && !localStorage.getItem('grampsjs_auth_session')) {
          localStorage.setItem(
            'grampsjs_auth_session',
            JSON.stringify({
              id: 'fixture',
              accessToken,
              refreshToken: accessToken,
            })
          )
          localStorage.setItem(
            'grampsjs_settings_tree',
            JSON.stringify({'fixture-tree': {homePerson}})
          )
        }
      },
      {
        accessToken:
          account === 'signed-out' ? null : token(account === 'guest'),
        homePerson: person.gramps_id,
        lang,
        returnPath,
      }
    )
    const page = await context.newPage()
    page.setDefaultTimeout(timeout)
    page.setDefaultNavigationTimeout(timeout)
    const failed = new Promise((_resolve, reject) => {
      page.on('pageerror', error => {
        const message = `${account} ${path} page error: ${error.message}`
        console.error(message)
        reject(new Error(message))
      })
      deadline = setTimeout(
        () =>
          reject(
            new Error(`${account} ${path} exceeded the scenario deadline`)
          ),
        4 * timeout
      )
    })
    const requests = []
    const pending = new Set()
    page.on('request', request => {
      const address = new URL(request.url())
      if (address.origin !== origin || !address.pathname.includes('/api/'))
        return
      requests.push(address)
      pending.add(request)
    })
    page.on('requestfinished', request => pending.delete(request))
    page.on('requestfailed', request => pending.delete(request))
    const quiet = async () => {
      let previous = -1
      let stable = 0
      const until = Date.now() + timeout
      while (stable < 8 && Date.now() < until && !page.isClosed()) {
        stable = !pending.size && requests.length === previous ? stable + 1 : 0
        if (stable < 8) await new Promise(resolve => setTimeout(resolve, 75))
        previous = requests.length
      }
      assert.equal(stable, 8, `API requests did not settle on ${path}`)
    }
    await Promise.race([
      failed,
      (async () => {
        await prepare?.(page)
        await page.goto(origin + path, {waitUntil: 'domcontentloaded'})
        await run(page, requests, quiet)
      })(),
    ])
    console.log(
      `${browserName} ${viewport.width}px ${account} ${path}: ${requests.length} API requests`
    )
  } finally {
    clearTimeout(deadline)
    await context.close()
  }
}

const view = (page, name) => page.locator(`grampsjs-view-${name}[active]`)
const count = (requests, path) =>
  requests.filter(url => url.pathname === path).length
const checkProfile = (requests, visitsHome = false) => {
  const expected = visitsHome ? 2 : 1
  assert.equal(count(requests, '/companion/api/me'), expected)
  assert.equal(count(requests, '/api/users/-/'), expected)
}
const noHome = (requests, {allowHomePerson = false} = {}) =>
  assert.deepEqual(
    requests
      .filter(url => homeRead(url) && !(allowHomePerson && homePersonRead(url)))
      .map(url => url.pathname + url.search),
    []
  )
const homeNews = page =>
  view(page, 'dashboard').locator('grampsjs-member-home #news')
const personPath = `/person/${person.gramps_id}`
const hiddenPath = `/person/${hiddenPerson.gramps_id}`
const newsLink = (page, path = personPath) =>
  homeNews(page).locator(`a[href="${path}"]`)
const scope = (page, name) =>
  view(page, name).locator('grampsjs-own-family-scope')
const scopeButton = (page, name, label) =>
  scope(page, name).getByRole('button', {name: label, exact: true})
const givenName = (page, name) =>
  view(page, 'people').locator('grampsjs-table').getByText(name, {exact: true})
const navigate = (page, path) =>
  page
    .locator('gramps-js')
    .evaluate(
      (app, path) =>
        app.dispatchEvent(new CustomEvent('nav', {detail: {path}})),
      path
    )
const waitForPins = (page, expected) =>
  page.waitForFunction(expected => {
    const layer = document
      .querySelector('gramps-js')
      ?.shadowRoot?.querySelector('grampsjs-pages')
      ?.shadowRoot?.querySelector('grampsjs-view-map[active]')
      ?.shadowRoot?.querySelector('grampsjs-map-places-layer')
    return (
      JSON.stringify(layer?.places.map(({handle}) => handle).sort()) ===
      JSON.stringify(expected)
    )
  }, [...expected].sort())
const expectMapReads = (requests, expectedAnchor) => {
  const reads = requests.filter(url => mapRead(url) !== -1)
  assert.deepEqual(reads.map(mapRead).sort(), [0, 1, 2, 3])
  assert.deepEqual(
    reads.map(url => url.searchParams.get('own_family')),
    Array(4).fill(expectedAnchor)
  )
}

async function peopleAfterReturn(chooseBeforeStrings) {
  const stringsRequested = Promise.withResolvers()
  const releaseStrings = Promise.withResolvers()
  try {
    await visit(
      '/oidc/complete#code=fixture',
      async (page, requests, quiet) => {
        await page.waitForURL(origin + '/people')
        await stringsRequested.promise
        const language = lang =>
          page.waitForFunction(
            lang =>
              document.querySelector('gramps-js')?.appState.i18n.lang === lang,
            lang
          )
        if (!chooseBeforeStrings) {
          releaseStrings.resolve()
          await language('fr')
        }
        await givenName(page, 'Linden').first().waitFor()
        assert.equal(
          await scopeButton(page, 'people', 'My family').getAttribute(
            'aria-pressed'
          ),
          'true'
        )
        assert.equal(await givenName(page, 'Juniper').count(), 0)
        if (chooseBeforeStrings) await language('')
        await scopeButton(page, 'people', 'Everyone').click()
        await givenName(page, 'Juniper').first().waitFor()
        releaseStrings.resolve()
        await language('fr')
        await quiet()
        assert.equal(count(requests, '/api/oidc/tokens/'), 1)
        assert.equal(await page.locator('grampsjs-view-dashboard').count(), 0)
        const lists = requests.filter(peopleList)
        assert.deepEqual(
          lists.map(url => [
            url.searchParams.get('locale'),
            familyRule(url)?.values[0] ?? null,
          ]),
          [
            ['fr', person.gramps_id],
            ['fr', null],
          ]
        )
        noHome(requests)
      },
      {
        account: 'signed-out',
        lang: 'fr',
        returnPath: '/people',
        prepare: page =>
          page.route(
            url => url.pathname === '/lang/fr.json',
            async route => {
              stringsRequested.resolve()
              await releaseStrings.promise
              await route.fulfill({json: {}})
            }
          ),
      }
    )
  } finally {
    releaseStrings.resolve()
  }
}

async function mapAfterReturn() {
  const everyoneRequested = Promise.withResolvers()
  const releaseEveryone = Promise.withResolvers()
  let holdEveryone = true
  try {
    await visit(
      '/oidc/complete#code=fixture',
      async (page, requests, quiet) => {
        await page.waitForURL(origin + '/map')
        await view(page, 'map').locator('.maplibregl-canvas').waitFor()
        const [familyPlace, outsidePlace, restoredPlace] = places.map(
          ({handle}) => handle
        )
        await waitForPins(page, [familyPlace])
        await quiet()
        expectMapReads(requests, person.gramps_id)
        noHome(requests)

        let before = requests.length
        await scopeButton(page, 'map', 'Everyone').click()
        await everyoneRequested.promise
        await waitForPins(page, [])
        await scopeButton(page, 'map', 'My family').click()
        await waitForPins(page, [familyPlace])
        releaseEveryone.resolve()
        await quiet()
        await waitForPins(page, [familyPlace])
        const switching = requests.slice(before)
        for (const anchor of [null, person.gramps_id]) {
          expectMapReads(
            switching.filter(
              url => url.searchParams.get('own_family') === anchor
            ),
            anchor
          )
        }
        noHome(switching)

        await navigate(page, 'people')
        await givenName(page, 'Linden').first().waitFor()
        await scopeButton(page, 'people', 'Everyone').click()
        await givenName(page, 'Juniper').first().waitFor()
        await navigate(page, 'revision/42')
        const revision = view(page, 'revision')
        await revision.locator('.undo-button').click()
        await revision
          .locator('md-dialog[open] [slot="actions"] md-filled-button')
          .click()
        await page.waitForURL(origin + '/revisions')
        await quiet()
        assert.equal(undone, true)
        assert.equal(count(requests, '/api/transactions/history/42'), 1)
        assert.equal(
          requests.filter(
            ({pathname, searchParams}) =>
              pathname === '/api/transactions/history/' &&
              searchParams.get('pagesize') === '20' &&
              !searchParams.has('after_id')
          ).length,
          1
        )
        noHome(requests)

        before = requests.length
        await page.evaluate(() => history.go(-3))
        await page.waitForURL(origin + '/map')
        await waitForPins(page, [familyPlace, outsidePlace, restoredPlace])
        assert.equal(
          await scopeButton(page, 'map', 'Everyone').getAttribute(
            'aria-pressed'
          ),
          'true'
        )
        await quiet()
        expectMapReads(requests.slice(before), null)

        await navigate(page, '')
        await newsLink(page).waitFor()
        await quiet()
        assert.equal(count(requests, '/api/news/'), 1)
        before = requests.length
        await page.goBack()
        await waitForPins(page, [familyPlace, outsidePlace, restoredPlace])
        await page.goForward()
        await newsLink(page).waitFor()
        await quiet()
        assert.equal(count(requests, '/api/news/'), 1)
        assert.equal(
          requests.slice(before).filter(url => mapRead(url) !== -1).length,
          0
        )
      },
      {
        account: 'signed-out',
        returnPath: '/map',
        prepare: page =>
          page.route(
            url => mapRead(url) === 0 && !url.searchParams.has('own_family'),
            async route => {
              if (holdEveryone) {
                holdEveryone = false
                everyoneRequested.resolve()
                await releaseEveryone.promise
              }
              await route.fallback()
            }
          ),
      }
    )
  } finally {
    releaseEveryone.resolve()
  }
}

try {
  browser = await engine.launch({
    timeout,
    ...(browserName === 'chromium' && {
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
      ],
    }),
  })
  const routes = [
    ['/people', 'people', '/api/people/'],
    ['/map', 'map', '/api/places/coordinates/'],
    ['/tree/hourglass/I0001', 'tree', '/api/people/'],
    ['/person/I0001', 'person', '/api/people/'],
    ['/search', 'search', '/api/search/'],
    ['/identity', 'identity', '/companion/api/me/identity'],
    ['/help', 'help'],
  ]
  const checkRoute = ([path, name, endpoint]) =>
    visit(path, async (page, requests, quiet) => {
      const current = view(page, name)
      await current.waitFor()
      if (name === 'search') {
        const input = current.locator('#search-field input')
        await input.fill('Linden')
        await current.locator(`md-list-item[href="${personPath}"]`).waitFor()
        await input.press('Enter')
      }
      if (name === 'person')
        await current.locator('grampsjs-person h2:not(#headline)').waitFor()
      if (name === 'identity')
        await current
          .locator(`md-filled-button[href="${personPath}"]`)
          .waitFor()
      // On a busy computer the page can stay silent before its first read.
      const until = Date.now() + timeout
      const silent = () => endpoint && !count(requests, endpoint)
      while (silent() && Date.now() < until)
        await new Promise(resolve => setTimeout(resolve, 75))
      await quiet()
      if (endpoint)
        assert.ok(
          count(requests, endpoint) > 0,
          `${path} should read ${endpoint}`
        )
      if (name === 'person') {
        assert.equal(
          requests.filter(
            url =>
              url.pathname === endpoint &&
              url.searchParams.get('gramps_id') === person.gramps_id &&
              url.searchParams.get('profile') === 'all' &&
              url.searchParams.get('extend') === 'all'
          ).length,
          1
        )
      }
      if (name === 'search') assert.equal(count(requests, endpoint), 2)
      noHome(requests, {allowHomePerson: name === 'tree' || name === 'person'})
      assert.equal(await page.locator('grampsjs-view-dashboard').count(), 0)
      checkProfile(requests)
    })
  await Promise.all(routes.slice(0, 3).map(checkRoute))
  await Promise.all(routes.slice(3).map(checkRoute))

  longNews = true
  try {
    await visit('/', async (page, requests, quiet) => {
      await newsLink(page).waitFor()
      await newsLink(page, hiddenPath).waitFor()
      await quiet()
      assert.deepEqual(
        requests
          .filter(url => url.pathname === '/api/news/')
          .map(url => url.pathname + url.search),
        longNewsUrls
      )
    })
  } finally {
    longNews = false
  }

  await visit('/', async (page, requests, quiet) => {
    await newsLink(page).waitFor()
    await newsLink(page, hiddenPath).waitFor()
    await quiet()
    checkProfile(requests, true)
    assert.equal(count(requests, '/api/news/'), 1)
    assert.equal(count(requests, '/api/anniversaries/home/'), 1)
    assert.equal(
      requests.filter(url => homeRead(url) && url.pathname === '/api/events/')
        .length,
      1
    )
    assert.equal(
      requests.filter(url => homeRead(url) && url.pathname === '/api/media/')
        .length,
      1
    )

    await homeNews(page).evaluate(panel =>
      panel.setAttribute('data-retained', '')
    )
    await page.evaluate(() =>
      document
        .querySelector('gramps-js')
        .dispatchEvent(new CustomEvent('nav', {detail: {path: 'people'}}))
    )
    await view(page, 'people').waitFor()
    await quiet()
    const beforeReturn = requests.length
    await page.goBack()
    await newsLink(page, hiddenPath).waitFor()
    assert.equal(await homeNews(page).getAttribute('data-retained'), '')
    await quiet()
    assert.deepEqual(requests.slice(beforeReturn).filter(homeRead), [])

    await page.goForward()
    await view(page, 'people').waitFor()
    await quiet()
    personHidden = true
    const beforeChange = requests.length
    await page.evaluate(() => window.dispatchEvent(new Event('db:changed')))
    await quiet()
    assert.equal(count(requests.slice(beforeChange), '/api/news/'), 0)
    const beforeChangedReturn = requests.length
    await page.goBack()
    await newsLink(page).waitFor()
    await quiet()
    assert.equal(await newsLink(page, hiddenPath).count(), 0)
    assert.equal(await homeNews(page).getAttribute('data-retained'), '')
    assert.equal(count(requests.slice(beforeChangedReturn), '/api/news/'), 1)
    personHidden = false
  })

  for (const path of ['/', '/people']) {
    await visit(
      path,
      async (page, requests, quiet) => {
        await view(page, 'dashboard').locator('grampsjs-guest-home').waitFor()
        assert.equal(new URL(page.url()).pathname, '/')
        await quiet()
        assert.equal(count(requests, '/companion/api/me/identity/anchors'), 1)
      },
      {account: 'guest'}
    )
  }

  await visit(
    '/login',
    async (page, requests, quiet) => {
      const login = page.locator('grampsjs-login')
      await login.locator('#username').fill('fixture-member')
      await login.locator('#password').fill('fixture-input')
      await quiet()
      assert.equal(await page.locator('grampsjs-view-dashboard').count(), 0)
      await login.locator('md-filled-button[type=submit]').click()
      await page.waitForURL(origin + '/')
      await newsLink(page).waitFor()
      await quiet()
      checkProfile(requests, true)
      assert.equal(count(requests, '/api/news/'), 1)
    },
    {account: 'signed-out'}
  )
  await peopleAfterReturn(true)
  await peopleAfterReturn(false)
  await mapAfterReturn()
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
}
