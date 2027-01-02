/* eslint-env node */
// Build with npm run build, then run node test/browser/stale-save.mjs on the host.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve as resolvePath} from 'node:path'

const dist = resolvePath(process.env.DIST ?? 'dist')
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
const note = {
  _class: 'Note',
  handle: 'note',
  gramps_id: 'N0001',
  type: 'General',
  text: {_class: 'StyledText', string: 'Aster wrote this note.', tags: []},
  backlinks: {},
  extended: {},
  profile: {},
}
let sessionExpired = false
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
  if (pathname === '/api/token/refresh/' && sessionExpired) {
    return json(401, {message: 'Fixture session expired'})
  }
  if (pathname === '/api/token/' && req.method === 'POST') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const {username, password} = JSON.parse(Buffer.concat(chunks))
    if (username !== 'fixture-editor' || password !== 'fixture-input') {
      return json(401, {message: 'Unknown fixture account'})
    }
    sessionExpired = false
    return json(200, {access_token: token, refresh_token: token})
  }
  if (pathname === '/api/notes/note' && sessionExpired)
    return json(401, {message: 'Fixture session expired'})
  if (pathname === '/api/notes/' || pathname === '/api/notes/note') {
    const stored = {...note, record_version: version()}
    return json(200, pathname === '/api/notes/' ? [stored] : stored)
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
      backlinks: {},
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

async function runCases(context, origin) {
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
    view(page).evaluate(
      (element, detail) =>
        element.dispatchEvent(
          new CustomEvent('edit:action', {
            detail,
            bubbles: true,
            composed: true,
          })
        ),
      {action, data}
    )
  const waitForFamilySave = page =>
    page.waitForResponse(
      res => res.url().endsWith(familyUrl) && res.request().method() === 'PUT'
    )
  const [childSaved] = await Promise.all([
    waitForFamilySave(first),
    edit(first, 'addChildRef', {_class: 'ChildRef', ref: 'child'}),
  ])
  assert.equal(childSaved.status(), 200)
  const draft = 'A note from the other page'
  const [refused] = await Promise.all([
    waitForFamilySave(second),
    edit(second, 'addAttribute', {
      _class: 'Attribute',
      type: 'Description',
      value: draft,
    }),
  ])
  assert.equal(refused.status(), 409)
  const dialog = second.locator('grampsjs-save-issues md-dialog')
  await dialog
    .getByRole('heading', {
      name: 'Somebody else changed this page. Your change was not saved.',
    })
    .waitFor()
  assert.equal(await dialog.getByRole('heading').count(), 1)
  await dialog.locator('pre').getByText(draft).waitFor()
  await dialog.getByRole('button', {name: 'Show the newest version'}).click()
  await dialog.getByText('Changed parts · Children', {exact: true}).waitFor()
  await dialog.locator('pre').getByText(draft).waitFor()
  await dialog.getByText('Aster Finch (I0001)', {exact: false}).waitFor()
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

  const noteView = first.locator('grampsjs-view-note[active]')
  const openNoteEditor = async () => {
    await first.goto(`${origin}/note/N0001`)
    await noteView.locator('grampsjs-note').waitFor()
    await noteView.locator('md-fab').click()
    return noteView.locator('grampsjs-editor')
  }
  const editor = await openNoteEditor()
  const input = editor.locator('#editor-content')
  await input.press('End')
  await first.keyboard.insertText(' My last edit.')
  sessionExpired = true
  await Promise.all([
    first.waitForURL('**/login'),
    first.evaluate(() =>
      document.querySelector('gramps-js').appState.apiGet('/api/notes/note')
    ),
  ])
  const login = first.locator('grampsjs-login')
  await login.locator('#username').fill('fixture-editor')
  await login.locator('#password').fill('fixture-input')
  await login.locator('md-filled-button[type=submit]').click()
  await first.waitForURL(url => url.pathname === '/')
  const restored = await openNoteEditor()
  await restored.getByText('Unsaved changes restored', {exact: false}).waitFor()
  assert.match(
    await restored.locator('#editor-content').textContent(),
    /My last edit\./
  )
  console.log('Passed: the same account recovered the note draft after expiry')
}

const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const engine = playwright[process.env.BROWSER ?? 'chromium']
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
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
    if (location.origin === 'null') return // the empty start page has no storage
    if (sessionStorage.getItem('stale-save-fixture-initialized')) return
    sessionStorage.setItem('stale-save-fixture-initialized', '1')
    localStorage.setItem(
      'grampsjs_auth_session',
      JSON.stringify({id: 'fixture', accessToken, refreshToken: accessToken})
    )
  }, token)
  const pageError = new Promise((resolve, reject) => {
    context.on('page', page => {
      page.on('pageerror', error => {
        reject(new Error(`${page.url()}: ${error.message}`, {cause: error}))
      })
    })
  })
  await Promise.race([pageError, runCases(context, origin)])
} finally {
  await context?.close()
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
}
