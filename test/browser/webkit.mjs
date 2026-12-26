// Walks the family site in WebKit, the engine of Safari, and in Chromium for
// comparison. See webkit.md. Runs inside the Playwright Docker image, on the
// network of webkit-stack.mjs, with invented people only.
//   node webkit.mjs STATE_FOLDER OUTPUT_FOLDER [webkit|chromium] [part,part]
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import {request as httpRequest} from 'node:http'
import {createServer} from 'node:https'
import {extname, join, resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'

const [stateFolder, output, engine = 'webkit', only = ''] =
  process.argv.slice(2)
assert(stateFolder && output, 'Usage: STATE_FOLDER OUTPUT_FOLDER [engine]')
const state = JSON.parse(readFileSync(join(stateFolder, 'state.json'), 'utf8'))
const {host, origin} = state
const shots = resolve(output, engine)
mkdirSync(shots, {recursive: true})
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const {devices} = playwright
const password = 'Synthetic-only-password-7'

// ---- HTTPS in front of the stack ----
// The proxy can also serve another build of the app, and can go offline.
const site = {
  offline: false,
  build: process.env.SITE_BUILD || null,
  blocked: [],
}
execFileSync('openssl', [
  ...'req -x509 -newkey rsa:2048 -nodes -days 5 -keyout /tmp/site.key -out /tmp/site.crt'.split(
    ' '
  ),
  ...['-subj', `/CN=${host}`, '-addext', `subjectAltName=DNS:${host}`],
])
copyFileSync('/tmp/site.crt', '/usr/local/share/ca-certificates/site.crt')
execFileSync('update-ca-certificates', {stdio: 'ignore'})
const types = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}
const server = createServer(
  {key: readFileSync('/tmp/site.key'), cert: readFileSync('/tmp/site.crt')},
  (request, response) => {
    if (site.offline) {
      request.socket.destroy()
      return
    }
    const {pathname} = new URL(request.url, origin)
    if (site.build && !/^\/(companion\/)?api\//.test(pathname)) {
      let file = join(site.build, pathname)
      if (!extname(pathname) || !statSync(file, {throwIfNoEntry: false}))
        file = join(site.build, 'index.html')
      response.setHeader('Content-Type', types[extname(file)] ?? 'text/plain')
      response.setHeader('Cache-Control', 'no-cache')
      response.end(readFileSync(file))
      return
    }
    const upstream = httpRequest(
      {
        host: pathname.startsWith('/companion/') ? state.companion : state.web,
        port: pathname.startsWith('/companion/') ? 8000 : 5000,
        path: request.url,
        method: request.method,
        headers: {
          ...request.headers,
          'x-forwarded-for': '203.0.113.9',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': host,
        },
      },
      reply => {
        response.writeHead(reply.statusCode, reply.headers)
        reply.pipe(response)
      }
    )
    upstream.on('error', () => response.destroy())
    request.pipe(upstream)
  }
)
await new Promise(_resolve => {
  server.listen(443, '127.0.0.1', _resolve)
})

// ---- Helpers ----
const results = []
const record = (level, name, detail = '') => {
  results.push({level, name, detail})
  console.log(
    `${level.padEnd(4)} ${name}${
      detail
        ? ` :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`
        : ''
    }`
  )
}
const wanted = only.split(',').filter(Boolean)
async function part(name, run) {
  if (wanted.length && !wanted.includes(name)) return
  console.log(`-- ${name}`)
  try {
    await run()
  } catch (error) {
    record('FAIL', name, error.message.split('\n').slice(0, 6).join(' | '))
    for (const context of browser.contexts())
      for (const page of context.pages())
        await page
          .screenshot({path: join(shots, `failed-${name}.png`)})
          .catch(() => {})
  }
  for (const context of browser.contexts()) await context.close()
}
const check = (condition, name, detail) =>
  record(condition ? 'ok' : 'FAIL', name, detail)

const args =
  engine === 'chromium'
    ? ['--ignore-certificate-errors', '--enable-unsafe-swiftshader']
    : []
const browser = await playwright[engine].launch({args})
record('info', 'engine', `${engine} ${browser.version()}`)

const mapStyle = {
  version: 8,
  sources: {},
  layers: [
    {id: 'bg', type: 'background', paint: {'background-color': '#cfe3ee'}},
  ],
}
async function visitor(device = 'iPhone 15', options = {}) {
  const {defaultBrowserType, ...descriptor} = devices[device]
  const context = await browser.newContext({
    baseURL: origin,
    serviceWorkers: 'block',
    ignoreHTTPSErrors: true,
    ...descriptor,
    ...options,
  })
  await context.route(
    url => url.hostname !== host,
    route =>
      /styles?\//.test(route.request().url())
        ? route.fulfill({json: mapStyle})
        : route.abort()
  )
  context.setDefaultTimeout(15000)
  const page = await context.newPage()
  page.problems = []
  page.on('pageerror', error => page.problems.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') page.problems.push(message.text())
  })
  return page
}
const shoot = (page, name) =>
  page.screenshot({path: join(shots, `${name}.png`), animations: 'disabled'})
const mailApi = `http://${state.mail}:8025/api/v1`
async function mailTo(address, count = 1) {
  for (let n = 0; n < 60; n += 1) {
    const {messages} = await (
      await fetch(
        `${mailApi}/search?query=${encodeURIComponent(`to:"${address}"`)}`
      )
    ).json()
    if (messages.length >= count)
      return (await fetch(`${mailApi}/message/${messages[0].ID}`)).json()
    await sleep(1000)
  }
  throw new Error(`No mail to ${address}`)
}
const linkIn = message => message.Text.match(/https:\/\/\S+/)[0]

// Faults that a layout can have on any page: sideways scrolling, inputs that
// make iOS zoom, small tap targets and text under a fixed bar.
const layout = page =>
  page.evaluate(() => {
    const found = {wide: [], zoomingInputs: [], smallTargets: []}
    const width = document.documentElement.clientWidth
    found.overflow = document.documentElement.scrollWidth - width
    const describe = node =>
      `${node.getRootNode().host?.localName ?? 'page'} ${node.localName}${
        node.id ? `#${node.id}` : ''
      } "${(node.ariaLabel || node.label || node.textContent || '')
        .trim()
        .slice(0, 24)}"`
    const visit = root => {
      for (const node of root.querySelectorAll('*')) {
        if (node.shadowRoot) visit(node.shadowRoot)
        // A Material control takes taps on the whole element around its button.
        const shell = node.getRootNode().host
        const box = (
          shell?.localName.startsWith('md-') ? shell : node
        ).getBoundingClientRect()
        if (!box.width || !box.height || !node.checkVisibility?.()) continue
        if (box.right > width + 1 && found.overflow > 0)
          found.wide.push(describe(node))
        if (
          /^(input|textarea|select)$/.test(node.localName) &&
          !/checkbox|radio|range|button|submit|file/.test(node.type)
        ) {
          const size = parseFloat(getComputedStyle(node).fontSize)
          if (size < 16) found.zoomingInputs.push(`${describe(node)} ${size}px`)
        }
        if (
          Element.prototype.matches.call(
            node,
            'button, a[href], [role=button], summary, input'
          ) &&
          (box.width < 24 || box.height < 24)
        )
          found.smallTargets.push(
            `${describe(node)} ${Math.round(box.width)}x${Math.round(
              box.height
            )}`
          )
      }
    }
    visit(document)
    for (const key of ['wide', 'smallTargets'])
      found[key] = [...new Set(found[key])].slice(0, 12)
    return found
  })
async function inspect(page, name) {
  const found = await layout(page)
  check(found.overflow <= 0, `${name}: no sideways scrolling`, found.wide)
  check(
    !found.zoomingInputs.length || page.viewportSize().width > 1000,
    `${name}: inputs keep iOS from zooming`,
    found.zoomingInputs
  )
  if (found.smallTargets.length)
    record('note', `${name}: tap targets under 24 px`, found.smallTargets)
}
async function signIn(page, name, secret) {
  await page.goto('/login?signin=1')
  await sleep(1200) // The site allows one sign-in a second.
  await page.locator('#username').fill(name)
  await page.locator('#password').fill(secret)
  await page.keyboard.press('Enter')
  await page.waitForURL(url => !url.pathname.startsWith('/login'))
}
let session
async function signedIn(device, options) {
  if (!session) {
    const page = await visitor()
    await signIn(page, 'owner', state.owner)
    await sleep(1500)
    session = await page.context().storageState()
    await page.context().close()
  }
  return visitor(device, {storageState: session, ...options})
}
const settle = async page => {
  await page.waitForLoadState('networkidle').catch(() => {})
  await sleep(600)
}
// Works through open shadow roots, which Playwright's CSS locators also cross.
const lightboxZoom = page =>
  page.evaluate(() => {
    const visit = root => {
      for (const node of root.querySelectorAll('*')) {
        if (node.localName === 'grampsjs-view-media-lightbox') {
          const lightbox = node.shadowRoot.querySelector('grampsjs-lightbox')
          if (lightbox.open) return {zoom: node._zoom, handle: node.handle}
        }
        const found = node.shadowRoot && visit(node.shadowRoot)
        if (found) return found
      }
      return null
    }
    return visit(document)
  })
const touch = (identifier, clientX, clientY) => ({identifier, clientX, clientY})
async function pinch(target, box, from = 40, to = 130) {
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const pair = gap => [touch(0, x - gap, y), touch(1, x + gap, y)]
  const send = (type, touches) =>
    target.dispatchEvent(type, {
      touches,
      targetTouches: touches,
      changedTouches: touches.length ? touches : pair(to),
      bubbles: true,
      cancelable: true,
      composed: true,
    })
  await send('touchstart', pair(from))
  for (let step = 1; step <= 6; step += 1)
    await send('touchmove', pair(from + ((to - from) * step) / 6))
  await send('touchend', [])
}

async function unusedInvitation() {
  for (const link of state.invitations.slice(0, -1)) {
    const reply = await fetch(
      `http://${state.companion}:8000/companion/api/invitations/inspect`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Origin: origin},
        body: JSON.stringify({token: link.split('#')[1]}),
      }
    )
    if (reply.ok) return link
  }
  throw new Error('Every invitation is used. Run the stack script again.')
}

await part('invite', async () => {
  const link = await unusedInvitation()
  const page = await visitor()
  await page.goto(link)
  await page.getByText('Is this you?').waitFor()
  check(
    page.url() === `${origin}/invite`,
    'token leaves the address',
    page.url()
  )
  check(
    !(await page.evaluate(() => JSON.stringify(window.history.state))).includes(
      link.split('#')[1]
    ),
    'token is not in the history state'
  )
  await shoot(page, 'invite-1')
  await page.locator('#yes').click()
  await page.locator('#password').waitFor()
  await shoot(page, 'invite-2-password')
  await inspect(page, 'password form')
  record(
    'info',
    'autofill attributes',
    await page
      .locator('form input')
      .evaluateAll(inputs =>
        inputs.map(input => `${input.name}:${input.autocomplete}`)
      )
  )
  await page.locator('#password').fill('short')
  await page.locator('#confirmation').fill('short')
  await page.getByRole('button', {name: 'Set password'}).click()
  await sleep(500)
  record('info', 'weak password message', {
    text: await page
      .locator('#password')
      .evaluate(input => input.validationMessage),
    focus: await page
      .locator('#password')
      .evaluate(input => input.matches(':focus')),
  })
  await shoot(page, 'invite-3-weak')
  await page.locator('#password').fill(password)
  await page.locator('#confirmation').fill(password)
  await page.locator('#confirmation').press('Enter')
  await page.getByText('Set your password').waitFor({state: 'detached'})
  await settle(page)
  await shoot(page, 'invite-4-landing')
  await inspect(page, 'landing page')
  record('info', 'landing', {url: page.url(), problems: page.problems})
  await page.reload()
  await settle(page)
  check(!/login/.test(page.url()), 'reload keeps the session', page.url())
  await shoot(page, 'invite-5-reload')

  const again = await visitor('iPhone 13')
  await again.goto(link)
  await again.getByText("You've already set up your account.").waitFor()
  await shoot(again, 'invite-6-used')
  const expired = await visitor()
  await expired.goto(state.invitations.at(-1))
  await expired.getByText('This link has expired').waitFor()
  await shoot(expired, 'invite-7-expired')
  record('ok', 'used and expired links explain themselves')
})

await part('counts', async () => {
  const requests = []
  const watch = page =>
    page.context().route('**/companion/api/views', async route => {
      const request = route.request()
      requests.push(request.postDataJSON())
      check(
        request.method() === 'POST' &&
          request.url() === origin + '/companion/api/views' &&
          !request.headers().referer &&
          !request.headers()['idempotency-key'],
        'fixed address without a referrer or retry key'
      )
      await route.fulfill({status: 204})
    })
  const editor = await signedIn()
  await watch(editor)
  await editor.goto('/stories')
  await settle(editor)
  check(requests.length === 0, 'admin opens stories without a report')

  const page = await visitor()
  await watch(page)
  await page.goto(await unusedInvitation())
  await page.locator('#yes').click()
  await page.locator('#password').fill(password)
  await page.locator('#confirmation').fill(password)
  await page.locator('#confirmation').press('Enter')
  await page.getByText('Set your password').waitFor({state: 'detached'})
  await settle(page)
  // Start a new day on the synthetic device after sign-up.
  await page.evaluate(() => localStorage.removeItem('grampsjs_page_counts'))
  requests.length = 0
  for (const path of [
    '/stories',
    '/event/S1',
    '/event/S1',
    '/person/P0001',
    '/stories',
  ]) {
    await page.goto(path)
    await settle(page)
  }
  check(
    JSON.stringify(requests) ===
      JSON.stringify([
        {kind: 'visit'},
        {kind: 'stories'},
        {kind: 'story', handle: '_S1'},
        {kind: 'person', handle: '_P0001'},
      ]),
    'one visit and one report per opened page across reloads',
    requests
  )
})

await part('photos', async () => {
  const page = await signedIn()
  await page.goto('/')
  await settle(page)
  await page.goto('/person/P0001')
  await settle(page)
  await shoot(page, 'person-1')
  await inspect(page, 'person page')
  const gallery = page.locator('grampsjs-gallery grampsjs-img')
  await gallery.first().scrollIntoViewIfNeeded()
  await settle(page)
  await shoot(page, 'photos-1-gallery')
  const address = page.url()
  await gallery.nth(1).click()
  await sleep(1500)
  await shoot(page, 'photos-2-open')
  const before = await lightboxZoom(page)
  const wrapper = page.locator('.zoom-wrapper')
  await pinch(wrapper, await wrapper.boundingBox())
  await sleep(300)
  const after = await lightboxZoom(page)
  await shoot(page, 'photos-3-pinched')
  check(after.zoom > 1.5, 'pinch enlarges the picture', after.zoom)
  check(after.handle === before.handle, 'pinch stays on the same picture')
  // iOS 16 and later do not scroll such a page by touch.
  check(
    await page.evaluate(
      () => getComputedStyle(document.documentElement).overflow === 'hidden'
    ),
    'the page behind the open picture stays still'
  )
  await page.goBack()
  await sleep(1000)
  check(
    page.url() === address && !(await lightboxZoom(page)),
    'Back closes the picture and stays on the page'
  )
  await shoot(page, 'photos-4-back')
  await page.goto('/media/O0008')
  await settle(page)
  await shoot(page, 'photos-5-scan-page')
  await page.locator('grampsjs-img').first().click()
  await sleep(2500)
  await shoot(page, 'photos-6-scan')
  const scan = page.locator('.zoom-wrapper')
  if (await scan.count()) {
    for (let n = 0; n < 3; n += 1)
      await pinch(scan, await scan.boundingBox(), 40, 120)
    // The server makes the larger picture on the first request.
    await page
      .waitForFunction(
        () => {
          const find = root =>
            [...root.querySelectorAll('*')].some(node =>
              node.localName === 'img'
                ? /thumbnail\/(4000|6000)\?/.test(node.src)
                : node.shadowRoot && find(node.shadowRoot)
            )
          return find(document)
        },
        null,
        {timeout: 15000}
      )
      .catch(() => {})
    await shoot(page, 'photos-7-scan-zoomed')
    const pixels = await page
      .locator('.zoom-wrapper img')
      .first()
      .evaluate(img => [img.naturalWidth, img.naturalHeight, img.src])
    check(
      /thumbnail\/(4000|6000)\?/.test(pixels[2]),
      'a zoomed scan loads more pixels',
      pixels.slice(0, 2)
    )
  }
  record('info', 'photo problems', page.problems)
})

await part('tree', async () => {
  const page = await signedIn()
  await page.goto('/tree/hourglass/P0001')
  await settle(page)
  const node = page.locator('g.person-node')
  await node.first().waitFor()
  await sleep(1500)
  await shoot(page, 'tree-1')
  await inspect(page, 'tree')
  const svg = page.locator('svg:has(g.person-node)').first()
  const place = () =>
    svg.evaluate(node => node.querySelector('g')?.getAttribute('transform'))
  const box = await svg.boundingBox()
  const x = box.x + Math.min(box.width, 390) / 2
  const y = Math.max(box.y, 60) + 250
  const start = await place()
  const one = (dx, dy) => [touch(0, x + dx, y + dy)]
  const send = (type, touches) =>
    svg.dispatchEvent(type, {
      touches,
      targetTouches: touches,
      changedTouches: touches.length ? touches : one(80, 60),
      bubbles: true,
      cancelable: true,
      composed: true,
    })
  await send('touchstart', one(0, 0))
  for (let n = 1; n <= 5; n += 1) await send('touchmove', one(16 * n, 12 * n))
  await send('touchend', [])
  const dragged = await place()
  check(dragged !== start, 'a finger drags the tree', {start, dragged})
  await sleep(500)
  await pinch(svg, {x: x - 50, y: y - 50, width: 100, height: 100}, 40, 90)
  const pinched = await place()
  check(pinched !== dragged, 'a pinch enlarges the tree', pinched)
  await sleep(500)
  await shoot(page, 'tree-2-moved')
  await page.reload()
  await settle(page)
  await sleep(1000)
  const before = page.url()
  const at = await node.nth(1).boundingBox()
  await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2)
  await sleep(2000)
  await shoot(page, 'tree-3-tapped')
  record('info', 'a tap on a person', [before, page.url()])
  record('info', 'tree problems', page.problems)
})

const findMap = page =>
  page.evaluateHandle(() => {
    const visit = root => {
      for (const node of root.querySelectorAll('*')) {
        if (node.localName === 'grampsjs-map' && node._map) return node._map
        const found = node.shadowRoot && visit(node.shadowRoot)
        if (found) return found
      }
      return null
    }
    return visit(document)
  })
await part('map', async () => {
  // Drawing runs in software here, so one pixel for each point keeps it fast.
  const page = await signedIn('iPhone 15', {deviceScaleFactor: 1})
  await page.goto('/map')
  const map = await findMap(page).then(async handle => {
    for (let n = 0; n < 40; n += 1) {
      const fresh = await findMap(page)
      if (
        await fresh.evaluate(
          item => item?.loaded() && item.queryRenderedFeatures().length > 0
        )
      )
        return fresh
      await sleep(1000)
    }
    return handle
  })
  await shoot(page, 'map-1')
  const zoom = () => map.evaluate(item => item.getZoom())
  const count = await map.evaluate(item => item.queryRenderedFeatures().length)
  check(count > 0, 'WebGL draws the pins', count)
  const canvas = page.locator('.maplibregl-canvas')
  const box = await canvas.boundingBox()
  const before = await zoom()
  await pinch(canvas, box, 40, 110)
  await sleep(1500)
  record((await zoom()) > before ? 'ok' : 'note', 'pinch enlarges the map', [
    before,
    await zoom(),
  ])
  await shoot(page, 'map-2-pinched')
  await page.reload()
  let pin
  for (let n = 0; n < 40 && !pin; n += 1) {
    await sleep(1000)
    pin = await (
      await findMap(page)
    ).evaluate(item => {
      if (!item?.loaded()) return null
      const {top, left} = item.getCanvas().getBoundingClientRect()
      return item
        .queryRenderedFeatures()
        .map(({geometry}) => item.project(geometry.coordinates))
        .map(({x, y}) => [x + left, y + top])
        .find(([x, y]) => x > 40 && x < 300 && y > 180 && y < 560)
    })
  }
  if (pin) {
    await page.touchscreen.tap(...pin)
    await sleep(3000)
    await shoot(page, 'map-3-card')
  }
  await page.getByPlaceholder('Search').first().fill('Example Town 1')
  await sleep(2500)
  await shoot(page, 'map-4-search')
  await page.locator('#searchresult-list md-list-item').first().tap()
  await page.locator('#collapse-toggle button').waitFor()
  await sleep(2500)
  await shoot(page, 'map-5-place')
  // Beside the arrow under the card, a tap belongs to the map.
  const row = page.locator('grampsjs-map-searchbox #collapse-toggle')
  const arrow = await row.boundingBox()
  const hit = (x, y) =>
    page.evaluate(
      point => {
        let node = document.elementFromPoint(...point)
        for (
          let inner = node?.shadowRoot?.elementFromPoint(...point);
          inner && inner !== node;
          inner = node.shadowRoot?.elementFromPoint(...point)
        )
          node = inner
        return node?.closest('button, canvas')?.localName ?? node?.localName
      },
      [x, y]
    )
  const middle = arrow && arrow.y + arrow.height / 2
  const found = arrow && [
    await hit(arrow.x + 20, middle),
    await hit(arrow.x + arrow.width / 2, middle),
    await hit(arrow.x + arrow.width - 20, middle),
  ]
  check(
    arrow && found[0] === 'canvas' && found[1] !== 'canvas',
    'map: taps beside the collapse arrow reach the map',
    found
  )
  await inspect(page, 'map')
  record('info', 'map problems', page.problems)
})

await part('tours', async () => {
  const page = await signedIn('iPhone 15', {deviceScaleFactor: 1})
  await page.goto('/map')
  const panel = page.locator('grampsjs-map-tours')
  const heading = panel.locator('h2')
  const button = name => panel.getByRole('button', {name, exact: true})
  await page.getByRole('button', {name: 'Tours', exact: true}).click()
  await sleep(1500)
  await shoot(page, 'tours-1-list')
  check((await panel.locator('button.tour').count()) === 2, 'tours: two cards')
  await panel.locator('button.tour').first().click()
  await sleep(2500)
  await shoot(page, 'tours-2-start')
  // One of its six stops names a record that nobody can read.
  check((await panel.locator('button.jump').count()) === 5, 'tours: five stops')
  await button('Start the tour').click()
  const names = []
  for (let n = 0; n < 5; n += 1) {
    await sleep(1800)
    names.push(await heading.innerText())
    await shoot(page, `tours-3-stop-${n + 1}`)
    if (n < 4) await button('Next').click()
  }
  check(
    names.join() ===
      'Larkmoor,Saltgate,Appleby Cross,Larkmoor again,The old mill',
    'tours: every stop in its order',
    names
  )
  await inspect(page, 'tours')
  await button('Back').click()
  await button('Next').focus()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await sleep(1500)
  record('info', 'tours: after the arrow keys', await heading.innerText())
  while ((await heading.innerText()) !== 'Larkmoor')
    await button('Back').click()
  await button('Read the story').click()
  const voice = panel.locator('grampsjs-voice-clip button')
  await voice.waitFor()
  await voice.scrollIntoViewIfNeeded()
  await shoot(page, 'tours-4-story')
  await voice.click()
  const state = () =>
    panel
      .locator('grampsjs-voice-clip')
      .evaluate(({_state, _position}) => [_state, _position])
  await sleep(4000)
  await shoot(page, 'tours-5-playing')
  const playing = await state()
  check(
    playing[0] === 'playing' && playing[1] > 0.5,
    'tours: the voice plays',
    playing
  )
  await panel
    .getByRole('button', {name: 'Show Details'})
    .or(panel.getByRole('link', {name: 'Show Details'}))
    .first()
    .click()
  await page.waitForURL(/\/event\//)
  await sleep(1500)
  await shoot(page, 'tours-6-story-page')
  const quiet = await page
    .locator('grampsjs-voice-clip')
    .first()
    .evaluate(({_state}) => _state)
    .catch(() => 'gone')
  check(quiet !== 'playing', 'tours: the voice stops with the page', quiet)
  await page.goBack()
  await heading.waitFor()
  await sleep(1500)
  check(
    (await heading.innerText()) === 'Larkmoor',
    'tours: back at the same stop',
    await heading.innerText()
  )
  await page.reload()
  await heading.waitFor()
  await sleep(2500)
  check(
    (await heading.innerText()) === 'Larkmoor',
    'tours: the same stop after a reload'
  )
  await shoot(page, 'tours-7-back')
  await button('Leave the tours').click()
  await sleep(1500)
  await shoot(page, 'tours-8-left')
  check(
    (await panel.count()) === 0 &&
      (await page.getByPlaceholder('Search').first().isVisible()),
    'tours: the map is back'
  )
  // Large text, and a wide screen with the panel beside the map
  for (const [name, device, zoom] of [
    ['large', 'iPhone SE', 1.6],
    ['wide', 'Desktop Chrome', 1],
  ]) {
    const other = await signedIn(device, {deviceScaleFactor: 1})
    await other.goto('/map')
    await other.getByRole('button', {name: 'Tours', exact: true}).waitFor()
    await sleep(1500)
    if (zoom !== 1)
      await other.evaluate(value => {
        document.documentElement.style.zoom = value
      }, zoom)
    await shoot(other, `tours-9-${name}-map`)
    await other.getByRole('button', {name: 'Tours', exact: true}).click()
    await other.locator('button.tour').first().click()
    await other.locator('button.jump').first().click()
    await sleep(2500)
    await shoot(other, `tours-9-${name}`)
    if (zoom === 1) await inspect(other, `tours ${name}`)
  }
  // The phone's Back button, step by step, and the keyboard in a story
  const back = await signedIn('iPhone 15', {deviceScaleFactor: 1})
  await back.setViewportSize({width: 360, height: 740})
  const tour = back.locator('grampsjs-map-tours')
  const place = async () => {
    await sleep(900)
    if (new URL(back.url()).pathname !== '/map') return 'another page'
    if (!(await tour.count())) return 'map'
    if (await tour.locator('.story').count()) return 'story'
    if (await tour.locator('button.tour').count()) return 'list'
    return tour.locator('h2').innerText()
  }
  await back.goto('/')
  await settle(back)
  await back.evaluate(() => {
    const link = document.createElement('a')
    link.href = '/map'
    document.body.append(link)
    link.click()
  })
  await back.getByRole('button', {name: 'Tours', exact: true}).click()
  await tour.locator('button.tour').first().click()
  await tour.getByRole('button', {name: 'Start the tour'}).click()
  await sleep(500)
  const more = tour.locator('md-text-button.more')
  const focused = () =>
    tour.evaluate(({shadowRoot}) => shadowRoot.activeElement?.className ?? '')
  await more.focus()
  await back.keyboard.press('Enter')
  await tour
    .locator('grampsjs-map-story h3, grampsjs-map-story h4')
    .or(tour.getByText('They flew it for a week'))
    .first()
    .waitFor()
  await sleep(700)
  await shoot(back, 'tours-10-story-360')
  const gap = await tour.evaluate(({shadowRoot}) =>
    Math.round(
      shadowRoot.querySelector('.story').getBoundingClientRect().top -
        shadowRoot.querySelector('.body').getBoundingClientRect().top
    )
  )
  check(gap >= 0 && gap < 24, 'tours: the story starts at the top', gap)
  check((await focused()) === 'story', 'tours: the keyboard goes along')
  await tour.getByRole('button', {name: 'Close the story'}).click()
  check(
    (await place()) === 'Larkmoor' && (await focused()) === 'more',
    'tours: closing the story leads back to its stop'
  )
  await back.keyboard.press('Enter')
  await sleep(500)
  await back.keyboard.press('ArrowRight')
  const way = [await place()]
  await more.click()
  way.push(await place())
  for (let n = 0; n < 4; n += 1) {
    await back.goBack()
    way.push(await place())
  }
  check(
    way.join() === 'Saltgate,story,Saltgate,list,map,another page',
    'tours: Back goes from story to stop, list, map and the page before',
    way
  )
  // From Home into the middle of a tour, and the ways out inside the panel
  await back.goForward()
  await back.goForward()
  await back.goForward()
  const again = [await place()]
  await back.goto('/')
  await back.goto('/map')
  again.push(await place())
  await tour.getByRole('button', {name: 'All tours'}).click()
  again.push(await place())
  await back.goBack()
  again.push(await place())
  check(
    again.join() === 'Saltgate,Saltgate,list,map',
    'tours: Back also works after a return to the map',
    again
  )
  // The companion does not answer after a reload inside a story.
  await back.goto('/')
  await back.goto('/map')
  await back.getByRole('button', {name: 'Tours', exact: true}).click()
  await tour.locator('button.tour').first().click()
  await tour.locator('button.jump').first().click()
  await more.click()
  await sleep(900)
  const refuse = route => route.fulfill({status: 503, json: {}})
  await back.route('**/companion/api/tours', refuse)
  await back.reload()
  const missing = back.locator('.tours-missing')
  await missing.waitFor()
  await sleep(1500)
  await shoot(back, 'tours-12-missing')
  await back.goBack()
  const left = await place()
  await back.goForward()
  await back.unroute('**/companion/api/tours', refuse)
  await missing.waitFor()
  await missing.getByRole('button', {name: 'Try again'}).click()
  const found = await place()
  check(
    left === 'another page' && found === 'Larkmoor',
    'tours: a missing tour says so, lets Back leave, and comes back',
    [left, found]
  )
  // Small, enlarged and sideways: two fifths for the text, and whole buttons
  for (const [name, width, height] of [
    ['360', 360, 740],
    ['small', 320, 568],
    ['200-percent', 180, 370],
    ['sideways', 740, 360],
    ['sideways-small', 568, 320],
    ['sideways-200-percent', 370, 180],
  ]) {
    await back.setViewportSize({width, height})
    await back.goto('/map')
    await sleep(800)
    if (!(await tour.count()))
      await back.getByRole('button', {name: 'Tours', exact: true}).click()
    if (await tour.locator('button.tour').count())
      await tour.locator('button.tour').first().click()
    if (await tour.locator('button.jump').count())
      await tour.locator('button.jump').nth(1).click()
    await sleep(1800)
    await shoot(back, `tours-11-${name}`)
    const fit = await tour.evaluate(({shadowRoot}) => {
      const box = node => node.getBoundingClientRect()
      const whole = node => {
        const {left, right, top, bottom} = box(node)
        const label = node.shadowRoot.querySelector('.label, .button')
        return (
          left >= 0 &&
          top >= 0 &&
          right <= window.innerWidth &&
          bottom <= window.innerHeight &&
          label.scrollWidth <= label.clientWidth + 1
        )
      }
      const {height: read} = box(shadowRoot.querySelector('.body'))
      return {
        share: Math.round((100 * read) / window.innerHeight),
        back: whole(shadowRoot.querySelector('.back')),
        next: whole(shadowRoot.querySelector('.next')),
      }
    })
    check(
      fit.share >= 40 && fit.back && fit.next,
      `tours ${name}: room to read, and whole buttons`,
      fit
    )
  }
  record('info', 'tours problems', page.problems)
})

await part('search', async () => {
  const page = await signedIn()
  await page.goto('/search')
  await settle(page)
  await page.keyboard.type('Hazel')
  await sleep(2500)
  await settle(page)
  await shoot(page, 'search-1')
  await inspect(page, 'search')
  const hit = page.getByText('Hazel Fern Heron').first()
  await hit.click()
  await settle(page)
  record('info', 'search result opens', page.url())
  await shoot(page, 'search-2-opened')
})

await part('suggest', async () => {
  const page = await visitor()
  await page.goto(await unusedInvitation())
  await page.locator('#yes').click()
  await page.locator('#password').fill(password)
  await page.locator('#confirmation').fill(password)
  await page.locator('#confirmation').press('Enter')
  await page.waitForURL(url => url.pathname !== '/invite')
  await settle(page)
  await page.goto('/person/P0033')
  await settle(page)
  const button = page.locator('#suggest')
  await button.waitFor({timeout: 8000})
  await button.scrollIntoViewIfNeeded()
  await shoot(page, 'suggest-1')
  await button.click()
  await sleep(500)
  await shoot(page, 'suggest-2-form')
  await inspect(page, 'suggestion form')
  const chips = await page
    .locator('#suggestion-form [data-choice=target]')
    .evaluateAll(nodes => nodes.map(node => node.dataset.value))
  record('info', 'facts to correct', chips)
  await page.locator('[data-choice=target][data-value="birth.date"]').click()
  const date = page.locator('md-outlined-text-field[name=date] input')
  record(
    'info',
    'date field',
    await date.evaluate(input => ({
      type: input.type,
      inputmode: input.inputMode,
      size: getComputedStyle(input).fontSize,
      autocapitalize: input.autocapitalize,
    }))
  )
  await date.click()
  await page.keyboard.type('about 1900')
  await page
    .locator('md-outlined-text-field[name=source]')
    .locator('input, textarea')
    .first()
    .fill('An invented family Bible')
  await shoot(page, 'suggest-3-date')
  await page.locator('[data-choice=target][data-value="birth.place"]').click()
  await page.locator('[data-picker=place]').getByRole('button').first().click()
  await sleep(800)
  await page.keyboard.type('Example Town 12')
  await sleep(2500)
  await shoot(page, 'suggest-4-place')
  await inspect(page, 'place picker')
  // The first Escape clears the search in Chromium.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await sleep(700)
  await page.locator('[data-choice=target][data-value="birth.date"]').click()
  await date.fill('about 1900')
  await page.getByRole('button', {name: 'Send suggestion'}).click()
  await sleep(3000)
  await shoot(page, 'suggest-5-sent')
  record('info', 'after sending', {
    text: await page
      .locator('#suggestion-confirmation, #suggestion-state, #suggestion-error')
      .allTextContents(),
    problems: page.problems,
  })
})

await part('account', async () => {
  const page = await visitor()
  const address = 'owner@safari.test'
  await page.goto('/login?signin=1')
  await page.locator('#username').waitFor()
  await shoot(page, 'account-1-login')
  await inspect(page, 'sign-in')
  record(
    'info',
    'sign-in fields',
    await page
      .locator('#login-form input')
      .evaluateAll(inputs =>
        inputs.map(
          input =>
            `${input.id}:${input.type}:${input.autocomplete}:${input.autocapitalize}`
        )
      )
  )
  await signIn(page, address, state.owner)
  await settle(page)
  await page
    .locator('grampsjs-settings-menu, #user-menu-button')
    .first()
    .click()
  await sleep(700)
  await shoot(page, 'account-2-menu')
  await page.getByText('Log out', {exact: false}).first().click()
  await page.waitForURL(/login|\/$/)
  await sleep(1200)
  check(
    !(await page.evaluate(() => localStorage.getItem('grampsjs_auth_session'))),
    'signing out removes the session'
  )
  await shoot(page, 'account-3-signed-out')
  // Goes back to a page that Safari may keep in memory.
  await page.goBack().catch(() => {})
  await sleep(1500)
  await shoot(page, 'account-4-back-after-sign-out')
  check(
    (await page.locator('#username, md-filled-button').count()) > 0,
    'Back after signing out shows no family page',
    page.url()
  )
  // Signed in again, Back passes the sign-in page.
  const again = await visitor('iPhone 15', {deviceScaleFactor: 1})
  await signIn(again, address, state.owner)
  await settle(again)
  await again.goto('/people')
  await again.goto('/map')
  await sleep(1500)
  await again.evaluate(() =>
    document.querySelector('gramps-js').appState.signout()
  )
  await again.waitForURL(/login/)
  await sleep(1300)
  await again.locator('#username input, input#username').first().fill(address)
  await again
    .locator('#password input, input#password')
    .first()
    .fill(state.owner)
  await again.keyboard.press('Enter')
  await again.waitForURL(url => url.pathname === '/')
  await settle(again)
  const way = []
  for (let n = 0; n < 3; n += 1) {
    await again.goBack().catch(() => {})
    await sleep(1500)
    way.push(new URL(again.url()).pathname)
  }
  check(
    way[0] === '/map' && way[1] === '/people' && !way.includes('/login'),
    'Back after signing in again does not stick on the sign-in page',
    way
  )
  // Contact details with text at 200%
  await again.setViewportSize({width: 180, height: 370})
  await again.goto('/person/P0001')
  const contacts = again.locator('grampsjs-contacts')
  await contacts.getByRole('button', {name: 'Contact details'}).click()
  const add = contacts.locator('#add')
  await add.waitFor()
  await add.scrollIntoViewIfNeeded()
  await sleep(700)
  await shoot(again, 'account-5-contacts-200-percent')
  const inside = await contacts.evaluate(({shadowRoot}) => {
    const [panel, button] = ['.panel', '#add'].map(name =>
      shadowRoot.querySelector(name).getBoundingClientRect()
    )
    return [button.left >= panel.left, button.right <= panel.right]
  })
  check(!inside.includes(false), 'the button for a contact wraps', inside)
})

await part('reset', async () => {
  const page = await visitor()
  await page.goto('/login?reset=1')
  await page.locator('#username').fill('owner@safari.test')
  await sleep(1200)
  await page.keyboard.press('Enter')
  await page.locator('#reset-success').waitFor()
  await sleep(500)
  await shoot(page, 'reset-1-sent')
  const link = linkIn(await mailTo('owner@safari.test'))
  const other = await visitor('iPhone SE (3rd gen)')
  await other.goto(link)
  await settle(other)
  await shoot(other, 'reset-2-opened')
  record(
    'info',
    'reset fields',
    await other
      .locator('input')
      .evaluateAll(inputs =>
        inputs.map(
          input =>
            `${input.type}:${input.autocomplete}:${
              getComputedStyle(input).fontSize
            }`
        )
      )
  )
  for (const input of await other.locator('input[type=password]').all())
    await input.fill(state.owner)
  await other.keyboard.press('Enter')
  await sleep(2500)
  await shoot(other, 'reset-3-done')
  await signIn(other, 'owner', state.owner)
  session = null // The new password ended it.
  record('ok', 'reset from mail in another browser, then sign-in')
})

await part('join', async () => {
  const person = {
    email: `${engine}${Date.now()}@safari.test`,
    name: 'Cousin Synthetic',
  }
  const link = new URL(state.groupLink)
  const page = await visitor()
  // Facebook and strict privacy modes can refuse a page its storage.
  await page.addInitScript(() => {
    for (const name of ['localStorage', 'sessionStorage'])
      Object.defineProperty(window, name, {
        configurable: true,
        get() {
          throw new DOMException('blocked', 'SecurityError')
        },
      })
  })
  await page.goto(
    `${link.pathname}?fbclid=IwAR0synthetic_aem_x&utm_source=facebook${link.hash}`
  )
  await page.getByRole('heading', {name: 'Join the family tree'}).waitFor()
  check(
    page.url() === `${origin}/join`,
    'Facebook address is cleaned',
    page.url()
  )
  await shoot(page, 'join-1-form')
  await inspect(page, 'sign-up form')
  const [first, last] = person.name.split(' ')
  await page.getByLabel('Your first name').fill(first)
  await page.getByLabel('Your last name').fill(last)
  await page.getByLabel('Email', {exact: true}).fill(person.email)
  await page.getByRole('button', {name: 'Email me a link'}).click()
  await page.getByRole('heading', {name: 'Check your email.'}).waitFor()
  await shoot(page, 'join-2-check-email')
  record('ok', 'sign-up works with storage blocked', page.problems)
  const other = await visitor('iPhone 15 Pro Max')
  await other.goto(linkIn(await mailTo(person.email)))
  await other.getByRole('heading', {name: 'Set your password'}).waitFor()
  await shoot(other, 'join-3-password')
  await other.getByLabel('Password', {exact: true}).fill(password)
  await other.getByLabel('Confirm Password').fill(password)
  await other.keyboard.press('Enter')
  await other.waitForURL(url => !url.pathname.startsWith('/join'))
  await settle(other)
  await shoot(other, 'join-4-guest')
  await inspect(other, 'guest home')
  record(
    'ok',
    'mail link opens in another browser and signs in',
    other.problems
  )
})

await part('refresh', async () => {
  const page = await signedIn()
  await page.goto('/person/P0001')
  await settle(page)
  const minutes = Number(process.env.IDLE_MINUTES ?? 10)
  for (let n = 0; n < minutes; n += 1) await sleep(60000)
  // The app keeps the new token in memory only, so watch for the request.
  const renewed = page.waitForResponse(/\/api\/token\/refresh\/$/)
  await page.reload()
  const status = (await renewed).status()
  await page.getByRole('heading', {name: 'Hazel Fern Heron'}).first().waitFor()
  check(
    status === 200 && !/login/.test(page.url()),
    `reload after ${minutes} minutes renews the session`,
    page.problems
  )
  await shoot(page, 'refresh-1')
})

await part('worker', async () => {
  const latest = site.build
  if (process.env.OLD_BUILD) site.build = process.env.OLD_BUILD
  const page = await visitor('iPhone 15', {serviceWorkers: 'allow'})
  await signIn(page, 'owner', state.owner)
  await settle(page)
  const bundle = () =>
    page.evaluate(() => document.querySelector('script[type=module][src]')?.src)
  const controlled = () =>
    page.evaluate(() => navigator.serviceWorker.controller?.state ?? null)
  await page.goto('/person/P0001')
  await settle(page)
  await sleep(3000)
  record('info', 'service worker', {
    controller: await controlled(),
    bundle: await bundle(),
  })
  if (process.env.OLD_BUILD) {
    const old = await bundle()
    site.build = latest
    await page.reload()
    await sleep(6000)
    await settle(page)
    if ((await bundle()) === old) {
      record('note', 'one reload was not enough for the new version')
      await page.reload()
      await sleep(4000)
    }
    check((await bundle()) !== old, 'the new version replaces the old one', {
      old,
      now: await bundle(),
    })
    await page
      .getByRole('heading', {name: 'Hazel Fern Heron'})
      .first()
      .waitFor()
    await shoot(page, 'worker-1-updated')
  }
  site.offline = true
  server.closeAllConnections()
  await page
    .reload()
    .catch(error =>
      record('note', 'offline reload', error.message.split('\n')[0])
    )
  await sleep(5000)
  await shoot(page, 'worker-2-offline')
  record(
    'info',
    'offline page',
    (await page.locator('body').innerText()).slice(0, 200)
  )
  site.offline = false
  await page.reload()
  await settle(page)
  await page.getByRole('heading', {name: 'Hazel Fern Heron'}).first().waitFor()
  await shoot(page, 'worker-3-online')
  record('ok', 'works again online', page.problems.slice(-3))
})

await part('build', async () => {
  const page = await visitor()
  await page.goto('/login?signin=1')
  const viewport = await page
    .locator('meta[name=viewport]')
    .getAttribute('content')
  const code = await (
    await page.request.get(
      await page.locator('script[type=module][src]').getAttribute('src')
    )
  ).text()
  // Without insets, viewport-fit=cover puts text under the notch in landscape.
  check(
    !viewport.includes('viewport-fit=cover') ||
      code.includes('safe-area-inset-left'),
    'the page keeps clear of the notch',
    viewport
  )
  // An iPhone before iOS 16.4 cannot read the main bundle.
  const old = await visitor('iPhone SE (3rd gen)')
  await old.addInitScript(() => {
    const Native = window.RegExp
    window.RegExp = function RegExp(source, flags) {
      if (String(source).includes('(?<!')) throw new SyntaxError('lookbehind')
      return new Native(source, flags)
    }
  })
  await old.route(/\.js$/, route =>
    route.fulfill({contentType: 'text/javascript', body: 'class A { static {'})
  )
  await old.goto('/join')
  await sleep(1000)
  await shoot(old, 'build-old-iphone')
  check(
    (await old.locator('body').innerText()).includes('needs an update'),
    'an old iPhone gets an explanation instead of a blank page'
  )
})

await part('dialogs', async () => {
  const page = await signedIn()
  await page.goto('/person/P0001')
  await settle(page)
  await page.getByRole('button', {name: 'Menu'}).first().click()
  await sleep(700)
  await shoot(page, 'dialogs-1-drawer')
  await page.keyboard.press('Escape')
  await page.mouse.click(380, 700)
  await sleep(500)
  await page.goto('/people')
  await settle(page)
  await page
    .getByRole('button', {name: /filter/i})
    .first()
    .click()
  await sleep(700)
  await shoot(page, 'dialogs-2-filter')
  await inspect(page, 'filter')
})

const pages = {
  home: '/',
  person: '/person/P0001',
  tree: '/tree/hourglass/P0001',
  map: '/map',
  search: '/search',
  photos: '/medialist',
  media: '/media/O0008',
  account: '/settings/user',
  people: '/people',
}
await part('sweep', async () => {
  const looks = [
    ['se', 'iPhone SE (3rd gen)', {}],
    ['i13', 'iPhone 13', {}],
    ['max', 'iPhone 15 Pro Max', {}],
    ['ipad', 'iPad (gen 7)', {}],
    ['desktop', 'Desktop Safari', {}],
    ['land', 'iPhone 15 landscape', {}],
    ['dark', 'iPhone 15', {colorScheme: 'dark'}],
    ['text200', 'iPhone 15', {}],
  ]
  for (const [look, device, options] of looks) {
    const page = await signedIn(device, {...options, deviceScaleFactor: 1})
    if (look === 'text200')
      await page.addInitScript(() => {
        addEventListener('DOMContentLoaded', () => {
          document.documentElement.style.webkitTextSizeAdjust = '200%'
        })
      })
    for (const [name, path] of Object.entries(pages)) {
      await page.goto(path)
      await settle(page)
      if (name === 'map') await sleep(2500)
      await shoot(page, `sweep-${look}-${name}`)
      await inspect(page, `${look} ${name}`)
    }
    if (page.problems.length)
      record('note', `${look} console`, [...new Set(page.problems)].slice(0, 6))
    await page.context().close()
  }
})

writeFileSync(
  join(shots, `results${only ? `-${only}` : ''}.json`),
  JSON.stringify(results, null, 1)
)
await browser.close()
server.close()
server.closeAllConnections()
const failed = results.filter(({level}) => level === 'FAIL')
console.log(`${failed.length ? 'FAIL' : 'PASS'}: ${failed.length} faults`)
process.exit(failed.length ? 1 : 0)
