// The Record button on the personal Home, and a reader who scrolls while Home
// loads, against synthetic API responses. Run `npm run build`, then
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs BROWSER=chromium|firefox|webkit \
//     node test/browser/home-button.mjs <screenshot folder>
// TIMES says how often each scroll is tried, and ONLY picks tests by name.
// It serves dist/ (or DIST) on a local port, with all its data: WebKit does not
// show a lazy picture that a test answers itself. The people are invented.
/* eslint-disable no-await-in-loop, no-console, no-nested-ternary */
import assert from 'node:assert/strict'
import {mkdir, readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve} from 'node:path'

const [folder] = process.argv.slice(2)
assert(folder, 'Name a folder for the screenshots.')
await mkdir(folder, {recursive: true})
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const engine = playwright[process.env.BROWSER ?? 'chromium']
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const person = (handle, given, born, died, extra = {}) => ({
  handle,
  gramps_id: `I-${handle}`,
  gender: 1,
  primary_name: {first_name: given, surname_list: [{surname: 'Finch'}]},
  birth_ref_index: 0,
  ...(died ? {death_ref_index: 1} : {}),
  family_list: [],
  parent_family_list: [],
  media_list: [],
  event_ref_list: [
    {ref: `b-${handle}`},
    ...(died ? [{ref: `d-${handle}`}] : []),
  ],
  profile: {
    name_given: given,
    name_surname: 'Finch',
    birth: {date: String(born)},
    ...(died ? {death: {date: String(died)}} : {}),
  },
  extended: {
    events: [
      {
        handle: `b-${handle}`,
        type: 'Birth',
        date: {year: born, dateval: [0, 0, born, false]},
      },
      ...(died
        ? [
            {
              handle: `d-${handle}`,
              type: 'Death',
              date: {year: died, dateval: [0, 0, died, false]},
            },
          ]
        : []),
    ],
  },
  ...extra,
})
const media = handles => handles.map(ref => ({ref, rect: []}))
const tree = () => {
  const me = person('me', 'Rowan', 1990, null, {
    parent_family_list: ['f1'],
    media_list: media(['rowan']),
  })
  const hale = person('hale', 'Hale', 1930, 2010, {
    family_list: ['f1'],
    parent_family_list: ['f2'],
    media_list: media(['hale']),
  })
  const ida = person('ida', 'Ida', 1932, 2015, {
    family_list: ['f1'],
    media_list: media(['group']),
  })
  const orrin = person('orrin', 'Orrin', 1900, 1975, {
    family_list: ['f2'],
    media_list: [{ref: 'wide', rect: [10, 10, 60, 90]}],
  })
  const edda = person('edda', 'Edda', 1903, 1988, {
    family_list: ['f2'],
    media_list: media(['edda']),
  })
  const vera = person('vera', 'Vera', 1935, 2019, {
    family_list: ['f3'],
    parent_family_list: ['f2'],
    media_list: media(['vera']),
  })
  const tobin = person('tobin', 'Tobin', 1962, 2021, {
    parent_family_list: ['f3'],
    media_list: media(['tobin']),
  })
  const wren = person('wren', 'Wren', 1993, 2019, {
    parent_family_list: ['f1'],
    media_list: media(['wren']),
  })
  const lone = person('lone', 'Wynn', 1985, null)
  return {
    people: [me, hale, ida, orrin, edda, vera, tobin, wren, lone],
    families: [
      {
        handle: 'f1',
        father_handle: 'hale',
        mother_handle: 'ida',
        child_ref_list: [{ref: 'me'}, {ref: 'wren'}],
      },
      {
        handle: 'f2',
        father_handle: 'orrin',
        mother_handle: 'edda',
        child_ref_list: [{ref: 'hale'}, {ref: 'vera'}],
      },
      {
        handle: 'f3',
        father_handle: null,
        mother_handle: 'vera',
        child_ref_list: [{ref: 'tobin'}],
      },
    ],
  }
}
const homeTag = {name: 'Home page', handle: 'tag-home'}
const leadTag = {name: 'Home page lead', handle: 'tag-lead'}
const tags = lead => [homeTag, ...(lead ? [leadTag] : [])]
const medium = (handle, lead) => ({
  handle,
  gramps_id: `M-${handle}`,
  mime: 'image/svg+xml',
  checksum: handle,
  extended: {tags: tags(lead)},
})

// Drawn portraits: head and shoulders on a gray ground. Upright 450x600,
// wide 800x500, and one group of three.
const shapes = {wide: [800, 500], group: [800, 500]}
const grounds = ['#7d8794', '#a3abb5', '#5f6873', '#b9bec6', '#8f969f']
const figure = (x, base, size, shade) =>
  `<path d="M${x - size * 1.5} ${base} C${x - size * 1.5} ${
    base - size * 1.3
  } ${x - size * 0.7} ${base - size * 1.5} ${x} ${base - size * 1.5} S${
    x + size * 1.5
  } ${base - size * 1.3} ${x + size * 1.5} ${base}Z" fill="${shade}"/>` +
  `<circle cx="${x}" cy="${base - size * 2.2}" r="${
    size * 0.8
  }" fill="#ece7df"/>`
const face = handle => {
  const [w, h] = shapes[handle] ?? [450, 600]
  const seed = [...handle].reduce((n, c) => n + c.charCodeAt(0), 0)
  const ground = grounds[seed % grounds.length]
  const shade = ['#3f4650', '#59616c', '#2c323a'][seed % 3]
  const xs = handle === 'group' ? [w * 0.25, w * 0.5, w * 0.75] : [w / 2]
  const size = handle === 'group' ? h / 6 : handle === 'wide' ? h / 5 : w / 4.5
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${ground}"/>${xs
    .map((x, i) => figure(x, h, size * (i === 1 ? 1.1 : 1), shade))
    .join('')}</svg>`
}
const note = text => ({text: {string: text}})
const tale = (handle, description, text, people) => ({
  handle,
  gramps_id: handle.toUpperCase(),
  type: 'Story',
  date: {year: 1950, dateval: [0, 0, 1950, false], text: '1950'},
  description,
  extended: {tags: tags(false), notes: [note(text)]},
  profile: {participants: {people: people.map(h => ({handle: h}))}},
})
const stories = [
  tale(
    'e1',
    'The kite field at Larkmoor',
    'Every spring Orrin and Hale flew kites there. The wind never failed.',
    ['orrin', 'hale']
  ),
  tale(
    'e2',
    'Edda and the bread oven',
    'Edda baked on Saturdays. The whole street knew by the smell.',
    ['edda', 'vera', 'ida']
  ),
  tale(
    'e3',
    'The long ferry home',
    'Vera crossed the strait in a storm and arrived with the mail dry.',
    ['vera']
  ),
  tale(
    'e4',
    'Tobin learns to swim',
    'It took one summer, a patient aunt, and a very cold lake.',
    ['tobin', 'vera', 'wren']
  ),
]

const member = (permissions, sub = 'rowan') =>
  `fixture.${Buffer.from(
    JSON.stringify({
      sub,
      tree: 'synthetic-tree',
      exp: 9999999999,
      permissions,
    })
  ).toString('base64url')}.fixture`
const token = member(['ViewPrivate'])
const guestToken = member([], 'guest')
const scenarios = {
  // the details are held back until the reserved space has been measured
  linked: {hold: true},
  'no-lead': {leadTag: false},
  unlinked: {linked: null},
  wider: {linked: 'lone'},
  failure: {fail: true},
  'user-fails': {linked: null, userFails: true},
}

const types = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
}
const root = resolve(process.env.DIST ?? 'dist')
let current = null
async function serveData(request, response) {
  const asked = new URL(request.url, 'http://localhost')
  const {scenario, log, state} = current ?? {}
  const send = (status, type, body, extra = {}) => {
    response.writeHead(status, {'Content-Type': type, ...extra})
    response.end(body)
    return true
  }
  if (asked.pathname.startsWith('/recordings/')) {
    await sleep(scenario.late ?? 0)
    return scenario.on
      ? send(
          200,
          'application/json',
          JSON.stringify({
            enabled: true,
            can_record: true,
            features: {},
            max_ms: 7200000,
          })
        )
      : send(502, 'application/json', '{}')
  }
  if (!asked.pathname.startsWith('/api/')) return false
  if (
    scenario.hold &&
    asked.pathname === '/api/people/' &&
    asked.searchParams.get('handles') &&
    asked.searchParams.get('profile') === 'self'
  )
    await state.gate
  const {raw, json, status = 200} = answer(asked, scenario, log, state)
  return raw
    ? send(status, 'image/svg+xml', raw)
    : send(status, 'application/json', JSON.stringify(json), {
        'X-Total-Count': String(json?.length ?? 1),
      })
}
const server = createServer(async (request, response) => {
  if (await serveData(request, response)) return
  const {pathname} = new URL(request.url, 'http://localhost')
  const file = extname(pathname) ? resolve(join(root, pathname)) : ''
  const content =
    file.startsWith(root) && (await readFile(file).catch(() => null))
  response.setHeader(
    'Content-Type',
    content ? types[extname(file)] ?? 'application/octet-stream' : 'text/html'
  )
  response.end(content || (await readFile(join(root, 'index.html'))))
})
await new Promise(_resolve => server.listen(0, '127.0.0.1', _resolve))
const origin = `http://127.0.0.1:${server.address().port}`

function answer(url, scenario, log, state) {
  const {pathname, searchParams} = url
  const {people, families} = tree()
  const linked = 'linked' in scenario ? scenario.linked : 'me'
  if (
    pathname.startsWith('/api/media/') &&
    /thumbnail|cropped|file/.test(pathname)
  ) {
    const handle = pathname.split('/')[3]
    if (
      scenario.badLead &&
      !state.bad &&
      ['hale', 'edda'].includes(handle) &&
      /thumbnail\/600/.test(pathname)
    ) {
      // the first large picture answers 404, once
      state.bad = handle
      return {status: 404, json: {}}
    }
    return {raw: face(handle)}
  }
  if (pathname === '/api/token/refresh/') {
    return {json: {access_token: scenario.guest ? guestToken : token}}
  }
  if (pathname === '/api/metadata/') {
    return {
      json: {
        gramps_webapi: {version: '3.27.0'},
        database: {schema: '21.0.0', actual_schema: '21', name: 'Finches'},
        locale: {language: 'en'},
        search: {},
        object_counts: {people: 5, families: 2, events: 9, media: 3},
        default_person: null,
      },
    }
  }
  if (pathname === '/api/users/-/') {
    if (scenario.userFails) {
      state.userFailed = true
      return {status: 500, json: {}}
    }
    return {
      json: {
        name: 'rowan',
        full_name: 'Rowan',
        role: scenario.guest ? 0 : 3,
        person_handle: linked,
      },
    }
  }
  if (pathname.startsWith('/api/people/') && pathname !== '/api/people/') {
    const found = people.find(p => p.handle === pathname.split('/')[3])
    return found ? {json: found} : {status: 404, json: {}}
  }
  log.push(url.pathname + url.search)
  if (pathname === '/api/people/') {
    if (scenario.fail) return {status: 500, json: {}}
    const handles = searchParams.get('handles')?.split(',')
    return {
      json: handles ? people.filter(p => handles.includes(p.handle)) : people,
    }
  }
  if (pathname === '/api/tags/') return {json: [homeTag, leadTag]}
  if (pathname === '/api/families/') return {json: families}
  if (pathname === '/api/events/') return {json: stories}
  if (pathname === '/api/media/') {
    const lead = scenario.leadTag !== false
    return {
      json: [
        medium('hale', lead),
        medium('edda', lead),
        ...['rowan', 'vera', 'tobin', 'wren', 'wide', 'group'].map(h =>
          medium(h, false)
        ),
      ],
    }
  }
  return {json: []}
}

const WAIT = 20000

// Playwright's CSS selectors reach into open shadow roots
const inHome = (page, selector) =>
  page.locator(`grampsjs-personal-home ${selector}`)

async function run(browser, scenario, viewport, wanted) {
  const context = await browser.newContext({
    baseURL: origin,
    serviceWorkers: 'block',
    viewport,
    deviceScaleFactor: 2,
  })
  context.setDefaultTimeout(WAIT)
  const log = []
  const state = {}
  state.gate = new Promise(resolve => {
    state.release = resolve
  })
  const bearer = scenario.guest ? guestToken : token
  await context.addInitScript(value => {
    localStorage.setItem(
      'grampsjs_auth_session',
      JSON.stringify({id: 'one', accessToken: value, refreshToken: value})
    )
    window.__paint = performance.now()
    requestAnimationFrame(() =>
      requestAnimationFrame(() => (window.__paint = performance.now()))
    )
  }, bearer)
  current = {scenario, log, state}
  const page = await context.newPage()
  const problems = []
  page.on('pageerror', error => problems.push(error.message))
  await page.goto('/')
  await page.locator(wanted).waitFor()
  return {page, context, log, problems, state}
}

// Every picture of Home has loaded and its frame has followed it
const picturesLoaded = page =>
  page.waitForFunction(
    () => {
      const find = (root, selector) => [
        ...root.querySelectorAll(selector),
        ...[...root.querySelectorAll('*')].flatMap(el =>
          el.shadowRoot ? find(el.shadowRoot, selector) : []
        ),
      ]
      const home = find(document, 'grampsjs-personal-home')[0]
      const frames = home ? find(home.shadowRoot, '.frame[data-kind]') : []
      const faces = home ? find(home.shadowRoot, '.faces grampsjs-img') : []
      return (
        frames.length > 0 &&
        frames.every(f => f.hasAttribute('data-fit')) &&
        faces.every(el => {
          const img = el.shadowRoot?.querySelector('img')
          return img?.complete && img.naturalWidth > 0
        })
      )
    },
    null,
    {timeout: WAIT}
  )

// While the details are held back, Home shows its reserved space. When the
// details arrive, what is on the screen stays where it is: the heading, the
const browser = await engine.launch()
const name = process.env.BROWSER ?? 'chromium'
const sizes = {
  phone: {width: 390, height: 844},
  wide: {width: 1440, height: 900},
}
const seeAll = async page => {
  const height = await page.evaluate(
    () => document.documentElement.scrollHeight
  )
  for (let y = 0; y < height; y += 300) {
    await page.evaluate(to => scrollTo(0, to), y)
    await sleep(60)
  }
  await page.evaluate(() => scrollTo(0, 0))
}
// Where the button, the lead and all that follows Home stand on the page
const look = page =>
  page.evaluate(() => {
    const deep = (root, sel) =>
      root.querySelector(sel) ??
      [...root.querySelectorAll('*')]
        .map(e => e.shadowRoot && deep(e.shadowRoot, sel))
        .find(Boolean) ??
      null
    const all = (root, sel) => [
      ...root.querySelectorAll(sel),
      ...[...root.querySelectorAll('*')].flatMap(e =>
        e.shadowRoot ? all(e.shadowRoot, sel) : []
      ),
    ]
    const box = e => {
      if (!e) return null
      const r = e.getBoundingClientRect()
      return {
        top: Math.round(r.top + scrollY),
        bottom: Math.round(r.bottom + scrollY),
        left: Math.round(r.left),
        height: Math.round(r.height),
      }
    }
    const home = deep(document, 'grampsjs-personal-home')
    const button = home.querySelector('grampsjs-record-button')
    const a = button?.shadowRoot.querySelector('a')
    const outer = home.closest('grampsjs-member-home') ?? home
    return {
      home: box(home),
      lead: box(home.shadowRoot.querySelector('.lead > a')),
      small: box(home.shadowRoot.querySelector('.mosaic')),
      more: box(home.shadowRoot.querySelector('button.more')),
      button:
        a?.isConnected && getComputedStyle(a).visibility === 'visible' && a.href
          ? box(a)
          : null,
      place: box(a),
      stories: box(home.querySelector('a[href="/stories"]')),
      next: box(outer.nextElementSibling),
      scroll: scrollY,
      count: all(document, 'grampsjs-record-button').length,
      wide: document.documentElement.scrollWidth - innerWidth,
    }
  })
let bad = 0
const test = async (label, viewport, scenario, act) => {
  if (process.env.ONLY && !label.includes(process.env.ONLY)) return
  const got = await run(browser, scenario, viewport, 'grampsjs-member-home')
  try {
    const said = await act(got)
    assert.deepEqual(got.problems, [])
    console.log('ok  ', label, said ?? '')
  } catch (e) {
    bad += 1
    console.log('FAIL', label, e.message.split('\n').slice(0, 6).join(' '))
    await got.page.screenshot({path: join(folder, `${name}-FAIL.png`)})
  }
  await got.context.close()
}
const ready = async page => {
  await inHome(page, '.lead').waitFor()
  // WebKit starts a lazy picture only near the screen, and may pass one over.
  await seeAll(page)
  await picturesLoaded(page).catch(async () => {
    await seeAll(page)
    await picturesLoaded(page)
  })
  await sleep(500)
}
const shoot = (page, what, size, full = true) =>
  page.screenshot({
    path: join(folder, `${name}-home-${what}-${size}.png`),
    fullPage: full,
  })
const under = (at, size) => {
  assert.equal(at.count, 1)
  assert(at.wide <= 0)
  assert(at.button, 'no button')
  assert(at.button.height >= 44)
  assert.equal(at.stories.top, at.button.top, 'not beside each other')
  const gap = at.button.top - at.lead.bottom
  assert(gap >= 12 && gap <= (size === 'held' ? 50 : 28), `gap ${gap}`)
  if (at.small && size === 'phone')
    assert(
      at.small.top - at.button.bottom >= 12,
      'too close to the next pictures'
    )
  return `lead ends ${at.lead.bottom}, button ${at.button.top}-${at.button.bottom}`
}
for (const [size, viewport] of Object.entries(sizes))
  for (const who of ['linked', 'unlinked']) {
    const base = {...scenarios[who], hold: false, on: true}
    const again = async (page, change) => {
      Object.assign(current.scenario, change)
      await page.reload()
      await page.locator('grampsjs-member-home').waitFor()
    }
    await test(
      `${size} ${who} on, then remembered with a late answer, then off`,
      viewport,
      {...base},
      async ({page}) => {
        await ready(page)
        const first = await look(page)
        const said = under(first, size)
        await shoot(page, `${who}-on`, size)
        await shoot(page, `${who}-on-screen`, size, false)
        // Same tab, a new load: the place is held although the service is slow.
        await again(page, {late: 1500})
        await inHome(page, '.lead').waitFor()
        await sleep(100)
        const waiting = await look(page)
        assert.equal(waiting.button, null, 'answered already')
        assert(waiting.stories, 'no way to the stories')
        assert(waiting.place, 'no place held')
        await shoot(page, `${who}-late-remembered-waiting`, size, false)
        await page.locator('grampsjs-record-button a[href]').waitFor()
        const after = await look(page)
        assert.equal(after.button.top, waiting.place.top)
        assert.equal(after.next.top, waiting.next.top)
        assert.equal(after.home.height, waiting.home.height)
        under(after, size)
        // The service goes off: nothing moves now, and no gap next time.
        await again(page, {late: 0, on: false})
        await ready(page)
        await sleep(300)
        await again(page, {})
        await ready(page)
        const off = await look(page)
        assert.equal(off.place, null)
        await page.locator('grampsjs-record-button').evaluate(e => e.remove())
        assert.equal(
          (await look(page)).next.top,
          off.next.top,
          'off leaves a gap'
        )
        return said
      }
    )
    await test(
      `${size} ${who} first visit, answer after the pictures`,
      viewport,
      {...base, late: 1700},
      async ({page}) => {
        await inHome(page, '.lead').waitFor()
        await sleep(100)
        const before = await look(page)
        assert.equal(before.place, null)
        assert(before.stories.height >= 44)
        await sleep(2200)
        const after = await look(page)
        assert.equal(after.next.top, before.next.top, 'moved')
        assert.deepEqual(after.stories, before.stories)
        assert.equal(after.place, null)
        await ready(page)
        await shoot(page, `${who}-late-first`, size)
        // Another page and back
        await page.evaluate(() => {
          history.pushState({}, '', '/people')
          dispatchEvent(new PopStateEvent('popstate'))
        })
        await sleep(800)
        await page.evaluate(() => {
          history.pushState({}, '', '/')
          dispatchEvent(new PopStateEvent('popstate'))
        })
        await page.locator('grampsjs-record-button a[href]').waitFor()
        return `nothing moved; next visit: ${under(await look(page), size)}`
      }
    )
    await test(
      `${size} ${who} off`,
      viewport,
      {...base, on: false},
      async ({page}) => {
        await ready(page)
        const at = await look(page)
        assert.equal(at.place, null)
        assert(at.stories.top - at.lead.bottom <= 28, 'not below the lead')
        await shoot(page, `${who}-off`, size)
        await page.locator('grampsjs-record-button').evaluate(e => e.remove())
        assert.equal((await look(page)).next.top, at.next.top)
        return 'only Stories, no gap'
      }
    )
    await test(
      `${size} ${who} nothing comes`,
      viewport,
      {...base, fail: true},
      async ({page}) => {
        await page.locator('grampsjs-record-button a[href]').waitFor()
        await sleep(800)
        await shoot(page, `${who}-no-pictures`, size)
        const at = await look(page)
        assert(at.button.height >= 44)
        return `button ${at.button.top}-${at.button.bottom}, next ${at.next.top}`
      }
    )
    await test(
      `${size} ${who} somebody has scrolled already`,
      viewport,
      {...base, hold: true},
      async ({page, state}) => {
        await page.locator('grampsjs-record-button a[href]').waitFor()
        await inHome(page, '.reserve').waitFor()
        await page.mouse.move(200, 400)
        await page.mouse.wheel(0, 120)
        await sleep(800)
        const before = await look(page)
        state.release()
        await inHome(page, '.held .lead').waitFor()
        await sleep(1200)
        const after = await look(page)
        assert(
          Math.abs(after.next.top - before.next.top) <= 2,
          `next moved ${after.next.top - before.next.top}`
        )
        assert(
          Math.abs(after.button.top - before.button.top) <= 4,
          `button moved ${after.button.top - before.button.top}`
        )
        under(after, 'held')
        assert(after.more.top >= after.button.bottom)
        await ready(page)
        await shoot(page, `${who}-scrolled`, size)
        return `button moved ${after.button.top - before.button.top}px`
      }
    )
  }

// The page must not throw anybody back up when the pictures arrive.
const times = Number(process.env.TIMES) || 2
const answers = {on: {on: true}, off: {on: false}, late: {on: true, late: 1500}}
for (const viewport of [
  {width: 390, height: 664},
  {width: 1440, height: 900},
])
  for (const who of ['linked', 'unlinked'])
    for (const [mode, change] of Object.entries(answers))
      for (let n = 1; n <= times; n += 1)
        await test(
          `${viewport.width} ${who} ${mode}: a scrolled page stays, try ${n}`,
          viewport,
          {...scenarios[who], hold: true, ...change},
          async ({page, state}) => {
            await inHome(page, '.reserve').waitFor()
            if (mode === 'on')
              await page.locator('grampsjs-record-button a[href]').waitFor()
            await page.waitForFunction(
              () => document.documentElement.scrollHeight > innerHeight + 700
            )
            await page.evaluate(() => scrollTo(0, 700))
            await sleep(300)
            const before = await page.evaluate(() => scrollY)
            assert(before > 400, `only ${before} px down`)
            state.release()
            await inHome(page, '.held .lead').waitFor()
            await sleep(mode === 'late' ? 1700 : 600)
            const after = await page.evaluate(() => scrollY)
            assert(Math.abs(after - before) <= 2, `from ${before} to ${after}`)
            return `${before} px`
          }
        )
console.log('home button:', bad, 'failed')
await browser.close()
server.close()
process.exitCode = bad ? 1 : 0
