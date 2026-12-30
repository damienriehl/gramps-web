// People UAT against an invented API. Run npm run build, then
// PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node test/browser/own-family.mjs
// Screenshots default to /tmp/own-family-shots. The map needs server support.
import assert from 'node:assert/strict'
import {mkdir, readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve, sep} from 'node:path'

const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const root = resolve(process.env.DIST ?? 'dist')
const folder = process.argv[2] ?? '/tmp/own-family-shots'
await mkdir(folder, {recursive: true})

const person = (n, given, surname) => ({
  handle: `handle-${n}`,
  gramps_id: `I${n}`,
  primary_name: {first_name: given, surname_list: [{surname}]},
  profile: {name_given: given, name_surname: surname},
  change: 1700000000 + n,
  media_list: [],
})
const me = person(1, 'Rowan', 'Finch')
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

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  const {pathname} = url
  const sub = active?.sub
  const account = accounts[sub]
  if (pathname === '/api/metadata/') return json(response, metadata)
  if (pathname === '/api/token/refresh/') {
    return json(response, {access_token: issue(sub)})
  }
  if (pathname === '/api/users/-/') {
    if (active.linkGate) await active.linkGate
    return json(response, {
      name: sub,
      role: account.role,
      person_handle: account.handle,
    })
  }
  const reader = subjects.get(request.headers.authorization)
  if (pathname === '/api/people/') return listPeople(response, url, reader)
  if (/^\/api\/people\/[^/]+\/?$/.test(pathname)) {
    const id = pathname.split('/')[3]
    const data = tree.find(p => id === p.handle || id === p.gramps_id)
    active.calls.push({
      phase: active.phase,
      lookup: true,
      sub: reader,
      ids: data ? [data.gramps_id] : [],
    })
    return json(response, data ?? {}, {status: data ? 200 : 404})
  }
  if (['/me', '/me/identity'].includes(pathname)) {
    return json(response, {required: false, verified_link: !!account.handle})
  }
  if (pathname === '/photos/hidden') return json(response, {}, {status: 404})
  if (pathname.startsWith('/api/') || pathname.startsWith('/me/')) {
    return json(response, [])
  }
  const file = extname(pathname)
    ? resolve(root, `.${pathname}`)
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

async function scenario(browser, origin, width, colorScheme, sub) {
  const context = await browser.newContext({
    baseURL: origin,
    viewport: {width, height: width === 1280 ? 900 : 820},
    hasTouch: true,
    colorScheme,
    serviceWorkers: 'block',
  })
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort()
  )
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
  const state = {sub, calls: [], phase: sub === 'linked' ? 'family' : sub}
  active = state
  let releaseLink
  if (sub === 'linked') {
    state.linkGate = new Promise(resolveGate => {
      releaseLink = resolveGate
    })
  }
  const page = await context.newPage()
  const problems = []
  page.on('pageerror', error => problems.push(error.message))
  const file = name =>
    join(folder, `${width}-${colorScheme}-${sub}-${name}.png`)
  try {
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
          state.calls.some(call => call.own && call.name?.values[0] === 'Wren')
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
  } finally {
    releaseLink?.()
    await context.close()
  }
}

await new Promise(listener => server.listen(0, '127.0.0.1', listener))
const origin = `http://127.0.0.1:${server.address().port}`
let browser
try {
  browser = await chromium.launch()
  for (const width of [360, 390, 1280]) {
    for (const colorScheme of ['light', 'dark']) {
      for (const account of Object.keys(accounts)) {
        await scenario(browser, origin, width, colorScheme, account)
        process.stdout.write(`${width}px ${colorScheme} ${account} passed\n`)
      }
    }
  }
} finally {
  await browser?.close()
  await new Promise(listener => server.close(listener))
}
