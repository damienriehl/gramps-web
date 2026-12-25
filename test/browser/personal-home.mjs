// The personal Home of a signed-in relative, against synthetic API responses.
// Run `npm run build`, then
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
//     node test/browser/personal-home.mjs <screenshot folder>
// Screenshots: personal-home-<scenario>-<phone|wide>.png in that folder.
// It serves dist/ on a local port and contacts nothing else. The people are
// invented and the faces are drawn.
import assert from 'node:assert/strict'
import {mkdir, readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve} from 'node:path'

const [folder] = process.argv.slice(2)
assert(folder, 'Name a folder for the screenshots.')
await mkdir(folder, {recursive: true})
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
// BROWSER=webkit runs the walk in WebKit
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
const root = resolve('dist')
const server = createServer(async (request, response) => {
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
const JOBS = Math.max(1, Number(process.env.JOBS) || 4)

// Playwright's CSS selectors reach into open shadow roots
const inHome = (page, selector) =>
  page.locator(`grampsjs-personal-home ${selector}`)

async function run(browser, scenario, viewport, wanted) {
  const context = await browser.newContext({
    baseURL: origin,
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
  await context.route(
    u => u.pathname.startsWith('/api/') && u.origin === origin,
    async route => {
      const asked = new URL(route.request().url())
      if (scenario.slowLink && asked.pathname === '/api/users/-/') {
        state.linkAsked = Date.now()
        await sleep(scenario.slowLink)
        state.linkAnswered = true
      }
      if (
        scenario.hold &&
        asked.pathname === '/api/people/' &&
        asked.searchParams.get('handles') &&
        asked.searchParams.get('profile') === 'self'
      ) {
        await state.gate
      }
      const {raw, json, status = 200} = answer(asked, scenario, log, state)
      if (raw) {
        await route.fulfill({status, contentType: 'image/svg+xml', body: raw})
      } else {
        await route.fulfill({
          status,
          json,
          headers: {'X-Total-Count': String(json?.length ?? 1)},
        })
      }
    }
  )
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
// lead's frame, and the end of the lead's texts. Nothing here depends on speed.
const TOLERANCE = 4
const measure = page =>
  page.locator('grampsjs-personal-home').evaluate(host => {
    const top = el => el.getBoundingClientRect().top + window.scrollY
    const root = host.shadowRoot
    const box = el => {
      const r = el.getBoundingClientRect()
      return {
        top: r.top + window.scrollY,
        bottom: r.bottom + window.scrollY,
        width: r.width,
        height: r.height,
      }
    }
    const reserve = root.querySelector('.reserve')
    const lead = root.querySelector('.lead')
    // Home sits inside the member's greeting: the next element is the panel
    // after it
    const next =
      host.nextElementSibling ??
      host.closest('grampsjs-member-home')?.nextElementSibling
    const ends = lead
      ? [...lead.querySelectorAll('.relation, .name, .years')].map(
          el => box(el).bottom
        )
      : []
    return {
      heading: top(
        root.querySelector('.reserve .bar') ?? root.querySelector('h2')
      ),
      frame: box(
        root.querySelector('.reserve .frame') ??
          root.querySelector('.lead .frame')
      ),
      end: reserve ? box(reserve).bottom : null,
      textsEnd: ends.length ? Math.max(...ends) : null,
      next: next ? top(next) : null,
      innerHeight: window.innerHeight,
    }
  })

async function keepsPlace(page, state, label, viewport) {
  await inHome(page, '.reserve .frame').waitFor()
  await page.evaluate(() => document.fonts.ready)
  const reserved = await measure(page)
  state.release()
  await inHome(page, '.lead').waitFor()
  await inHome(page, '#pictures-title').waitFor()
  await picturesLoaded(page)
  await page.evaluate(() => document.fonts.ready)
  const shown = await measure(page)
  const near = (a, b, what) =>
    assert(
      Math.abs(a - b) <= TOLERANCE,
      `${label}: ${what} moved from ${a} to ${b}`
    )
  near(reserved.heading, shown.heading, 'the heading')
  near(reserved.frame.top, shown.frame.top, 'the top of the lead picture')
  near(reserved.frame.width, shown.frame.width, 'the width of the lead picture')
  near(
    reserved.frame.height,
    shown.frame.height,
    'the height of the lead picture'
  )
  assert(
    shown.textsEnd <= reserved.end + TOLERANCE,
    `${label}: the lead's texts end at ${shown.textsEnd}, below the reserve's end at ${reserved.end}`
  )
  const share = reserved.next / viewport.height
  if (label === 'phone') {
    assert(
      share >= 0.85,
      `${label}: the next element starts at ${Math.round(
        share * 100
      )}% of the screen while held`
    )
  }
  return `${label}: heading ${reserved.heading}->${shown.heading}, frame top ${
    reserved.frame.top
  }->${shown.frame.top}, ${reserved.frame.width}x${reserved.frame.height}->${
    shown.frame.width
  }x${shown.frame.height}, texts end ${shown.textsEnd} (reserve ends ${
    reserved.end
  }), next element at ${reserved.next} = ${Math.round(share * 100)}% of ${
    viewport.height
  }`
}

const check = async (name, label, viewport) => {
  const scenario = scenarios[name]
  const {page, context, problems, log, state} = await run(
    browser,
    scenario,
    viewport,
    'grampsjs-member-home'
  )
  let moved = ''
  try {
    if (name === 'failure' || name === 'user-fails') {
      // wait for the failing answer itself, then for the page to go quiet
      const failed =
        name === 'failure'
          ? () => log.some(u => u.startsWith('/api/people/'))
          : () => state.userFailed
      for (let i = 0; i < WAIT / 50 && !failed(); i += 1) await sleep(50)
      assert(failed(), `${name}: the failing request was made`)
      await page.waitForLoadState('networkidle', {timeout: WAIT})
      assert.equal(
        await inHome(page, 'section').count(),
        0,
        `${name}: a failed request shows nothing`
      )
    } else if (name === 'linked') {
      moved = await keepsPlace(page, state, label, viewport)
    } else {
      await inHome(page, 'section').first().waitFor()
      await picturesLoaded(page)
    }
    const scroll = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth
    )
    assert(scroll <= 0, `${name} ${label}: horizontal scroll of ${scroll}px`)
    if (name === 'linked') {
      await inHome(page, '.lead').waitFor()
      assert(
        (await inHome(page, '.small').count()) >= 5,
        'at least five small pictures'
      )
      assert((await inHome(page, '.story').count()) >= 3, 'three stories')
    }
    if (name === 'no-lead') {
      assert.equal(await inHome(page, '.lead').count(), 0, 'no lead')
    }
    if (name === 'unlinked') {
      // "Which one is you?" stays first
      const parent = await page
        .locator('grampsjs-personal-home')
        .evaluate(el => el.parentElement?.localName)
      assert.notEqual(parent, 'grampsjs-member-home')
    }
    await page.screenshot({
      path: join(folder, `personal-home-${name}-${label}.png`),
      fullPage: true,
    })
    assert.deepEqual(problems, [], `${name} ${label}: page errors`)
    return moved
  } finally {
    await context.close()
  }
}

// no list request starts before the first paint, and a second load shows
// other stories
const reload = async () => {
  const {page, context} = await run(
    browser,
    {},
    {width: 390, height: 844},
    'grampsjs-member-home'
  )
  try {
    await inHome(page, '.story').first().waitFor()
    const times = await page.evaluate(() => ({
      paint: window.__paint,
      lists: performance
        .getEntriesByType('resource')
        .filter(e => /\/api\/(families\/\?keys|people\/\?keys)/.test(e.name))
        .map(e => e.startTime),
    }))
    assert(times.lists.length > 0, 'the lists were asked for')
    assert(
      times.lists.every(t => t >= times.paint),
      'a list request began before the first paint'
    )
    const links = () =>
      inHome(page, '.story-link').evaluateAll(list =>
        list.map(a => a.getAttribute('href')).sort()
      )
    const firstLoad = await links()
    await page.reload()
    await inHome(page, '.story').first().waitFor()
    const secondLoad = await links()
    assert.notDeepEqual(
      secondLoad,
      firstLoad,
      'a second load shows other stories'
    )
  } finally {
    await context.close()
  }
}

// a real Guest has no personal Home and causes no list request
const guest = async () => {
  const {page, context, log} = await run(
    browser,
    {guest: true},
    {width: 390, height: 844},
    'grampsjs-guest-home'
  )
  try {
    await page.waitForLoadState('networkidle', {timeout: WAIT})
    assert.equal(await page.locator('grampsjs-personal-home').count(), 0)
    assert.deepEqual(
      log.filter(u =>
        /\/api\/(families\/\?keys|people\/\?keys|events\/\?rules|media\/\?rules)/.test(
          u
        )
      ),
      [],
      'a Guest asks for no list'
    )
  } finally {
    await context.close()
  }
}

const phone = {width: 390, height: 844}
const topOfLast = page =>
  page
    .locator('grampsjs-view-dashboard .dashboard > :last-child')
    .evaluate(el => el.getBoundingClientRect().top)

// The link answers after 9 s: nothing appears and nothing moves
const slowLink = async () => {
  const {page, context, problems, state} = await run(
    browser,
    {slowLink: 9000},
    phone,
    'grampsjs-view-dashboard'
  )
  try {
    // what Home itself takes of the page, before and after the link comes
    const taken = () =>
      page
        .locator('grampsjs-personal-home')
        .evaluateAll(list => list.map(el => el.getBoundingClientRect().height))
    // measured 8 s after the link was asked, 1 s before it answers
    while (!state.linkAsked) await sleep(20)
    await sleep(Math.max(0, state.linkAsked + 8000 - Date.now()))
    assert(!state.linkAnswered, 'slow link: the link answered too early')
    const settled = await taken()
    while (!state.linkAnswered) await sleep(50)
    await page.waitForLoadState('networkidle', {timeout: WAIT})
    await sleep(1500)
    const end = await taken()
    assert.equal(await inHome(page, 'section, .reserve').count(), 0)
    assert.deepEqual(end, settled, 'slow link: Home changed its height')
    assert(
      end.every(h => h === 0),
      `slow link: Home takes ${end} px, not 0`
    )
    assert.deepEqual(problems, [], 'slow link: page errors')
    return `slow link: Home takes ${end.length ? end : 'no'} px, moved 0px`
  } finally {
    await context.close()
  }
}

// The page rests when its scroll position and the last panel stay put for
// 300 ms, counted on the page's own clock
const restsStill = page =>
  page.waitForFunction(() => {
    const find = (root, selector) =>
      root.querySelector(selector) ??
      [...root.querySelectorAll('*')]
        .map(el => el.shadowRoot && find(el.shadowRoot, selector))
        .find(Boolean) ??
      null
    const last = find(document, '.dashboard > :last-child')
    const now = [window.scrollY, last?.getBoundingClientRect().top].join()
    const state = (window.__still ??= {at: performance.now(), now})
    if (state.now !== now) {
      state.now = now
      state.at = performance.now()
    }
    return performance.now() - state.at >= 300
  })

// A reader who scrolls 300 px while the details are held back
const busyReader = async () => {
  const {page, context, state, problems} = await run(
    browser,
    {hold: true},
    phone,
    'grampsjs-member-home'
  )
  try {
    await inHome(page, '.reserve').waitFor()
    await page.mouse.move(200, 400)
    await page.mouse.wheel(0, 300)
    await page.waitForFunction(() => window.scrollY >= 250)
    await restsStill(page)
    const before = await topOfLast(page)
    state.release()
    await inHome(page, '.held .lead').waitFor()
    await picturesLoaded(page)
    await restsStill(page)
    const after = await topOfLast(page)
    assert(
      Math.abs(after - before) <= 2,
      `busy reader: a tile moved ${after - before}px`
    )
    assert.equal(await inHome(page, '.mosaic').count(), 0, 'only the lead')
    await page.screenshot({path: join(folder, 'personal-home-busy-phone.png')})
    await inHome(page, 'button.more').click()
    await inHome(page, '.rest .story').first().waitFor()
    const focused = await page
      .locator('grampsjs-personal-home')
      .evaluate(host => !!host.shadowRoot.activeElement?.closest('.rest'))
    assert(focused, 'focus goes to a new link')
    assert.deepEqual(problems, [], 'busy reader: page errors')
    return `busy reader: a tile moved ${after - before}px`
  } finally {
    await context.close()
  }
}

// A lead whose thumbnail answers 404: the next lead shows
const brokenLead = async () => {
  const {page, context, state, problems} = await run(
    browser,
    {badLead: true},
    phone,
    'grampsjs-member-home'
  )
  try {
    await inHome(page, '.lead').waitFor()
    // the lead whose picture failed gives way to the next one
    await page.waitForFunction(
      () => {
        const find = (root, selector) =>
          root.querySelector(selector) ??
          [...root.querySelectorAll('*')]
            .map(el => el.shadowRoot && find(el.shadowRoot, selector))
            .find(Boolean) ??
          null
        const img = find(document, 'grampsjs-personal-home')
          ?.shadowRoot?.querySelector('.lead grampsjs-img')
          ?.shadowRoot?.querySelector('img')
        return img?.complete && img.naturalWidth > 0
      },
      null,
      {timeout: WAIT}
    )
    await picturesLoaded(page)
    assert(state.bad, 'the first lead answered 404')
    const shown = await inHome(page, '.lead grampsjs-img').getAttribute(
      'handle'
    )
    assert.notEqual(shown, state.bad, 'the next lead shows')
    const loaded = await inHome(page, '.lead grampsjs-img').evaluate(
      el => el.shadowRoot.querySelector('img')?.naturalWidth > 0
    )
    assert(loaded, 'the next lead has loaded, no broken symbol')
    assert.deepEqual(problems, [], 'broken lead: page errors')
    return `lead ${state.bad} 404, ${shown} shown`
  } finally {
    await context.close()
  }
}

const browser = await engine.launch()
try {
  const jobs = []
  for (const [label, viewport] of [
    ['phone', {width: 390, height: 844}],
    ['wide', {width: 1280, height: 900}],
  ]) {
    for (const name of Object.keys(scenarios)) {
      jobs.push(() => check(name, label, viewport))
    }
  }
  const all = [...jobs, reload, guest, slowLink, busyReader, brokenLead]
  // at most JOBS scenarios at once, so that a loaded box stays fair to all
  const results = new Array(all.length)
  let next = 0
  const worker = async () => {
    while (next < all.length) {
      const i = next
      next += 1
      results[i] = await all[i]().then(
        value => ({status: 'fulfilled', value}),
        reason => ({status: 'rejected', reason})
      )
    }
  }
  await Promise.all(Array.from({length: JOBS}, worker))
  results
    .filter(r => r.status === 'fulfilled' && r.value)
    .forEach(r => console.log(r.value))
  const failed = results.filter(r => r.status === 'rejected')
  failed.forEach(r => console.error(r.reason?.stack ?? r.reason))
  assert.equal(failed.length, 0, `${failed.length} checks failed`)
} finally {
  await browser.close()
  server.close()
}
console.log('personal-home: all checks passed')
