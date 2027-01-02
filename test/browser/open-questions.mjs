// Build dist first. This fixture serves the real app and invented API locally.
// node test/browser/open-questions.mjs [/tmp/open-questions-shots] [360|390|1280] [light|dark]
// node test/browser/open-questions.mjs fixtures
import assert from 'node:assert/strict'
import {mkdir, readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = resolve(process.env.DIST ?? 'dist')
const [folder = '/tmp/open-questions-shots', widthArg, themeArg] =
  process.argv.slice(2)
const widths = widthArg ? [Number(widthArg)] : [360, 390, 1280]
const themes = themeArg ? [themeArg] : ['light', 'dark']

const pagePath = '/open-questions'
const questionApi = '/companion/api/questions'
const apiVersion = '3.27.0'
const tree = 'invented-tree'
const person = {
  handle: 'rowan-finch',
  gramps_id: 'I1',
  media_list: [],
  extended: {media: []},
}
const guestPermissions = ['EditOwnUser']
const memberPermissions = [...guestPermissions, 'ViewPrivate']
const adminPermissions = [
  ...memberPermissions,
  'AddObject',
  'EditObject',
  'DeleteObject',
  'EditNameGroup',
  'EditCustomFilter',
  'AddUser',
  'DeleteUser',
  'EditOtherUser',
  'EditUserRole',
  'ViewOtherUser',
  'ImportFile',
  'ManageBackups',
  'TriggerReindex',
  'EditTree',
  'RepairTree',
  'UpgradeSchema',
  'EditTreeMinRoleAI',
  'BatchDeleteObjects',
  'AddOtherTreeUser',
  'ViewOtherTreeUser',
  'EditOtherTreeUser',
  'EditOtherTreeUserRole',
  'EditUserTree',
  'MakeAdmin',
  'DeleteOtherTreeUser',
  'ViewSettings',
  'EditSettings',
  'ViewOtherTree',
  'EditOtherTree',
  'EditTreeQuota',
  'AddTree',
  'DisableTree',
]
const accounts = {
  linked: {role: 1, handle: person.handle, permissions: memberPermissions},
  unlinked: {role: 1, handle: null, permissions: memberPermissions},
  admin: {role: 5, handle: person.handle, permissions: adminPermissions},
  guest: {role: 0, handle: null, permissions: guestPermissions},
}
const cases = {
  'member-linked': 'linked',
  'member-unlinked': 'unlinked',
  admin: 'admin',
  guest: 'guest',
  empty: 'linked',
  'failed-request': 'linked',
  'list-not-found': 'linked',
  'list-unavailable': 'linked',
  'answer-sent': 'linked',
  'answer-failed-kept': 'linked',
  'answer-timeout': 'linked',
  'answer-closed-while-typing': 'linked',
  'answer-limit': 'linked',
  'hidden-on-back': 'linked',
  'draft-reload': 'linked',
}
export const issue = sub =>
  `fixture.${Buffer.from(
    JSON.stringify({
      sub,
      tree,
      exp: 9999999999,
      permissions: accounts[sub].permissions,
    })
  ).toString('base64url')}.fixture`
const metadata = {
  gramps_webapi: {version: apiVersion},
  database: {schema: '21.0.0', actual_schema: '21', name: 'Finches'},
  locale: {language: 'en'},
  search: {building: false},
  object_counts: {people: 2, families: 1, events: 0},
}
const question = {
  id: 'orchard',
  title: 'The orchard house',
  question: 'When did the Finches move?',
  people: [
    {name: 'Rowan Finch', handle: person.handle, tree_id: 'I1', book_id: null},
  ],
  tree_said: '1910',
  book_says: '1911',
  shown_now: '1911',
  points_to: 'A move after harvest',
  would_settle: 'A dated lease',
  clues: [{strength: 'strong', text: 'A note about the harvest', link: null}],
  status: 'uncertain',
  closed: false,
}
const note = 'I have the lease.'
const reviewerAnswer = {
  id: 1,
  author: 'Wren Finch',
  text: 'There is a note about the harvest.',
  at: '2026-12-26T15:00:00Z',
}
const savedAnswer = {
  ...reviewerAnswer,
  id: 2,
  author: 'Rowan Finch',
  text: note,
}
const linkedPersonQuery = `?handles=${person.handle}&keys=handle,gramps_id,media_list,extended&extend=media_list`
const rule = (name, value) => JSON.stringify({rules: [{name, values: [value]}]})
const menuRules = {
  '/api/sources/': [rule('HasTag', 'Blog'), rule('HasTag', 'ToDo')],
  '/api/people/': [rule('HasAssociationType', 'DNA')],
}
const response = (data, status = 200) => ({data, status})

export function fixture(name, currentPath) {
  const sub = cases[name]
  return {
    name,
    sub,
    account: accounts[sub],
    currentPath,
    calls: [],
    unexpected: [],
    closed: false,
    submitted: false,
    listFailure: {'failed-request': 500, 'list-unavailable': 503}[name],
  }
}

export function apiResponse(state, url, method, authorization, body) {
  const {pathname, search, searchParams: params} = url
  const {role, handle} = state.account
  const admin = role === 5
  const guest = role === 0
  const currentPath = state.currentPath()
  const request = `${method} ${pathname}${search}`
  const matchedToken = authorization === `Bearer ${issue(state.sub)}`
  const unexpected = () => {
    state.unexpected.push(`${request} on ${currentPath}`)
    return response({error: 'Unexpected fixture request'}, 404)
  }
  if (
    request === 'GET /api/oidc/config/' ||
    request === 'GET /api/register/config/'
  ) {
    return response({enabled: false})
  }
  if (
    request === 'POST /api/token/refresh/' &&
    authorization === `Bearer ${issue(state.sub)}`
  ) {
    return response({access_token: issue(state.sub)})
  }
  if (!matchedToken) return unexpected()

  switch (request) {
    case 'GET /api/metadata/':
      return response(metadata)
    case 'GET /api/users/-/':
      return response({name: state.sub, role, person_handle: handle})
    case 'GET /api/trees/-/config':
      return response({})
    case 'GET /api/users/-/reading/':
      return response({mode: 'off'})
    case 'GET /companion/api/me':
      if (guest) return unexpected()
      return response({
        user_id: state.sub,
        username: state.sub,
        role,
        person_handle: handle,
        verified_link: Boolean(handle),
        introduction: null,
        undo: null,
      })
    case 'GET /companion/api/me/identity':
      return response({
        required: !guest && !admin && !handle,
        verified_link: Boolean(handle),
        claim: null,
        report: null,
        candidates: [],
        confirmed: !guest,
        person_confirmed: Boolean(handle),
        ...(!guest && {declined: null, undo: null}),
      })
    case 'GET /companion/api/me/identity/anchors':
      return guest && currentPath === '/'
        ? response({anchors: [], branches: []})
        : unexpected()
    default:
      break
  }
  if (request === 'GET /companion/api/photos/hidden' && !guest) {
    return response({handles: [], checksums: [], managed: []})
  }
  if (request === 'GET /api/tasks/?include_state=true' && !guest)
    return response([])
  if (
    request === `POST /api/translations/en?v=${apiVersion}` &&
    Array.isArray(body?.strings)
  ) {
    return response(
      body.strings.map(original => ({original, translation: original}))
    )
  }
  if (request === `GET /api/people/${linkedPersonQuery}` && handle)
    return response([person])
  if (admin && method === 'GET') {
    if (
      pathname === '/api/transactions/history/' &&
      [
        '?page=1&pagesize=1&sort=-id',
        '?page=1&pagesize=20&sort=-id&after_id=0',
      ].includes(search)
    ) {
      return response([])
    }
    if (
      params.size === 4 &&
      params.get('keys') === 'handle' &&
      params.get('page') === '1' &&
      params.get('pagesize') === '1' &&
      menuRules[pathname]?.includes(params.get('rules'))
    )
      return response([])
  }

  if (!pathname.startsWith(questionApi)) return unexpected()
  state.calls.push({request, body, currentPath})
  if (
    guest ||
    (currentPath !== pagePath && currentPath !== pagePath + '/orchard')
  ) {
    return unexpected()
  }
  const detail = {...question, closed: state.closed}
  switch (request) {
    case `GET ${questionApi}?page=1&size=20`: {
      if (state.name === 'list-not-found') return response({}, 404)
      if (state.listFailure) {
        const status = state.listFailure
        state.listFailure = null
        return response({}, status)
      }
      const questions =
        state.name === 'empty' || state.hidden || (state.closed && !admin)
          ? []
          : [admin ? {...detail, answer_count: 1} : detail]
      return response({questions, page: 1, size: 20, total: questions.length})
    }
    case `GET ${questionApi}/orchard`:
      if (currentPath !== pagePath + '/orchard') return unexpected()
      if (state.hidden || (state.closed && !admin)) return response({}, 404)
      return response({
        question: detail,
        answers: state.submitted ? [savedAnswer] : [],
      })
    case `GET ${questionApi}/orchard/answers`:
      return admin && currentPath === pagePath + '/orchard'
        ? response({answers: [reviewerAnswer]})
        : unexpected()
    case `POST ${questionApi}/orchard/answer`:
      if (
        admin ||
        currentPath !== pagePath + '/orchard' ||
        body?.text !== note
      ) {
        return unexpected()
      }
      if (state.closed) return response({}, 404)
      if (state.name === 'answer-limit')
        return response({error: 'answer_limit'}, 409)
      if (state.name === 'answer-failed-kept') {
        return response(
          {error: 'questions_unavailable', message: 'Questions unavailable'},
          503
        )
      }
      const submitted = state.submitted
      state.submitted = true
      if (state.name === 'answer-timeout' && !submitted) {
        state.onAnswer?.()
        return null
      }
      return response({answer: savedAnswer}, submitted ? 200 : 201)
    case `POST ${questionApi}/orchard/close`:
      if (
        !admin ||
        currentPath !== pagePath + '/orchard' ||
        body?.outcome !== '1911' ||
        body?.source !== 'Lease'
      )
        return unexpected()
      state.closed = true
      return response({closed: true})
    case `POST ${questionApi}/orchard/reopen`:
      if (
        !admin ||
        currentPath !== pagePath + '/orchard' ||
        !body ||
        Object.keys(body).length
      )
        return unexpected()
      state.closed = false
      return response({closed: false})
    default:
      return unexpected()
  }
}

const mime = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
let active
const server = createServer(async (req, res) => {
  const state = active
  const url = new URL(req.url, 'http://localhost')
  const {pathname} = url
  try {
    if (/^\/(api|companion\/api)\//.test(pathname)) {
      let raw = ''
      for await (const chunk of req) raw += chunk
      const body = raw ? JSON.parse(raw) : undefined
      const result = apiResponse(
        state,
        url,
        req.method,
        req.headers.authorization,
        body
      )
      if (!result) return
      const {status, data} = result
      res
        .writeHead(status, {
          'Content-Type': 'application/json',
          'X-Total-Count': String(data.length ?? 1),
          'Cache-Control': 'no-store',
        })
        .end(JSON.stringify(data))
      return
    }
    const file = extname(pathname)
      ? resolve(root, '.' + pathname)
      : join(root, 'index.html')
    const content =
      file.startsWith(root + sep) && (await readFile(file).catch(() => null))
    if (!content) {
      res.writeHead(404).end()
      return
    }
    res
      .writeHead(200, {
        'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
      })
      .end(content)
  } catch (error) {
    if (req.aborted) return
    state.unexpected.push(`${req.method} ${pathname}: ${error.message}`)
    res.writeHead(500).end()
  }
})

async function scenario(browser, origin, width, colorScheme, name) {
  const context = await browser.newContext({
    baseURL: origin,
    viewport: {width, height: width === 1280 ? 900 : 820},
    colorScheme,
    hasTouch: true,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  const errors = []
  let page
  let state
  let captured = false
  const screenshot = async () => {
    await page.screenshot({
      path: join(folder, `${width}-${colorScheme}-${name}.png`),
    })
    captured = true
  }
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort()
    )
    const sub = cases[name]
    await context.addInitScript(
      ({sub, token, tree}) => {
        localStorage.setItem(
          'grampsjs_auth_session',
          JSON.stringify({
            id: 'open-questions-fixture',
            accessToken: token,
            refreshToken: token,
          })
        )
        localStorage.setItem(
          'grampsjs_settings',
          JSON.stringify({lang: 'en', theme: 'system'})
        )
        // This unlinked Member has already seen the identity prompt.
        if (sub === 'unlinked') {
          localStorage.setItem(
            `grampsjs:identity:${JSON.stringify([tree, sub])}`,
            'seen'
          )
        }
      },
      {sub, token: issue(sub), tree}
    )
    page = await context.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', error => errors.push(error.message))
    state = fixture(name, () => new URL(page.url()).pathname)
    active = state

    const direct = [
      'guest',
      'admin',
      'answer-sent',
      'answer-failed-kept',
      'answer-timeout',
    ].includes(name)
    await page.goto(
      name === 'member-linked'
        ? '/bookmarks'
        : pagePath + (direct ? '/orchard' : '')
    )
    await page.waitForFunction(
      expected => {
        const {linkedPerson, identity, photoStatus} =
          document.querySelector('gramps-js')?.appState ?? {}
        return (
          linkedPerson !== undefined &&
          (linkedPerson?.handle ?? null) === expected.handle &&
          identity != null &&
          (expected.guest || photoStatus === 'ready')
        )
      },
      {handle: state.account.handle, guest: name === 'guest'}
    )
    assert.equal(
      await page.locator('html').getAttribute('data-theme'),
      colorScheme
    )

    const drawer = page.locator('grampsjs-nav-drawer')
    const menuLink = drawer.locator('a[href="/open-questions"]')
    const view = page.locator('grampsjs-view-open-questions')
    if (name === 'guest') {
      await page.waitForURL(url => url.pathname === '/')
      await page
        .getByRole('heading', {name: 'Welcome to the family tree'})
        .waitFor()
      assert.equal(await menuLink.count(), 0)
      assert.deepEqual(state.calls, [])
      await screenshot()
      return
    }
    if (name === 'member-linked') {
      assert.deepEqual(state.calls, [])
      if ((await drawer.getAttribute('mode')) === 'modal') {
        await page
          .locator('grampsjs-app-bar')
          .getByRole('button', {name: 'Menu', exact: true})
          .tap()
      }
      await menuLink.tap()
      await page.waitForURL(url => url.pathname === pagePath)
    }
    const retry = view.getByRole('button', {name: 'Retry', exact: true})
    if (name === 'empty') {
      await view.getByText('No open questions right now.').waitFor()
      assert.equal(await view.locator('article').count(), 0)
    } else if (
      ['failed-request', 'list-not-found', 'list-unavailable'].includes(name)
    ) {
      await view
        .getByRole('alert')
        .filter({
          hasText:
            name === 'failed-request'
              ? 'Could not reach the site.'
              : 'Open questions are not available right now.',
        })
        .waitFor()
      await screenshot()
      if (name === 'list-not-found') {
        assert.equal(await retry.count(), 0)
        assert.equal(state.calls.length, 1)
      } else {
        await retry.tap()
        await view.getByRole('button', {name: question.title}).waitFor()
        assert.equal(state.calls.length, 2)
      }
    } else {
      await view
        .getByRole('heading', {name: 'Open questions', exact: true})
        .waitFor()
      const row = view.getByRole('button', {name: question.title})
      await row.waitFor()
      if (!direct) {
        assert.equal(state.calls.length, 1)
        await row.tap()
        await page.waitForURL(url => url.pathname === pagePath + '/orchard')
      }
      const field = view.getByLabel('What do you know?')
      await field.waitFor()
      const press = label =>
        view.getByRole('button', {name: label, exact: true}).tap()
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width
      )
      const sides = view.locator('.comparison > div')
      const first = await sides.nth(0).boundingBox()
      const second = await sides.nth(1).boundingBox()
      assert(first && second)
      assert(width === 1280 ? second.y === first.y : second.y > first.y)

      if (name === 'admin') {
        await view
          .getByRole('heading', {name: 'All answers', exact: true})
          .waitFor()
        await view.getByText(reviewerAnswer.text, {exact: true}).waitFor()
        await press('Close question')
        await view.getByLabel('Outcome').fill('1911')
        await view.getByLabel('Source', {exact: true}).fill('Lease')
        await press('Close question')
        await view.getByText('Question closed.', {exact: true}).waitFor()
        await press('Reopen question')
        await view.getByText('Question reopened.', {exact: true}).waitFor()
      } else {
        assert.equal(
          await view.getByRole('button', {name: 'Close question'}).count(),
          0
        )
        assert(!state.calls.some(call => call.request.endsWith('/answers')))
        if (name === 'member-linked') {
          await field.fill(note)
          await page.goBack()
          await field.waitFor({state: 'hidden'})
          await page.goForward()
          await field.waitFor()
          assert.equal(await field.inputValue(), note)
        } else if (name === 'draft-reload') {
          await field.fill(note)
          await page.reload()
          await field.waitFor()
          assert.equal(await field.inputValue(), note)
          await screenshot()
          await page.getByRole('button', {name: 'Settings'}).tap()
          await page.getByRole('menuitem', {name: 'Log out'}).tap()
          await field.waitFor({state: 'hidden'})
          await page.waitForFunction(
            () => !localStorage.getItem('grampsjs_auth_session')
          )
          // The fixture signs the same invented account in on the next load.
          await page.goto(pagePath + '/orchard')
          await field.waitFor()
          assert.equal(await field.inputValue(), '')
        } else if (name === 'hidden-on-back') {
          state.hidden = true
          await page.goBack()
          await view.getByText('No open questions right now.').waitFor()
          assert.equal(await row.count(), 0)
          assert.deepEqual(
            state.calls
              .filter(call => call.currentPath === pagePath)
              .map(call => call.request),
            Array(2).fill(`GET ${questionApi}?page=1&size=20`)
          )
        } else if (name === 'answer-timeout') {
          await page.clock.install()
          await field.fill(note)
          const received = new Promise((resolve, reject) => {
            const deadline = AbortSignal.timeout(7000)
            deadline.addEventListener('abort', () => reject(deadline.reason), {
              once: true,
            })
            state.onAnswer = resolve
          })
          await Promise.all([press('Send answer'), received])
          await page.clock.fastForward(30000)
          await view
            .getByRole('alert')
            .filter({
              hasText:
                'Your answer may have been sent. It is safe to send it again.',
            })
            .waitFor()
          assert.equal(await field.inputValue(), note)
          assert(await field.isEditable())
          await screenshot()
          await press('Send answer')
          await view.getByText('Answer sent. An admin will read it.').waitFor()
          assert.equal(await view.getByText(note, {exact: true}).count(), 1)
          assert.equal(await field.inputValue(), '')
          assert.deepEqual(state.calls.at(-1).body, {text: note})
        } else if (name === 'answer-closed-while-typing') {
          await field.fill(note)
          state.closed = true
          await press('Send answer')
          await view
            .getByRole('alert')
            .filter({hasText: 'This question is no longer available.'})
            .waitFor()
          await view
            .getByText('You can copy your text.', {exact: true})
            .waitFor()
          assert.equal(await field.inputValue(), note)
          assert(await field.isEnabled())
          assert.equal(await field.isEditable(), false)
          assert.equal(
            await field.evaluate(el => {
              el.select()
              return el.value.slice(el.selectionStart, el.selectionEnd)
            }),
            note
          )
          assert.equal(
            await view.getByRole('button', {name: 'Send answer'}).count(),
            0
          )
          assert.deepEqual(state.calls.at(-1).body, {text: note})
          await screenshot()
          await press('Back to open questions')
          await field.waitFor({state: 'hidden'})
          await view.getByText('No open questions right now.').waitFor()
        } else if (name.startsWith('answer-')) {
          await field.fill(note)
          await press('Send answer')
          if (name === 'answer-sent') {
            await view
              .getByText('Answer sent. An admin will read it.')
              .waitFor()
            await view.getByText(note, {exact: true}).waitFor()
            assert.equal(await field.inputValue(), '')
          } else {
            await view
              .getByRole('alert')
              .filter({
                hasText:
                  name === 'answer-limit'
                    ? 'You have already sent many answers to this question.'
                    : 'Open questions are not available right now.',
              })
              .waitFor()
            assert.equal(await field.inputValue(), note)
            assert(await field.isEditable())
            assert(
              await view.getByRole('button', {name: 'Send answer'}).isEnabled()
            )
          }
          assert.deepEqual(state.calls.at(-1).body, {text: note})
        }
      }
    }
    assert.equal(await menuLink.getAttribute('aria-current'), 'page')
    if (!captured) await screenshot()
  } catch (error) {
    errors.push(error.message)
    if (page && !captured) {
      try {
        await screenshot()
      } catch (screenshotError) {
        errors.push(screenshotError.message)
      }
    }
  } finally {
    await context.close()
    assert.deepEqual(
      {errors, unexpected: state?.unexpected ?? []},
      {errors: [], unexpected: []}
    )
  }
}

function checkFixtures() {
  let currentPath = '/bookmarks'
  const state = fixture('admin', () => currentPath)
  const call = (path, method = 'GET', body, selected = state) =>
    apiResponse(
      selected,
      new URL(path, 'http://fixture.invalid'),
      method,
      `Bearer ${issue(selected.sub)}`,
      body
    )
  const expect = (path, data, options = {}) =>
    assert.deepEqual(
      call(path, options.method, options.body, options.state),
      response(data, options.status)
    )

  expect('/api/metadata/', metadata)
  expect('/api/users/-/', {
    name: 'admin',
    role: 5,
    person_handle: person.handle,
  })
  expect('/api/trees/-/config', {})
  expect('/api/users/-/reading/', {mode: 'off'})
  expect(
    '/api/token/refresh/',
    {access_token: issue('admin')},
    {method: 'POST'}
  )
  expect('/api/tasks/?include_state=true', [])
  expect('/api/transactions/history/?page=1&pagesize=1&sort=-id', [])
  expect(
    '/api/transactions/history/?page=1&pagesize=20&sort=-id&after_id=0',
    []
  )
  expect('/api/people/' + linkedPersonQuery, [person])
  expect(
    `/api/translations/en?v=${apiVersion}`,
    [{original: 'Tree', translation: 'Tree'}],
    {
      method: 'POST',
      body: {strings: ['Tree']},
    }
  )
  expect('/companion/api/photos/hidden', {
    handles: [],
    checksums: [],
    managed: [],
  })
  assert.equal(call('/companion/api/me').data.verified_link, true)
  const unlinked = fixture('member-unlinked', () => currentPath)
  assert.equal(
    call('/companion/api/me/identity', 'GET', undefined, unlinked).data
      .required,
    true
  )
  for (const [path, rules] of Object.entries(menuRules)) {
    for (const rule of rules) {
      expect(
        path +
          '?' +
          new URLSearchParams({
            rules: rule,
            keys: 'handle',
            page: '1',
            pagesize: '1',
          }),
        []
      )
    }
  }
  const guest = fixture('guest', () => currentPath)
  assert.equal(
    call('/companion/api/me/identity', 'GET', undefined, guest).data
      .verified_link,
    false
  )
  assert.equal(
    call('/companion/api/me/identity/anchors', 'GET', undefined, guest).status,
    404
  )
  currentPath = '/'
  expect(
    '/companion/api/me/identity/anchors',
    {anchors: [], branches: []},
    {state: guest}
  )
  const listing = questionApi + '?page=1&size=20'
  assert.equal(call(listing).status, 404)
  currentPath = pagePath
  assert.equal(call(listing, 'GET', undefined, guest).status, 404)
  assert.equal(call(listing).data.questions[0].answer_count, 1)
  assert.equal(
    call(listing, 'GET', undefined, unlinked).data.questions[0].answer_count,
    undefined
  )
  expect(
    listing,
    {questions: [], page: 1, size: 20, total: 0},
    {
      state: fixture('empty', () => currentPath),
    }
  )
  const failed = fixture('failed-request', () => currentPath)
  assert.equal(call(listing, 'GET', undefined, failed).status, 500)
  assert.equal(call(listing, 'GET', undefined, failed).status, 200)
  const missing = fixture('list-not-found', () => currentPath)
  assert.equal(call(listing, 'GET', undefined, missing).status, 404)
  const unavailable = fixture('list-unavailable', () => currentPath)
  assert.equal(call(listing, 'GET', undefined, unavailable).status, 503)
  assert.equal(call(listing, 'GET', undefined, unavailable).status, 200)
  const hidden = fixture('hidden-on-back', () => currentPath)
  assert.equal(call(listing, 'GET', undefined, hidden).data.total, 1)
  hidden.hidden = true
  assert.equal(call(listing, 'GET', undefined, hidden).data.total, 0)
  assert.equal(call(questionApi + '/orchard').status, 404)
  assert.equal(call('/api/people/').status, 404)

  currentPath = pagePath + '/orchard'
  expect(questionApi + '/orchard', {question, answers: []})
  expect(questionApi + '/orchard/answers', {answers: [reviewerAnswer]})
  expect(
    questionApi + '/orchard/close',
    {closed: true},
    {
      method: 'POST',
      body: {outcome: '1911', source: 'Lease'},
    }
  )
  assert.equal(call(questionApi + '/orchard').data.question.closed, true)
  expect(
    questionApi + '/orchard/reopen',
    {closed: false},
    {method: 'POST', body: {}}
  )
  const sent = fixture('answer-sent', () => currentPath)
  expect(
    questionApi + '/orchard/answer',
    {answer: savedAnswer},
    {
      method: 'POST',
      body: {text: note},
      state: sent,
      status: 201,
    }
  )
  expect(
    questionApi + '/orchard',
    {question, answers: [savedAnswer]},
    {state: sent}
  )
  const refused = fixture('answer-failed-kept', () => currentPath)
  assert.equal(
    call(questionApi + '/orchard/answer', 'POST', {text: note}, refused).status,
    503
  )
  expect(questionApi + '/orchard', {question, answers: []}, {state: refused})
  const closed = fixture('answer-closed-while-typing', () => currentPath)
  assert.equal(
    call(questionApi + '/orchard', 'GET', undefined, closed).status,
    200
  )
  closed.closed = true
  assert.equal(
    call(questionApi + '/orchard/answer', 'POST', {text: note}, closed).status,
    404
  )
  assert.equal(
    call(questionApi + '/orchard', 'GET', undefined, closed).status,
    404
  )
  const limited = fixture('answer-limit', () => currentPath)
  expect(
    questionApi + '/orchard/answer',
    {error: 'answer_limit'},
    {method: 'POST', body: {text: note}, state: limited, status: 409}
  )
  expect(questionApi + '/orchard', {question, answers: []}, {state: limited})
  const timedOut = fixture('answer-timeout', () => currentPath)
  assert.equal(
    call(questionApi + '/orchard/answer', 'POST', {text: note}, timedOut),
    null
  )
  expect(
    questionApi + '/orchard/answer',
    {answer: savedAnswer},
    {
      method: 'POST',
      body: {text: note},
      state: timedOut,
    }
  )
  assert.equal(state.unexpected.length, 3)
  assert.equal(guest.unexpected.length, 2)
  console.log(
    'Open questions fixture startup, authorization and response checks passed'
  )
}

async function runBrowser() {
  const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
  await mkdir(folder, {recursive: true})
  await new Promise((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  let browser
  let passed = 0
  const total = widths.length * themes.length * Object.keys(cases).length
  try {
    browser = await chromium.launch()
    for (const width of widths) {
      for (const theme of themes) {
        for (const name of Object.keys(cases)) {
          const label = `open-questions ${width}px ${theme} ${name}`
          try {
            await scenario(browser, origin, width, theme, name)
            console.log(`${label} passed`)
            passed += 1
          } catch (error) {
            console.error(
              `${label} failed — ${error.message.replace(/\s+/g, ' ')}`
            )
          }
        }
      }
    }
  } finally {
    try {
      await browser?.close()
    } finally {
      await new Promise((resolveClose, reject) => {
        server.close(error => (error ? reject(error) : resolveClose()))
      })
    }
  }
  console.log(`open-questions ${passed}/${total} passed`)
  if (passed !== total) process.exitCode = 1
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  assert(
    widths.every(width => [360, 390, 1280].includes(width)),
    'Use width 360, 390, or 1280'
  )
  assert(
    themes.every(theme => ['light', 'dark'].includes(theme)),
    'Use theme light or dark'
  )
  if (folder === 'fixtures') checkFixtures()
  else await runBrowser()
}
