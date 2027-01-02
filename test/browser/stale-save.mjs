// Build with npm run build, then run node test/browser/stale-save.mjs on the host.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve} from 'node:path'

const dist = resolve(process.env.DIST ?? 'dist')
const token = `fixture.${Buffer.from(
  JSON.stringify({
    sub: 'fixture-editor',
    tree: 'fixture-tree',
    exp: 9999999999,
    permissions: ['ViewPrivate', 'AddObject', 'EditObject', 'DeleteObject'],
  })
).toString('base64url')}.fixture`
const child = {
  _class: 'Person',
  handle: 'child',
  gramps_id: 'I0001',
  primary_name: {first_name: 'Aster', surname_list: [{surname: 'Finch'}]},
}
const childProfile = {
  handle: 'child',
  gramps_id: 'I0001',
  name_given: 'Aster',
  name_surname: 'Finch',
}
const familyUrl = '/api/families/family'
let family = {
  handle: 'family',
  gramps_id: 'F0001',
  child_ref_list: [],
  event_ref_list: [],
  attribute_list: [],
  media_list: [],
  note_list: [],
  tag_list: [],
}
let revision = 1
const version = () => String(revision).repeat(64)
const writes = []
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
      object_counts: {people: 1, families: 1},
      locale: {language: 'en'},
      search: {},
    })
  if (pathname === '/api/users/-/')
    return json(200, {name: 'fixture-editor', role: 3})
  if (pathname === '/api/trees/-/config') return json(200, {})
  if (pathname === familyUrl && req.method === 'PUT') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const {record_version: supplied, ...draft} = JSON.parse(
      Buffer.concat(chunks)
    )
    writes.push(supplied)
    if (supplied !== undefined && supplied !== version()) {
      return json(409, {
        error: {
          code: 409,
          message: 'The record changed since it was read.',
          reason: 'record_changed',
          current_change: 1798761600,
        },
      })
    }
    const old = family
    family = draft
    revision += 1
    return json(200, [
      {
        type: 'update',
        handle: family.handle,
        _class: 'Family',
        old,
        new: {...family, record_version: version()},
      },
    ])
  }
  if (pathname === '/api/families/' || pathname === familyUrl) {
    const body = {
      ...family,
      ...(url.searchParams.get('versions') === '1' && {
        record_version: version(),
      }),
      profile: {children: family.child_ref_list.length ? [childProfile] : []},
      extended: {children: family.child_ref_list.length ? [child] : []},
    }
    return json(200, pathname === familyUrl ? body : [body])
  }
  if (pathname === '/api/people/child') return json(200, child)
  if (pathname === '/api/people/') return json(200, [child])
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
      JSON.stringify({id: 'fixture', accessToken, refreshToken: accessToken})
    )
  }, token)
  const first = await context.newPage()
  const second = await context.newPage()
  await Promise.all(
    [first, second].map(page => page.goto(`${origin}/family/F0001`))
  )
  const view = page => page.locator('grampsjs-view-family[active]')
  for (const page of [first, second]) {
    await view(page).locator('grampsjs-family').waitFor()
  }
  const edit = (page, action, data) =>
    view(page).dispatchEvent('edit:action', {
      detail: {action, data},
      bubbles: true,
      composed: true,
    })
  const childSaved = first.waitForResponse(
    res => res.url().endsWith(familyUrl) && res.request().method() === 'PUT'
  )
  await edit(first, 'addChildRef', {_class: 'ChildRef', ref: 'child'})
  assert.equal((await childSaved).status(), 200)
  const draft = 'A note from the other page'
  const refused = second.waitForResponse(
    res => res.url().endsWith(familyUrl) && res.request().method() === 'PUT'
  )
  await edit(second, 'addAttribute', {
    _class: 'Attribute',
    type: 'Description',
    value: draft,
  })
  assert.equal((await refused).status(), 409)
  const dialog = second.locator('grampsjs-save-issues md-dialog')
  await dialog
    .getByRole('heading', {
      name: 'Somebody else changed this page. Your change was not saved.',
    })
    .waitFor()
  await dialog.locator('pre').getByText(draft).waitFor()
  await dialog.getByRole('button', {name: 'Show the newest version'}).click()
  await dialog.getByText('Changed parts · Children', {exact: true}).waitFor()
  await dialog.locator('pre').getByText(draft).waitFor()
  await dialog.getByText('Person I0001', {exact: false}).waitFor()
  await dialog.getByRole('button', {name: 'Dismiss'}).click()
  await view(second)
    .locator('grampsjs-children')
    .getByText('Aster Finch', {exact: false})
    .waitFor()
  assert.deepEqual(writes, ['1'.repeat(64), '1'.repeat(64)])
  assert.deepEqual(family.child_ref_list, [{_class: 'ChildRef', ref: 'child'}])
  assert.deepEqual(family.attribute_list, [])
  console.log(
    'Passed: the stale page kept its draft and the child stayed linked'
  )
} finally {
  await context?.close()
  await browser?.close()
  await new Promise(done => server.close(done))
}
