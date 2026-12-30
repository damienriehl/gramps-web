// Build with npm run build, then run this script on the host.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, resolve, sep} from 'node:path'

const dist = resolve(process.env.DIST ?? 'dist')
const newsUrl = '/api/news/?page=1&pagesize=100'
const timeout = 10000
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
const etag = '"fixture-news"'
const changedEtag = '"fixture-news-changed"'
let personHidden = false

function token(guest) {
  const claims = {
    sub: guest ? 'fixture-guest' : 'fixture-member',
    tree: 'fixture-tree',
    exp: 9999999999,
    permissions: guest ? ['EditOwnUser'] : ['EditOwnUser', 'ViewPrivate'],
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
      (query.get('rules') ?? '').includes('Blog'))
  )
}

function fixture(url, headers = {}) {
  const {pathname, searchParams: query} = url
  const auth = headers.authorization
  const guest = auth === `Bearer ${token(true)}`
  const people = personHidden ? [person] : [person, hiddenPerson]
  if (pathname === '/api/oidc/config/') return [200, {enabled: false}]
  if (pathname === '/api/token/')
    return [200, {access_token: token(false), refresh_token: token(false)}]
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
    const validator = personHidden ? changedEtag : etag
    if (headers['if-none-match'] === validator) return [304, null, validator]
    return [
      200,
      people.map(({handle}, index) => ({
        timestamp: 1700000000 - index * 86400,
        changes: [{obj_class: 'Person', obj_handle: handle, trans_type: 1}],
      })),
      validator,
    ]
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
  assert.equal(fixture(url(newsUrl))[2], etag)
  assert.equal(fixture(url(newsUrl), {'if-none-match': etag})[0], 304)
  assert.ok(homeRead(url(newsUrl)))
  assert.ok(homeRead(url('/api/media/?rules=Home%20page')))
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
  personHidden = true
  assert.equal(fixture(url(newsUrl), {'if-none-match': etag})[2], changedEtag)
  assert.deepEqual(fixture(url('/api/people/?handles=fixture-hidden'))[1], [])
  console.log('Page request fixture passed (17 assertions)')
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
// WebKit reports a 304 as 200 to Playwright, so count it at the server.
let unchangedNews = 0
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const {pathname} = url
  if (pathname.includes('/api/')) {
    const [status, body, validator] = fixture(url, req.headers)
    if (status === 304 && pathname === '/api/news/') unchangedNews += 1
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Total-Count': String(Array.isArray(body) ? body.length : 1),
      ...(validator && {ETag: validator}),
    })
    return res.end(status === 304 ? undefined : JSON.stringify(body))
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
const engine = playwright[process.env.BROWSER ?? 'chromium']
await new Promise(_resolve => server.listen(0, '127.0.0.1', _resolve))
const origin = `http://127.0.0.1:${server.address().port}`
let browser

async function visit(path, run, account = 'member') {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    locale: 'en-US',
  })
  let deadline
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort()
    )
    if (account !== 'signed-out') {
      await context.addInitScript(
        ({accessToken, homePerson}) => {
          if (!localStorage.getItem('grampsjs_auth_session')) {
            localStorage.setItem(
              'grampsjs_auth_session',
              JSON.stringify({
                id: 'fixture',
                accessToken,
                refreshToken: accessToken,
              })
            )
          }
          localStorage.setItem(
            'grampsjs_settings_tree',
            JSON.stringify({'fixture-tree': {homePerson}})
          )
        },
        {accessToken: token(account === 'guest'), homePerson: person.gramps_id}
      )
    }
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
        () => reject(new Error(`${account} ${path} exceeded ${timeout} ms`)),
        timeout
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
      while (stable < 6 && Date.now() < until && !page.isClosed()) {
        stable = !pending.size && requests.length === previous ? stable + 1 : 0
        if (stable < 6) await new Promise(resolve => setTimeout(resolve, 75))
        previous = requests.length
      }
      assert.equal(stable, 6, `API requests did not settle on ${path}`)
    }
    await Promise.race([
      failed,
      (async () => {
        await page.goto(origin + path, {waitUntil: 'domcontentloaded'})
        await run(page, requests, quiet)
      })(),
    ])
    console.log(`${account} ${path}: ${requests.length} API requests`)
  } finally {
    clearTimeout(deadline)
    await context.close()
  }
}

const view = (page, name) => page.locator(`grampsjs-view-${name}[active]`)
const count = (requests, path) =>
  requests.filter(url => url.pathname === path).length
const checkProfile = requests => {
  assert.equal(count(requests, '/companion/api/me'), 1)
  assert.equal(count(requests, '/api/users/-/'), 1)
}
// The app loads the configured Home person even on another route.
const noHome = requests =>
  assert.deepEqual(
    requests
      .filter(url => homeRead(url) && !homePersonRead(url))
      .map(url => url.pathname + url.search),
    []
  )
const homeNews = page =>
  view(page, 'dashboard').locator('grampsjs-member-home #news')
const personPath = `/person/${person.gramps_id}`
const hiddenPath = `/person/${hiddenPerson.gramps_id}`
const newsLink = (page, path = personPath) =>
  homeNews(page).locator(`a[href="${path}"]`)

try {
  browser = await engine.launch({timeout})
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
      noHome(requests)
      assert.equal(await page.locator('grampsjs-view-dashboard').count(), 0)
      checkProfile(requests)
    })
  await Promise.all(routes.slice(0, 3).map(checkRoute))
  await Promise.all(routes.slice(3).map(checkRoute))

  const memberHome = visit('/', async (page, requests, quiet) => {
    await newsLink(page).waitFor()
    await newsLink(page, hiddenPath).waitFor()
    await quiet()
    checkProfile(requests)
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
    await quiet()
    assert.deepEqual(
      requests
        .slice(beforeReturn)
        .filter(homeRead)
        .map(url => url.pathname + url.search),
      [newsUrl]
    )
    assert.equal(unchangedNews, 1)

    await homeNews(page).evaluate(panel =>
      panel.setAttribute('data-retained', '')
    )
    await page.goForward()
    await view(page, 'people').waitFor()
    await quiet()
    let failCheck
    const held = new Promise(resolve => {
      failCheck = resolve
    })
    const holdNews = async route => {
      assert.ok(route.request().headers()['if-none-match'])
      await held
      await route.fulfill({status: 500, json: {message: 'Unavailable'}})
    }
    const newsRequest = url => url.pathname === '/api/news/'
    await page.route(newsRequest, holdNews)
    const beforeFailure = requests.length
    try {
      const requested = page.waitForRequest(
        req => new URL(req.url()).pathname === '/api/news/'
      )
      await page.goBack()
      await requested
      await newsLink(page, hiddenPath).waitFor()
      assert.equal(await homeNews(page).getAttribute('data-retained'), '')
    } finally {
      failCheck()
    }
    await quiet()
    await page.unroute(newsRequest, holdNews)
    assert.equal(await homeNews(page).getAttribute('data-retained'), '')
    // The record button refreshes its config when Home is revisited.
    assert.deepEqual(
      requests
        .slice(beforeFailure)
        .filter(url => url.pathname !== '/recordings/api/config')
        .map(url => url.pathname + url.search),
      [newsUrl]
    )

    await page.goForward()
    await view(page, 'people').waitFor()
    await quiet()
    personHidden = true
    const beforeChange = requests.length
    await page.goBack()
    await newsLink(page).waitFor()
    await quiet()
    assert.equal(await newsLink(page, hiddenPath).count(), 0)
    assert.equal(count(requests.slice(beforeChange), '/api/news/'), 1)

    await page.goForward()
    await view(page, 'people').waitFor()
    await quiet()
    const beforeEdit = requests.length
    await page.evaluate(() => window.dispatchEvent(new Event('db:changed')))
    await quiet()
    noHome(requests.slice(beforeEdit))
  })

  const guestHomes = ['/', '/people'].map(path =>
    visit(
      path,
      async (page, requests, quiet) => {
        await view(page, 'dashboard').locator('grampsjs-guest-home').waitFor()
        assert.equal(new URL(page.url()).pathname, '/')
        await quiet()
        noHome(requests)
        assert.equal(count(requests, '/companion/api/me/identity/anchors'), 1)
      },
      'guest'
    )
  )

  const signIn = visit(
    '/login',
    async (page, requests, quiet) => {
      const login = page.locator('grampsjs-login')
      await login.locator('#username').fill('fixture-member')
      await login.locator('#password').fill('fixture-input')
      await quiet()
      noHome(requests)
      await login.locator('md-filled-button[type=submit]').click()
      await page.waitForURL(origin + '/')
      await newsLink(page).waitFor()
      await quiet()
      checkProfile(requests)
      assert.equal(count(requests, '/api/news/'), 1)
    },
    'signed-out'
  )
  await Promise.all([memberHome, ...guestHomes, signIn])
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
}
