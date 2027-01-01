// Build with npm run build, then run node test/browser/failed-save.mjs on the host.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve} from 'node:path'

const dist = resolve(process.env.DIST ?? 'dist')
const refusal = 'Your change was not saved.'
const unknown =
  'We could not reach the site, so we do not know whether your change was saved.'
const recovered = 'This was already saved. Please check it.'
const update = 'A new version of the app is available.'
const records = new Map()
const posts = []
const handleReads = []
const duplicate = [400, {error: {message: 'Error while adding object'}}]
let mode = 'refuse'

function saveSource(record) {
  posts.push(record)
  if (mode === 'refuse' || mode === 'private')
    return [403, {message: 'Fixture refusal.'}]
  const stored = records.get(record.handle)
  if (mode === 'lose-before') return null
  if (stored && mode !== 'lose-after') return duplicate
  const {_class, ...fields} = record
  const next = stored ?? {...fields, gramps_id: `S000${records.size + 1}`}
  records.set(next.handle, next)
  if (mode === 'store-then-duplicate') return duplicate
  return mode === 'lose-after' ? null : [201, [{new: {...next, _class}}]]
}

function readSource(handle) {
  const record = records.get(handle)
  return record && mode !== 'private' ? [200, record] : [404, {}]
}

if (process.argv.includes('--fixture-only')) {
  const input = {
    _class: 'Source',
    title: 'Fixture title',
    handle: 'fixture',
    private: true,
  }
  assert.equal(saveSource(input)[0], 403)
  mode = 'lose-before'
  assert.equal(saveSource(input), null)
  assert.equal(readSource('fixture')[0], 404)
  mode = 'lose-after'
  assert.equal(saveSource(input), null)
  mode = 'private'
  assert.equal(saveSource(input)[0], 403)
  assert.equal(readSource('fixture')[0], 404)
  mode = 'duplicate'
  assert.equal(saveSource(input)[0], 400)
  assert.deepEqual(readSource('fixture'), [
    200,
    {
      handle: 'fixture',
      title: 'Fixture title',
      gramps_id: 'S0001',
      private: true,
    },
  ])
  const replayed = {...input, handle: 'replayed'}
  mode = 'store-then-duplicate'
  assert.deepEqual(saveSource(replayed), duplicate)
  assert.equal(readSource(replayed.handle)[1].gramps_id, 'S0002')
  assert.deepEqual(saveSource(replayed), duplicate)
  assert.equal(records.size, 2)
  console.log(
    'Fixture passed: refusal, dropped answers, private lookup, duplicate, classless read, and replay'
  )
  process.exit(0)
}

const token = `fixture.${Buffer.from(
  JSON.stringify({
    sub: 'fixture-editor',
    tree: 'fixture-tree',
    exp: 9999999999,
    permissions: ['ViewPrivate', 'AddObject', 'EditObject', 'DeleteObject'],
  })
).toString('base64url')}.fixture`

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const {pathname} = url
  const json = (status, data) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'X-Total-Count': String(Array.isArray(data) ? data.length : 1),
    })
    res.end(JSON.stringify(data))
  }
  if (pathname === '/api/metadata/')
    return json(200, {
      gramps_webapi: {version: '3.27.0'},
      database: {schema: '21.0.0', actual_schema: '21', name: 'Fixture tree'},
      object_counts: {people: 1, sources: records.size},
      locale: {language: 'en'},
      search: {},
    })
  if (pathname === '/api/users/-/')
    return json(200, {name: 'fixture-editor', role: 3})
  if (pathname === '/api/trees/-/config') return json(200, {})
  if (pathname === '/api/sources/' && req.method === 'POST') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const result = saveSource(JSON.parse(Buffer.concat(chunks)))
    return result ? json(...result) : res.destroy()
  }
  if (pathname === '/api/sources/') {
    const id = url.searchParams.get('gramps_id')
    return json(
      200,
      [...records.values()].filter(row => !id || row.gramps_id === id)
    )
  }
  if (pathname.startsWith('/api/sources/')) {
    const handle = pathname.split('/')[3]
    handleReads.push(handle)
    return json(...readSource(handle))
  }
  if (pathname.startsWith('/api/')) return json(200, [])
  const ext = extname(pathname)
  const mime = {
    '.js': 'text/javascript',
    '.html': 'text/html',
    '.css': 'text/css',
    '.json': 'application/json',
  }
  try {
    const body = await readFile(join(dist, ext ? pathname : 'index.html'))
    res.setHeader(
      'Content-Type',
      mime[ext || '.html'] ?? 'application/octet-stream'
    )
    res.end(body)
  } catch {
    res.writeHead(404).end()
  }
})

const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const engine = playwright[process.env.BROWSER ?? 'chromium']
await new Promise(ready => server.listen(0, '127.0.0.1', ready))
const origin = `http://127.0.0.1:${server.address().port}`
let browser
let context
try {
  browser = await engine.launch()
  context = await browser.newContext({
    viewport: {width: 390, height: 844},
    serviceWorkers: 'block',
  })
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort()
  )
  await context.addInitScript(accessToken => {
    localStorage.setItem(
      'grampsjs_auth_session',
      JSON.stringify({
        id: 'fixture',
        accessToken,
        refreshToken: accessToken,
      })
    )
  }, token)
  const page = await context.newPage()
  const app = page.locator('gramps-js')
  const form = page.locator('grampsjs-view-new-source[active]')
  const title = form.locator('#source-name input')
  const add = form.getByRole('button', {name: 'Add', exact: true})
  const surface = page.locator('grampsjs-snackbar .surface[data-open]')
  const close = surface.getByRole('button', {name: 'Close', exact: true})
  const shows = text => surface.getByText(text).waitFor()
  const open = path =>
    app.evaluate(
      (el, path) =>
        el.dispatchEvent(
          new CustomEvent('nav', {
            detail: {path},
            bubbles: true,
            composed: true,
          })
        ),
      path
    )

  await page.goto(`${origin}/new_source`)
  await title.fill('Original fixture title')
  await add.click()
  await shows(`${refusal} Fixture refusal.`)
  await page.mouse.move(0, 0)
  await page.locator('body').click({position: {x: 3, y: 3}})
  await surface.waitFor({state: 'hidden', timeout: 6500})
  const refusedHandle = posts.at(-1).handle

  mode = 'lose-after'
  await add.click()
  await shows(unknown)
  const handle = posts.at(-1).handle
  assert.notEqual(handle, refusedHandle)
  const closeBox = await close.boundingBox()
  const detailsBox = await surface
    .getByRole('button', {name: 'Details'})
    .boundingBox()
  assert.ok(closeBox.width >= 44 && closeBox.height >= 44)
  assert.ok(detailsBox.x + detailsBox.width <= closeBox.x)
  await page.evaluate(() =>
    document.documentElement.style.setProperty('--recording-bar-height', '60px')
  )
  await page.waitForFunction(() => {
    const bar = document
      .querySelector('gramps-js')
      .shadowRoot.querySelector('grampsjs-snackbar')
      .shadowRoot.querySelector('.surface')
    const offset = parseFloat(getComputedStyle(bar).bottom)
    const room = parseFloat(
      document.documentElement.style.getPropertyValue('--snackbar-room')
    )
    return offset === 76 && room === bar.offsetHeight + offset + 8
  })
  await app.evaluate(
    (el, update) => el._showMessage(update, {timeout: 0, dismissible: true}),
    update
  )
  await shows(unknown)
  mode = 'private'
  await Promise.all([
    page.waitForResponse(
      response =>
        response.url().endsWith(`/api/sources/${handle}`) &&
        response.status() === 404
    ),
    add.click(),
  ])
  await shows(unknown)
  await title.fill('Replacement fixture title')
  await open('notifications')
  await open('new_source')
  assert.equal(await title.inputValue(), 'Replacement fixture title')
  mode = 'duplicate'
  await add.click()
  await page.waitForURL('**/source/S0001')
  await shows(recovered)
  await surface.getByText(recovered).waitFor({state: 'hidden'})
  await shows(update)
  await close.click()
  await open('new_source')
  assert.equal(await title.inputValue(), 'Replacement fixture title')
  mode = 'create'
  await add.click()
  await page.waitForURL('**/source/S0002')
  assert.notEqual(posts.at(-1).handle, handle)

  await open('new_source')
  await title.fill('Another fixture title')
  mode = 'lose-after'
  await add.click()
  await shows(unknown)
  await page.goBack()
  await page.waitForURL('**/source/S0002')
  await shows(unknown)
  await page.evaluate(() => {
    const link = document.createElement('a')
    link.href = '/source/S0003'
    link.textContent = 'Open stored source'
    link.style.cssText = 'position: fixed; top: 0; z-index: 10000'
    document.body.append(link)
  })
  await page.getByRole('link', {name: 'Open stored source'}).click()
  await page.waitForURL('**/source/S0003')
  await surface.getByText(unknown).waitFor({state: 'hidden'})

  await open('new_source')
  await form.getByRole('button', {name: 'Reset', exact: true}).click()
  await title.fill('Replayed fixture title')
  mode = 'store-then-duplicate'
  const firstPost = posts.length
  const beforeReplay = records.size
  await add.click()
  await shows(unknown)
  assert.equal(posts.length, firstPost + 1)
  const replayHandle = posts[firstPost].handle
  assert.equal(handleReads.includes(replayHandle), false)
  assert.equal(await title.inputValue(), 'Replayed fixture title')
  const replayedSource = records.get(replayHandle)
  assert.equal(replayedSource.title, 'Replayed fixture title')
  assert.equal(records.size, beforeReplay + 1)

  mode = 'duplicate'
  await add.click()
  await page.waitForURL(`**/source/${replayedSource.gramps_id}`)
  await shows(recovered)
  assert.deepEqual(
    posts.slice(firstPost).map(post => post.handle),
    [replayHandle, replayHandle]
  )
  assert.ok(handleReads.includes(replayHandle))
  assert.equal(records.size, beforeReplay + 1)
  await surface.getByText(recovered).waitFor({state: 'hidden'})

  await app.evaluate(el =>
    el._showMessage('Long fixture text '.repeat(500), {
      action: {label: 'Details', handler: () => {}},
      dismissible: true,
    })
  )
  const bar = await surface.boundingBox()
  const label = surface.locator('> .label')
  assert.ok(bar.height <= 844 / 2)
  assert.ok(await label.evaluate(el => el.scrollHeight > el.clientHeight))
  assert.ok(await close.isVisible())
  await page.emulateMedia({media: 'print'})
  assert.equal(await surface.isVisible(), false)
  assert.equal(
    await app
      .locator('main')
      .evaluate(el => getComputedStyle(el).paddingBottom),
    '0px'
  )
  console.log(
    'Browser passed: refusal, persistent retry, private lookup, retained form, replay, and snackbar layout'
  )
} finally {
  await context?.close()
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
}
