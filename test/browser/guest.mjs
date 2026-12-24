// A Guest's walk through the app, and the service worker's picture cache,
// against synthetic API responses. Run `npm run build`, then
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
//     node test/browser/guest.mjs <screenshot folder>
// It serves dist/ on a local port and contacts nothing else.
import assert from 'node:assert/strict'
import {mkdir, readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve} from 'node:path'

const [folder] = process.argv.slice(2)
assert(folder, 'Name a folder for the screenshots.')
await mkdir(folder, {recursive: true})
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')

const event = (type, date, place = 'Synthetic Harbor') => ({
  type,
  date,
  place,
  place_name: place,
  summary: type,
  citations: 0,
})
const life = (index, given, surname, sex, born, died) => {
  const name = `${given} ${surname}`
  return {
    handle: `person-${index}`,
    gramps_id: `I${index}`,
    gender: sex === 'F' ? 0 : 1,
    primary_name: {first_name: given, surname_list: [{surname, primary: true}]},
    alternate_names: [],
    media_list: [{ref: 'picture', rect: []}],
    event_ref_list: [],
    family_list: ['family-1'],
    parent_family_list: [],
    attribute_list: [],
    address_list: [],
    urls: [],
    lds_ord_list: [],
    person_ref_list: [],
    citation_list: [],
    note_list: [],
    tag_list: [],
    private: false,
    change: 1700000000,
    backlinks: {},
    extended: {
      media: [],
      events: [],
      families: [],
      parent_families: [],
      notes: [],
      citations: [],
      tags: [],
      backlinks: {},
      people: [],
    },
    profile: {
      handle: `person-${index}`,
      gramps_id: `I${index}`,
      sex,
      name_given: given,
      name_surname: surname,
      name_display: name,
      birth: event('Birth', born),
      death: event('Death', died),
      events: [event('Birth', born), event('Death', died)],
      families: [],
      other_parent_families: [],
      primary_parent_family: {},
    },
  }
}
const people = [
  life(1, 'Aster', 'Finch', 'F', '1861-02-03', '1932-04-05'),
  life(2, 'Wren', 'Finch', 'M', '1858-06-07', '1929-08-09'),
  life(3, 'Rowan', 'Finch', 'M', '1890-01-02', '1961-03-04'),
]
const media = {
  handle: 'picture',
  gramps_id: 'O1',
  checksum: 'c1',
  mime: 'image/svg+xml',
  desc: 'A synthetic picture',
  path: 'picture.svg',
  attribute_list: [],
  backlinks: {},
  extended: {backlinks: {}},
  profile: {},
}

const family = {
  handle: 'family-1',
  gramps_id: 'F1',
  father_handle: 'person-2',
  mother_handle: 'person-1',
  backlinks: {},
  child_ref_list: [{ref: 'person-3', frel: 'Birth', mrel: 'Birth'}],
  event_ref_list: [],
  extended: {events: [], media: [], notes: [], citations: [], tags: []},
  profile: {
    handle: 'family-1',
    gramps_id: 'F1',
    father: {...people[1].profile},
    mother: {...people[0].profile},
    children: [{...people[2].profile}],
    marriage: event('Marriage', '1885'),
    divorce: {},
    events: [],
  },
}
for (const {extended} of people) extended.media = [media]
for (const person of people.slice(0, 2)) {
  person.profile.families = [family.profile]
  person.extended.families = [family]
}
people[2].family_list = []
people[2].parent_family_list = ['family-1']
people[2].profile.primary_parent_family = family.profile
people[2].extended.parent_families = [family]
people[2].extended.primary_parent_family = family

// Three accounts. `role` is live; a token keeps the role of its time of issue.
const accounts = {guest: {role: 0}, member: {role: 1}, other: {role: 1}}
const permissions = [['EditOwnUser'], ['EditOwnUser', 'ViewPrivate']]
let serial = 0
const issue = sub =>
  `fixture.${Buffer.from(
    JSON.stringify({
      sub,
      tree: 'synthetic-tree',
      exp: 9999999999,
      serial: ++serial,
      permissions: permissions[accounts[sub].role],
    })
  ).toString('base64url')}.fixture`
const claimsOf = token =>
  JSON.parse(Buffer.from(token.split('.')[1], 'base64url'))

let claim = null
const anchors = [
  {choice_id: 'one', name: 'Aster Finch', gramps_id: 'I1'},
  {choice_id: 'two', name: 'Wren Finch', gramps_id: null},
]
const calls = []
const pictures = []

async function picture(url, claims, response) {
  const {sub} = claims
  pictures.push({sub, path: url.pathname})
  if (url.pathname.includes('/slow/')) {
    await new Promise(_resolve => {
      setTimeout(_resolve, 700)
    })
  }
  // The most cacheable answer that the API gives
  response.setHeader('Cache-Control', 'max-age=31536000, immutable')
  response.setHeader('Content-Type', 'image/svg+xml')
  response.end(
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#7a8a99"/><text x="20" y="100">${sub}-${pictures.length}</text></svg>`
  )
}

// What the API allows a Guest, as in gramps_webapi/api/guest.py
const guestRoutes = [
  /^\/api\/(metadata|translations(\/\w+)?|users\/-|trees\/-\/config|token\/refresh)\/?$/,
  /^\/api\/(people|families|events|media|notes|citations|sources|repositories|places|tags)\/[^/]+$/,
  /^\/api\/people\/[^/]+\/timeline$/,
  /^\/api\/relations\/[^/]+\/[^/]+(\/paths|\/all)?$/,
  /^\/api\/search\/$/,
]
const lookups = /^\/api\/(people|families|events|media|notes|citations)\/$/
const refusedToGuest = (path, url) =>
  path.startsWith('/api/') &&
  !guestRoutes.some(route => route.test(path)) &&
  !(
    lookups.test(path) &&
    (url.searchParams.get('gramps_id') ||
      url.searchParams.get('handles') ||
      (path === '/api/people/' && url.searchParams.get('rules')))
  )

function api(path, url, claims, body) {
  const {sub} = claims
  const account = accounts[sub]
  if (!account.role && refusedToGuest(path, url))
    return [{error: {message: 'Guests cannot use this'}}, 403]
  const found = people.find(({gramps_id: id, handle}) =>
    [url.searchParams.get('gramps_id'), path.split('/')[3]].some(
      key => key === id || key === handle
    )
  )
  switch (path) {
    case '/api/token/refresh/':
      return [{access_token: issue(sub)}]
    case '/api/metadata/':
      return [
        {
          gramps_webapi: {version: '3.27.0'},
          database: {schema: '21.0.0', actual_schema: '21', name: 'Finches'},
          locale: {language: 'en'},
          search: {},
          object_counts: {people: 3, families: 1, events: 6, media: 1},
          default_person: 'person-1',
        },
      ]
    case '/api/users/-/':
      return [
        {
          name: sub,
          full_name: 'Rowan',
          role: account.role,
          person_handle: null,
        },
      ]
    case '/api/people/':
      return url.searchParams.has('gramps_id')
        ? found
          ? [[found]]
          : [{error: {message: 'Not found'}}, 404]
        : [people]
    case '/api/families/':
      return [[family]]
    case '/api/search/':
      return [
        people.map(object => ({
          object_type: 'person',
          handle: object.handle,
          object,
        })),
      ]
    case '/me':
      return [{role: account.role, verified_link: true, introduction: null}]
    case '/me/identity':
      // As the companion does for a token that names an earlier role
      if (claims.permissions.length !== permissions[account.role].length)
        return [{error: 'scoped_token'}, 403]
      return [
        account.role
          ? {required: false, verified_link: true, claim: null}
          : {required: false, verified_link: false, guest_claim: claim},
      ]
    case '/me/identity/anchors':
      return [{anchors}]
    case '/me/identity/guest-claim':
      claim = {id: 'claim-one', version: 1, state: 'open'}
      calls.push({path, body})
      return [claim, 201]
    default:
      if (/^\/people\/[^/]+\/items$/.test(path)) return [{items: []}]
      if (/^\/api\/people\/[^/]+$/.test(path)) return [found]
      if (/^\/api\/families\/[^/]+$/.test(path)) return [family]
      if (path === '/api/media/picture') return [media]
      return [path.endsWith('/config') ? {} : []]
  }
}

const types = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
}
const root = resolve('dist')
const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  const {pathname} = url
  if (/^\/(companion\/)?api\//.test(pathname)) {
    const token =
      request.headers.authorization?.replace('Bearer ', '') ??
      url.searchParams.get('jwt')
    const claims = token ? claimsOf(token) : {}
    if (/^\/api\/media\/[^/]+\/(thumbnail|tile|file|cropped)/.test(pathname)) {
      picture(url, claims, response)
      return
    }
    let text = ''
    for await (const chunk of request) text += chunk
    const path = pathname.replace('/companion/api', '')
    const body = text ? JSON.parse(text) : null
    const [json, status = 200] =
      path === '/api/oidc/config/'
        ? [{enabled: false}]
        : accounts[claims.sub]
        ? api(path, url, claims, body)
        : [{}, 401]
    if (status >= 400) calls.push({path: request.url, status})
    response.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      'X-Total-Count': json?.length ?? 1,
    })
    response.end(JSON.stringify(json))
    return
  }
  const file = extname(pathname) ? resolve(join(root, pathname)) : ''
  const content =
    file.startsWith(root) && (await readFile(file).catch(() => null))
  response.setHeader(
    'Content-Type',
    content ? types[extname(file)] ?? 'application/octet-stream' : 'text/html'
  )
  response.end(content || (await readFile(join(root, 'index.html'))))
})
await new Promise(_resolve => {
  server.listen(0, '127.0.0.1', _resolve)
})
const origin = `http://127.0.0.1:${server.address().port}`

async function visit(browser, sub, options) {
  const context = await browser.newContext({baseURL: origin, ...options})
  await context.route(
    url => url.origin !== origin,
    // The map asks for its style. Answer with an empty one.
    route => route.fulfill({json: {version: 8, sources: {}, layers: []}})
  )
  await context.addInitScript(token => {
    if (localStorage.getItem('signed-in')) return
    localStorage.setItem('signed-in', 'once')
    localStorage.setItem(
      'grampsjs_auth_session',
      JSON.stringify({id: 'one', accessToken: token, refreshToken: token})
    )
  }, issue(sub))
  const page = await context.newPage()
  const problems = []
  page.on('pageerror', error => problems.push(error.message))
  return {context, page, problems, bar: page.locator('grampsjs-guest-bar')}
}

const small = target =>
  target.evaluate(host => {
    const found = []
    const walk = node => {
      if (
        node.matches?.(
          'a, button, input, textarea, select, md-filled-button, md-filled-tonal-button, md-outlined-button, md-text-button'
        )
      ) {
        const box = node.matches('input') ? node.closest('form') : node
        const {width, height} = box.getBoundingClientRect()
        if (width && (width < 44 || height < 44))
          found.push(`${node.localName}#${node.id} ${width}×${height}`)
        return
      }
      ;[...(node.shadowRoot?.children ?? []), ...node.children].forEach(walk)
    }
    walk(host)
    return found
  })

const browsing = "You're seeing relatives who have passed away."
const waiting = 'Waiting for a family admin to confirm you.'
const upgraded = 'You now have full access.'
const guestPages = [
  '/',
  '/tree',
  '/tree/ancestor/I3',
  '/bookmarks',
  '/person/I1',
  '/person/I3',
  '/family/F1',
  '/search',
  '/settings/user',
  '/help',
  '/identity',
]
const closedPages = [
  '/blog',
  '/timeline',
  '/map',
  '/people',
  '/families',
  '/events',
  '/places',
  '/place/P1',
  '/sources',
  '/source/S1',
  '/citations',
  '/repositories',
  '/notes',
  '/tags',
  '/medialist',
  '/recent',
  '/anniversaries',
  '/notifications',
  '/review',
  '/my-suggestions',
  '/tasks',
  '/reports',
  '/export',
  '/revisions',
  '/dna-matches',
  '/chat',
  '/new_person',
  '/settings/users',
  '/settings/info',
]

async function walk(browser, size, options) {
  accounts.guest.role = 0
  claim = null
  const {context, page, problems, bar} = await visit(browser, 'guest', {
    serviceWorkers: 'block',
    ...options,
  })
  const settle = async () => {
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(250)
  }
  const shoot = async name => {
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      ),
      `${name} scrolls sideways.`
    )
    await page.screenshot({
      path: join(folder, `${size}-${options.colorScheme}-${name}.png`),
    })
  }
  const said = () => bar.locator('[role=status]').textContent()

  for (const path of guestPages) {
    calls.length = 0
    await page.goto(path)
    await settle()
    const name = path.slice(1).replaceAll('/', '-') || 'home'
    await shoot(name)
    assert.deepEqual(calls, [], `${path} asked for something refused`)
    assert.equal(
      await page.getByText(/^Error/).count(),
      0,
      `${path} shows an error`
    )
    if (/^\/($|tree|person)/.test(path)) assert.equal(await said(), browsing)
    else assert.equal(await bar.count(), 0)
    const controls = page.getByRole('button', {
      name: /suggest|agree|edit|^review|delete|^add$/i,
    })
    // A page that is not shown can stay mounted.
    for (const control of await controls.all())
      assert(!(await control.isVisible()), `${path}: ${control}`)
  }
  for (const path of closedPages) {
    await page.goto(path)
    await page.locator('grampsjs-guest-home').waitFor()
    assert.equal(page.url(), `${origin}/`)
  }
  await page.keyboard.press('n')
  await page.keyboard.press('p')
  assert.equal(page.url(), `${origin}/`)
  await settle()
  assert.deepEqual(await small(bar), [])
  const home = page.locator('grampsjs-guest-home')
  assert.deepEqual(await small(home), [])

  // Every menu entry leads to a page of its own.
  if (size === 'phone') await page.getByRole('button', {name: 'Menu'}).click()
  const menu = page.locator('grampsjs-main-menu')
  const hrefs = await menu
    .locator('a')
    .evaluateAll(links => links.map(link => link.getAttribute('href')))
  assert.deepEqual(
    hrefs.filter(href => !guestPages.includes(href)),
    []
  )
  await page.waitForTimeout(400)
  await shoot('menu')
  await page.goto('/')
  await settle()
  await page.getByRole('button', {name: 'Settings'}).click()
  await page.waitForTimeout(400)
  await shoot('account-menu')
  await page.goto('/')
  await settle()

  await home.getByRole('combobox').fill('Finch')
  await home.locator('.panel').getByText('Rowan Finch').waitFor()
  await settle()
  await shoot('home-search')
  await page.goto('/')
  await home.getByRole('link', {name: 'Aster Finch'}).click()
  await page.waitForURL('**/person/I1')
  await page.goto('/')
  await home.getByRole('button', {name: 'Wren Finch'}).click()
  await page.waitForURL('**/search')
  await settle()
  await shoot('ancestor-search')

  await page.goto('/person/I1')
  await bar.getByRole('link', {name: 'See the whole family'}).click()
  await page.waitForURL('**/identity')
  const form = page.locator('grampsjs-guest-identity')
  await form.getByLabel('Your first name').fill('Rowan')
  await form.getByLabel('Your last name').fill('Finch')
  assert.equal(await form.locator('select').count(), 0)
  await form.getByRole('radio', {name: 'Aster Finch'}).check()
  await settle()
  await shoot('form')
  await form.getByRole('button', {name: 'Submit for review'}).click()
  await form
    .getByText('Thanks! A family admin will confirm you soon.')
    .waitFor()
  await settle()
  await shoot('form-submitted')
  await form.getByRole('button', {name: 'Change my answer'}).click()
  await form.getByRole('radio', {name: 'Wren Finch'}).waitFor()
  await settle()
  assert.deepEqual(await small(form), [])
  await shoot('form-change')
  await form.getByRole('button', {name: 'Browse now'}).click()
  await page.waitForURL('**/person/I1')
  await bar.getByText(waiting).waitFor()
  await settle()
  await shoot('person-waiting')
  for (const path of ['/', '/tree/ancestor/I3', '/person/I3']) {
    await page.goto(path)
    await settle()
    assert.equal(await said(), waiting)
  }

  claim = {...claim, version: 2, state: 'rejected'}
  await page.goto('/')
  await settle()
  await shoot('home-declined')
  assert.match(await said(), /You can try again/)
  await bar.getByRole('link', {name: 'See the whole family'}).click()
  await form.getByRole('button', {name: 'Submit for review'}).waitFor()
  await settle()
  await shoot('form-declined')

  // A reviewer confirms while the app is open. Coming back to it is enough.
  claim = {id: 'claim-two', version: 1, state: 'open'}
  await page.goto('/person/I1')
  await bar.getByText(waiting).waitFor()
  await settle()
  accounts.guest.role = 1
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange'))
  )
  await bar.getByText(upgraded).waitFor()
  await settle()
  await shoot('person-upgraded')
  await bar.getByRole('button', {name: 'Close'}).click()
  await bar.waitFor({state: 'detached'})
  assert.deepEqual(problems, [])
  await context.close()

  // Or a reviewer confirms while it is closed.
  accounts.guest.role = 0
  const later = await visit(browser, 'guest', {
    serviceWorkers: 'block',
    ...options,
  })
  await later.page.goto('/')
  await later.bar.getByText(waiting).waitFor()
  accounts.guest.role = 1
  await later.page.goto('/')
  await later.bar.getByText(upgraded).waitFor()
  await later.page.waitForLoadState('networkidle')
  await later.page.goto('/')
  await later.page.locator('grampsjs-member-home').waitFor()
  assert.equal(await later.bar.count(), 0)
  assert.deepEqual(later.problems, [])
  await later.context.close()
  console.log(`Passed: ${size} ${options.colorScheme}`)
}

async function checkCache(browser) {
  accounts.guest.role = 0
  claim = null
  const {context, page} = await visit(browser, 'member')
  await context.addInitScript(() => {
    if (!navigator.serviceWorker.controller)
      caches
        .open('gramps-thumbnails-v1')
        .then(cache => cache.put('/old', new Response('old')))
  })
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  await page.waitForLoadState('networkidle')

  const thumbnail = '/api/media/one/thumbnail/200'
  const tile = '/api/media/one/tile/1/0/0'
  const load = (path, token, header = false) =>
    page.evaluate(
      async ([_path, _token, _header]) => {
        const response = await fetch(
          `${_path}?checksum=c1${_header ? '' : `&jwt=${_token}`}`,
          _header ? {headers: {Authorization: `Bearer ${_token}`}} : {}
        )
        return (await response.text()).match(/>(\w+-\d+)</)[1]
      },
      [path, token, header]
    )
  const stored = () =>
    page.evaluate(async () => {
      const found = []
      for (const name of await caches.keys())
        if (/thumbnails|tiles/.test(name))
          for (const {url} of await (await caches.open(name)).keys())
            found.push(url)
      return found
    })
  const clear = () =>
    page.evaluate(() =>
      navigator.serviceWorker.controller.postMessage({
        type: 'CLEAR_MEDIA_CACHES',
      })
    )
  const untilEmpty = async () => {
    for (let tries = 0; (await stored()).length; tries += 1) {
      assert(tries < 40, 'The picture caches are not empty.')
      await page.waitForTimeout(50)
    }
  }
  const untilStored = async count => {
    for (let tries = 0; (await stored()).length < count; tries += 1) {
      assert(tries < 40, `Fewer than ${count} pictures were stored.`)
      await page.waitForTimeout(50)
    }
  }
  assert(!(await page.evaluate(() => caches.has('gramps-thumbnails-v1'))))
  await clear()
  await untilEmpty()

  for (const [path, header] of [
    [thumbnail, false],
    [tile, true],
  ]) {
    const first = await load(path, issue('member'), header)
    assert.match(first, /^member-/)
    await untilStored(path === tile ? 2 : 1)
    // A rotated token still finds the picture.
    assert.equal(await load(path, issue('member'), header), first)
  }
  console.log('Passed: a Member reads stored pictures')

  assert(!(await stored()).some(url => url.includes('jwt')))
  // The clear message can get lost, so another reader arrives without it.
  assert.match(await load(thumbnail, issue('other')), /^other-/)
  await untilStored(1)
  assert.equal((await stored()).length, 1)
  assert.match(await load(tile, issue('other'), true), /^other-/)
  console.log("Passed: another Member never sees the first one's pictures")

  for (const [path, header] of [
    [thumbnail, false],
    [tile, true],
    ['/api/media/one/file', false],
    ['/api/media/one/cropped/1/1/9/9', false],
  ]) {
    const first = await load(path, issue('guest'), header)
    assert.match(first, /^guest-/)
    assert.notEqual(await load(path, issue('guest'), header), first)
  }
  assert.deepEqual(await stored(), [])
  console.log('Passed: nothing is stored for a Guest')

  // A picture is a day old: it was stored then, however recently it was used.
  const recent = await load(thumbnail, issue('member'))
  await untilStored(1)
  const age = hours =>
    page.evaluate(async _hours => {
      const cache = await caches.open('gramps-thumbnails-v2')
      const [key] = await cache.keys()
      const response = await cache.match(key)
      const headers = new Headers(response.headers)
      headers.set('X-Gramps-Stored-At', Date.now() - _hours * 3600000)
      await cache.put(key, new Response(await response.text(), {headers}))
    }, hours)
  await age(23)
  assert.equal(await load(thumbnail, issue('member')), recent)
  await age(24)
  assert.notEqual(await load(thumbnail, issue('member')), recent)
  console.log('Passed: a stored picture lasts 24 hours')

  // A sign-out arrives while a picture is on its way.
  const slow = load('/api/media/slow/thumbnail/200', issue('member'))
  await page.waitForTimeout(200)
  await clear()
  await slow
  await page.waitForTimeout(300)
  assert.deepEqual(await stored(), [])
  console.log('Passed: a late picture is not stored after a sign-out')

  // The app itself clears them: at sign-out, and when a role changes.
  await load(thumbnail, issue('member'))
  await untilStored(1)
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', {name: 'Settings'}).click()
  await page.getByRole('menuitem', {name: 'Log out'}).click()
  await untilEmpty()
  await context.close()
  console.log('Passed: signing out clears the stored pictures')

  // Real picture elements on a page, for each role
  for (const sub of ['guest', 'member']) {
    const viewer = await visit(browser, sub)
    await viewer.page.goto('/')
    await viewer.page.waitForFunction(() => navigator.serviceWorker.controller)
    const seen = async () => {
      pictures.length = 0
      await viewer.page.goto('/person/I1')
      await viewer.page.waitForLoadState('networkidle')
      await viewer.page.waitForTimeout(500)
      return pictures.length
    }
    assert(await seen(), 'The page shows no picture.')
    const again = await seen()
    assert.equal(again > 0, sub === 'guest', `${sub} fetched ${again} again`)
    assert.deepEqual(viewer.problems, [])
    await viewer.context.close()
  }
  console.log('Passed: pages refetch pictures for a Guest only')
}

const browser = await chromium.launch()
try {
  await checkCache(browser)
  const sizes = {
    phone: {viewport: {width: 390, height: 844}, hasTouch: true},
    desktop: {viewport: {width: 1440, height: 900}},
  }
  for (const [size, options] of Object.entries(sizes))
    for (const colorScheme of ['light', 'dark']) {
      await walk(browser, size, {...options, colorScheme})
    }
} finally {
  await browser.close()
  server.close()
}
