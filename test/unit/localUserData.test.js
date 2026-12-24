import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {
  addBookmark,
  Auth,
  getRecentObjects,
  getSettings,
  getTreeBookmarks,
  setRecentObjects,
  storeAuthSession,
  updateSettings,
} from '../../src/api.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import '../../src/views/GrampsjsViewRecent.js'
import {appState, mount} from './companionFixtures.js'

const token = claims => {
  const encode = value => btoa(JSON.stringify(value)).replace(/=/g, '')
  return `${encode({alg: 'none'})}.${encode({
    exp: 9999999999,
    tree: 'tree',
    ...claims,
  })}.sig`
}
const member = {sub: 'first', permissions: ['ViewPrivate']}
const RECENT = [{grampsId: 'I0042', className: 'person'}]
const KEYS = [
  'chatMessages',
  'chatMessageHistoryRaw',
  'chatTaskId',
  'grampsjs_editor_drafts',
  'grampsjs_map_viewport',
  'grampsjs_saved_filters',
]

const signIn = (claims, data = {}) =>
  storeAuthSession({
    access_token: token(claims),
    refresh_token: 'refresh',
    ...data,
  })

function leaveTraces() {
  setRecentObjects(RECENT)
  addBookmark('people', 'handle42')
  updateSettings({homePerson: 'I0042', columns: {people: ['name']}}, true)
  KEYS.forEach(key => localStorage.setItem(key, '{"tree":"I0042"}'))
}

const traces = () =>
  Object.values({...localStorage})
    .concat(Object.values({...sessionStorage}))
    .filter(value => /I0042|handle42/.test(value))

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('grampsjs_settings', '{"theme":"dark"}')
  signIn(member)
  leaveTraces()
  expect(traces()).toHaveLength(9)
})

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('forgets what a person looked at when they sign out', async () => {
  await new Auth().signout()
  expect(traces()).toEqual([])
  // Display settings hold no record and stay.
  expect(getSettings().theme).toBe('dark')
  expect(localStorage.getItem('grampsjs_settings_tree')).toContain('columns')
  // A page that is still open cannot write its list back.
  setRecentObjects(RECENT)
  expect(traces()).toEqual([])
})

it('keeps the data when the same person signs in again', () => {
  signIn(member)
  expect(getRecentObjects()).toEqual(RECENT)
  expect(getTreeBookmarks()).toEqual({people: ['handle42']})
})

it('forgets it when another person signs in without a sign-out', () => {
  signIn({sub: 'second', permissions: ['ViewPrivate']})
  expect(traces()).toEqual([])
})

it('forgets data of an unknown earlier owner at the next sign-in', () => {
  localStorage.removeItem('grampsjs_local_data_owner')
  signIn(member)
  expect(traces()).toEqual([])
})

it('forgets it when an open app becomes a Guest', () => {
  const app = {
    _guestKey: 'guest-key',
    _historyPoller: {start: vi.fn(), stop: vi.fn()},
    _loadIdentity: vi.fn(),
  }
  const noteRole = claims => {
    app.appState = {
      auth: {
        claims: {tree: 'tree', ...claims},
        accessToken: token(claims),
        saveRefreshedToken: vi.fn(),
      },
      permissions: {
        canViewPrivate: claims.permissions.includes('ViewPrivate'),
      },
    }
    GrampsJs.prototype._noteRole.call(app)
  }
  noteRole(member)
  expect(traces()).toHaveLength(9)
  noteRole({...member, permissions: ['ViewPrivate', 'EditObject']})
  expect(traces()).toHaveLength(9)
  noteRole({...member, permissions: []})
  expect(traces()).toEqual([])
})

it('empties an open history page', async () => {
  const page = mount('grampsjs-view-recent', {
    appState: {...appState, apiGet: async () => ({data: []})},
  })
  await page.updateComplete
  expect(page._data).toEqual(RECENT)
  await new Auth().signout()
  expect(page._data).toEqual([])
})
