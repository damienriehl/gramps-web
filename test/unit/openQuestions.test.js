import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import '../../src/views/GrampsjsViewOpenQuestions.js'
import '../../src/components/GrampsjsMainMenu.js'
import {companionRequest} from '../../src/companionApi.js'
import {countSection, countPage, countRecord} from '../../src/pageCounts.js'
import {canOpenPage, isGuestPage, pageTitleParts} from '../../src/routing.js'
import {appState, mount, reply} from './companionFixtures.js'

const question = (id, fields = {}) => ({
  id,
  title: 'The farm ' + id,
  question: 'Who lived here?',
  people: [
    {name: 'Iris Vale', handle: 'iris', tree_id: 'I9'},
    {name: 'Oak Vale'},
  ],
  tree_said: '1910',
  book_says: '1911',
  shown_now: '1911',
  clues: ['weak', 'medium', 'strong', 'unverified'].map(strength => ({
    strength,
    text: 'Letter',
    link: strength === 'strong' ? 'https://example.test/book' : null,
  })),
  points_to: 'A move',
  would_settle: 'A deed',
  closed: false,
  ...fields,
})
const answer = {
  id: 5,
  author: 'Ash Vale',
  at: '2026-12-26T15:00:00Z',
  text: 'A letter from Iris',
}
const page = 'open-questions'
const base = '/companion/api/questions'
const route = (pageId = '') => ({page, pageId})
const token = claims => `fixture.${btoa(JSON.stringify(claims))}.fixture`
let rows, view, root, state, requests, answers

beforeEach(() => {
  rows = [question('orchard'), question('hill')]
  answers = []
  requests = []
  state = {
    ...appState,
    auth: {
      ...appState.auth,
      claims: {sub: 'ash', permissions: ['EditOwnUser', 'ViewPrivate']},
      getValidAccessToken: async () => token(state.auth.claims),
      session: {},
    },
    frontendConfig: {},
    path: route(),
  }
  vi.stubGlobal(
    'fetch',
    vi.fn((url, options) => {
      const path = url.slice(base.length)
      const body = options.body && JSON.parse(options.body)
      requests.push({path, body, method: options.method})
      if (path.startsWith('?'))
        return reply({questions: rows, total: rows.length, page: 1, size: 20})
      const [, id, action] = path.split('/')
      const found = rows.find(q => q.id === id)
      if (!found) return reply({}, 404)
      if (!action) return reply({question: found, answers})
      if (action === 'answers')
        return reply({
          answers: [
            ...answers,
            {...answer, id: 6, author: 'Briar', text: 'Another letter'},
          ],
        })
      if (action === 'answer') {
        const status = answers.length ? 200 : 201
        answers = [answer]
        return reply({answer}, status)
      }
      return reply({closed: action === 'close'})
    })
  )
})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
  localStorage.clear()
})

const select = selector => root.querySelector(selector)
const words = () => root.textContent.replace(/\s+/g, ' ').trim()
const wait = text => vi.waitFor(() => expect(words()).toContain(text))
const toggle = index => root.querySelectorAll('.toggle')[index]
const changeRoute = pageId => {
  view.appState = {...view.appState, path: route(pageId)}
}
async function show(id = '') {
  view = mount('grampsjs-view-open-questions', {
    active: true,
    appState: {...state, path: route(id)},
  })
  root = view.renderRoot
  view.addEventListener('nav', ({detail: {path, replace}}) => {
    window.history[replace ? 'replaceState' : 'pushState']({}, '', '/' + path)
    changeRoute(path.split('/')[1])
  })
  await view.updateComplete
}
function type(text) {
  const field = select('#answer')
  field.value = text
  field.dispatchEvent(new Event('input'))
}
function submit(form = select('form')) {
  form.dispatchEvent(new Event('submit', {cancelable: true}))
}

it.each([false, true])(
  'shows the menu to a member or editor (editor %s)',
  async canEdit => {
    state.permissions = {canViewPrivate: true, canEdit}
    const menu = mount('grampsjs-main-menu', {
      appState: {...state, path: route('hill')},
    })
    await menu.updateComplete
    const link = menu.renderRoot.querySelector('a[href="/open-questions"]')
    expect(link.getAttribute('aria-current')).toBe('page')
    expect(link.querySelector('grampsjs-icon')).toBeTruthy()
    expect(pageTitleParts(route('hill'))).toEqual([{title: 'Open questions'}])
  }
)

it('refuses a Guest before fetching the list or a shared question', async () => {
  state.permissions = {canViewPrivate: false}
  state.auth.claims.permissions = ['EditOwnUser']
  const menu = mount('grampsjs-main-menu', {appState: state})
  await menu.updateComplete
  expect(menu.renderRoot.querySelector('a[href="/open-questions"]')).toBeNull()
  expect(isGuestPage(page, 'orchard')).toBe(false)
  await show('orchard')
  expect(words()).toContain('No access')
  expect(fetch).not.toHaveBeenCalled()
})

it.each([{scope: 'reading'}, {limited_scope: false}, {permissions: []}])(
  'hides and refuses open questions with limited claims %j',
  async claims => {
    Object.assign(state.auth.claims, claims)
    const menu = mount('grampsjs-main-menu', {appState: state})
    await menu.updateComplete
    expect(
      menu.renderRoot.querySelector('a[href="/open-questions"]')
    ).toBeNull()
    expect(canOpenPage(state, page, 'orchard')).toBe(false)
    await show('orchard')
    expect(words()).toContain('No access')
    expect(fetch).not.toHaveBeenCalled()
  }
)

it.each([
  ['/questions/orchard', 'Guest', ['EditOwnUser']],
  ['/questions/orchard/answers', 'Member', ['EditOwnUser', 'ViewPrivate']],
])(
  'does not replay %s with a refreshed %s token',
  async (path, role, permissions) => {
    const before = token({
      ...state.auth.claims,
      permissions: [...state.auth.claims.permissions, 'EditObject'],
    })
    const after = token({...state.auth.claims, permissions})
    state.auth.getValidAccessToken = async force => (force ? after : before)
    fetch.mockResolvedValueOnce(await reply({}, 401))
    await expect(companionRequest(state.auth, path)).rejects.toMatchObject({
      status: 403,
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe(
      `Bearer ${before}`
    )
  }
)

it('does not fetch questions while the view is inactive', async () => {
  view = mount('grampsjs-view-open-questions', {
    appState: {...state, path: {page: 'bookmarks'}},
  })
  root = view.renderRoot
  await view.updateComplete
  expect(fetch).not.toHaveBeenCalled()
  changeRoute('')
  view.active = true
  await wait('The farm orchard')
  expect(requests.map(r => r.path)).toEqual(['?page=1&size=20'])
})

it('opens in place, replaces the open entry, and restores the list on Back', async () => {
  window.history.replaceState({}, '', '/open-questions')
  await show()
  await wait('The farm orchard')
  expect(requests.map(r => r.path)).toEqual(['?page=1&size=20'])
  expect(fetch.mock.calls[0][1].headers.Authorization).toBe(
    `Bearer ${token(state.auth.claims)}`
  )
  toggle(0).click()
  await wait('What do you know?')
  expect(window.location.pathname).toBe('/open-questions/orchard')
  expect(root.activeElement).toBe(toggle(0))
  type('A draft')
  toggle(1).click()
  await view.updateComplete
  await wait('What do you know?')
  expect(window.location.pathname).toBe('/open-questions/hill')
  expect(root.querySelectorAll('[aria-expanded=true]')).toHaveLength(1)
  expect(select('#answer').value).toBe('')
  window.history.back()
  await vi.waitFor(() =>
    expect(window.location.pathname).toBe('/open-questions')
  )
  changeRoute('')
  await view.updateComplete
  expect(select('#answer')).toBeNull()
  expect(root.activeElement).toBe(toggle(1))
  toggle(0).click()
  await wait('What do you know?')
  expect(select('#answer').value).toBe('A draft')
  toggle(0).click()
  await view.updateComplete
  expect(select('[aria-expanded=true]')).toBeNull()
})

it('renders plain text, safe links, strengths and named people on a shared URL', async () => {
  rows[0].question = '<b>Who?</b>'
  rows[0].clues[0].link = 'javascript:alert(1)'
  await show('orchard')
  await wait('What do you know?')
  expect(words()).toContain('<b>Who?</b>')
  expect(select('b')).toBeNull()
  expect(words()).toContain(
    'Our tree said 1910 The book says 1911 What the site shows now 1911'
  )
  expect(words()).toContain(
    'Weak clue Letter Medium clue Letter Strong clue Letter'
  )
  expect(words()).toContain('unverified Letter')
  expect(select('.people a').getAttribute('href')).toBe('/person/I9')
  expect(select('.people span').textContent).toBe('Oak Vale')
  expect(root.querySelectorAll('a')).toHaveLength(2)
  const link = select('li a')
  expect(link.target).toBe('_blank')
  expect(link.rel).toBe('noopener noreferrer')
  expect(words()).not.toContain('Close question')
  expect(requests.map(r => r.path)).toEqual(['?page=1&size=20', '/orchard'])
})

it('opens a shared question outside the current page and skips blank sections', async () => {
  const distant = question('distant', {
    tree_said: '',
    points_to: ' ',
    would_settle: '',
    clues: [],
  })
  await show()
  await wait('The farm hill')
  rows.push(distant)
  changeRoute('distant')
  await wait('The farm distant')
  expect(words()).not.toMatch(
    /Our tree said|What the clues suggest|What would settle it|Clues/
  )
  expect(words()).toContain('The book says')
  select('button').click()
  await wait('The farm hill')
})

it('sends once, clears only on success and deduplicates a repeated answer', async () => {
  await show('orchard')
  await wait('Send answer')
  expect(select('label').htmlFor).toBe('answer')
  expect(select('textarea').getAttribute('maxlength')).toBe('2000')
  type('x'.repeat(1800))
  await wait('1800 of 2000 characters')
  type('  ' + answer.text + '  ')
  submit()
  submit()
  await wait('Answer sent. An admin will read it.')
  expect(select('#answer').value).toBe('')
  expect(words()).toContain('Your answers')
  expect(words()).not.toContain('characters')
  expect(root.activeElement).toBe(select('[role=status]'))
  expect(requests.at(-1)).toEqual({
    path: '/orchard/answer',
    body: {text: answer.text},
    method: 'POST',
  })
  type(answer.text)
  await view.updateComplete
  submit()
  await wait('Answer sent.')
  expect(root.querySelectorAll('.answer')).toHaveLength(1)
  expect(requests.filter(r => r.method === 'POST')).toHaveLength(2)
})

it('keeps unsent text on failure and when leaving and returning to the page', async () => {
  await show('orchard')
  await wait('Send answer')
  type('Family notes')
  fetch.mockResolvedValueOnce(await reply({}, 500))
  submit()
  await wait('Could not reach the site')
  expect(root.activeElement).toBe(select('[role=alert]'))
  expect(select('#answer').value).toBe('Family notes')
  view.active = false
  await view.updateComplete
  expect(words()).toBe('')
  view.active = true
  await wait('Send answer')
  expect(select('#answer').value).toBe('Family notes')
})

it('shows only the unavailable message on 503', async () => {
  fetch.mockResolvedValueOnce(await reply({}, 503))
  await show()
  await wait('Open questions are not available right now.')
  expect(words()).toBe('Open questions are not available right now.')
})

it('leaves an answer visible and sendable when the service returns 503 during submission', async () => {
  await show('orchard')
  await wait('Send answer')
  type(answer.text)
  fetch.mockResolvedValueOnce(
    await reply({error: 'questions_unavailable'}, 503)
  )
  submit()
  await wait('Open questions are not available right now.')
  expect(select('#answer').value).toBe(answer.text)
  expect(select('button.send').disabled).toBe(false)
  submit()
  await wait('Answer sent.')
  expect(select('#answer').value).toBe('')
})

it('removes an unavailable question on 404 and leaves the other usable', async () => {
  await show()
  await wait('The farm hill')
  rows.shift()
  toggle(0).click()
  await wait('This question is no longer available.')
  expect(words()).not.toContain('The farm orchard')
  toggle(0).click()
  await wait('Send answer')
})

it('cancels late detail responses and clears drafts, answers and admin access on session change', async () => {
  state.permissions = {canEdit: true, canViewPrivate: true}
  state.auth.claims.permissions.push('EditObject')
  await show('orchard')
  await wait('Another letter')
  type('Private draft')
  let finish
  fetch.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      })
  )
  toggle(1).click()
  await vi.waitFor(() => expect(finish).toBeDefined())
  const signal = fetch.mock.calls.at(-1)[1].signal
  state.auth.session = {}
  state.auth.claims.permissions.pop()
  view.appState = {
    ...view.appState,
    permissions: {canViewPrivate: true},
    path: route('orchard'),
  }
  await wait('Send answer')
  expect(signal.aborted).toBe(true)
  finish(await reply({question: rows[1], answers: [answer]}))
  await view.updateComplete
  expect(select('#answer').value).toBe('')
  expect(words()).not.toMatch(
    /Another letter|Close question|A letter from Iris/
  )
})

it('lists counts and all answers, requires both closure fields and reopens in place', async () => {
  state.permissions = {canEdit: true, canViewPrivate: true}
  state.auth.claims.permissions.push('EditObject')
  rows[0].answer_count = 1
  rows[1].answer_count = 0
  await show('orchard')
  await wait('All answers')
  expect(words()).toContain('1 answer')
  expect(words()).toContain('0 answers')
  expect(words()).toContain('Another letter')
  expect(requests.at(-1).path).toBe('/orchard/answers')
  select('#close').click()
  await view.updateComplete
  const form = select('#outcome').form
  expect(select('#outcome').required).toBe(true)
  expect(select('#source').required).toBe(true)
  select('#outcome').value = '1911'
  submit(form)
  expect(requests).toHaveLength(3)
  select('#source').value = 'Deed'
  submit(form)
  await wait('Question closed.')
  expect(requests.at(-1)).toEqual({
    path: '/orchard/close',
    method: 'POST',
    body: {outcome: '1911', source: 'Deed'},
  })
  expect(words()).toContain('Closed questions The farm orchard')
  expect(select('#answer')).toBeNull()
  select('.detail button').click()
  await wait('Question reopened.')
  expect(requests.at(-1)).toEqual({
    path: '/orchard/reopen',
    method: 'POST',
    body: {},
  })
  expect(select('#answer')).toBeTruthy()
  expect(select('.closed')).toBeNull()
})

it('uses the shared pager and handles an empty list', async () => {
  fetch.mockResolvedValueOnce(
    await reply({questions: rows, total: 21, page: 1, size: 20})
  )
  await show()
  await wait('The farm hill')
  const pager = select('grampsjs-pagination')
  expect(pager.pages).toBe(2)
  pager.dispatchEvent(new CustomEvent('page:changed', {detail: {page: 2}}))
  await vi.waitFor(() => expect(requests.at(-1).path).toBe('?page=2&size=20'))
  rows = []
  view.appState = {...state, auth: {...state.auth}}
  await wait('No open questions right now.')
})

it('retries page one when a now-empty later page could not return to the first page', async () => {
  fetch.mockResolvedValueOnce(
    await reply({questions: rows, total: 21, page: 1, size: 20})
  )
  await show()
  await wait('The farm hill')
  fetch
    .mockResolvedValueOnce(
      await reply({questions: [], total: 2, page: 2, size: 20})
    )
    .mockResolvedValueOnce(await reply({}, 500))
  select('grampsjs-pagination').dispatchEvent(
    new CustomEvent('page:changed', {detail: {page: 2}})
  )
  await wait('Retry')
  expect(fetch.mock.calls.at(-1)[0]).toBe(base + '?page=1&size=20')
  select('#question-error + button').click()
  await wait('The farm hill')
  expect(requests.at(-1).path).toBe('?page=1&size=20')
})

it('sends no activity report and saves no page count for the list, an ID or Back', async () => {
  for (const id of ['', 'orchard', '']) {
    const current = {...state, path: route(id)}
    countSection(current, route(id ? '' : 'orchard'))
    countPage(current, 'person', id)
    countRecord(current, {gramps_id: id, handle: id})
  }
  await show('orchard')
  await wait('Send answer')
  expect(requests.map(r => r.path)).toEqual(['?page=1&size=20', '/orchard'])
  expect(localStorage.getItem('grampsjs_page_counts')).toBeNull()
})

it('backs off after a second read failure and retries the list on request', async () => {
  fetch.mockResolvedValueOnce(await reply({}, 500))
  fetch.mockResolvedValueOnce(await reply({}, 500))
  await show()
  await wait('Retry')
  select('button').click()
  await vi.waitFor(() => expect(select('button')?.disabled).toBe(true))
  expect(fetch).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(select('button').disabled).toBe(false), {
    timeout: 2500,
  })
  select('button').click()
  await wait('The farm orchard')
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('aborts a send on departure and discards the late reply without losing the draft', async () => {
  await show('orchard')
  await wait('Send answer')
  type('I kept a copy.')
  let finish
  fetch.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      })
  )
  submit()
  await vi.waitFor(() => expect(finish).toBeDefined())
  const signal = fetch.mock.calls.at(-1)[1].signal
  view.active = false
  await view.updateComplete
  expect(signal.aborted).toBe(true)
  finish(await reply({answer}))
  view.active = true
  await wait('Send answer')
  expect(select('#answer').value).toBe('I kept a copy.')
  expect(words()).not.toContain('Answer sent.')
})

it('keeps the draft through a conflict and refreshes the question before resubmission', async () => {
  await show('orchard')
  await wait('Send answer')
  type('The old deed')
  fetch.mockResolvedValueOnce(await reply({}, 409))
  submit()
  await wait('This question changed.')
  expect(select('#answer')).toBeNull()
  select('#question-error + button').click()
  await wait('Send answer')
  expect(select('#answer').value).toBe('The old deed')
  expect(requests.at(-1).path).toBe('/orchard')
})
