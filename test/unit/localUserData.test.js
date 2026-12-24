import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {
  addBookmark,
  claimLocalUserData,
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
  'grampsjs_map_group',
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
  Object.entries({...localStorage})
    .filter(([key]) => key !== 'grampsjs_kept_user_data')
    .map(([, value]) => value)
    .concat(Object.values({...sessionStorage}))
    .filter(value => /I0042|handle42/.test(value))

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('grampsjs_settings', '{"theme":"dark"}')
  signIn(member)
  leaveTraces()
  expect(traces()).toHaveLength(10)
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
  expect(traces()).toHaveLength(10)
  noteRole({...member, permissions: ['ViewPrivate', 'EditObject']})
  expect(traces()).toHaveLength(10)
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

const kept = () => localStorage.getItem('grampsjs_kept_user_data') ?? ''
const home = () =>
  JSON.parse(localStorage.getItem('grampsjs_settings_tree') ?? '{}').tree
    ?.homePerson

it('hides bookmarks, filters and home person at sign-out and returns them to the same user', async () => {
  await new Auth().signout()
  expect(traces()).toEqual([])
  expect(localStorage.getItem('bookmarks')).toBeNull()
  signIn(member)
  expect(getTreeBookmarks()).toEqual({people: ['handle42']})
  expect(localStorage.getItem('grampsjs_saved_filters')).toBe(
    '{"tree":"I0042"}'
  )
  expect(localStorage.getItem('grampsjs_map_group')).toBe('{"tree":"I0042"}')
  expect(home()).toBe('I0042')
  // Everything else stays cleared, and the stash is spent.
  expect(getRecentObjects()).toEqual([])
  expect(localStorage.getItem('chatMessages')).toBeNull()
  expect(kept()).toBe('')
})

it('never shows one user the items another user kept', async () => {
  await new Auth().signout()
  signIn({sub: 'second', permissions: ['ViewPrivate']})
  expect(traces()).toEqual([])
  expect(home()).toBeUndefined()
  expect(kept()).toContain('handle42')
  await new Auth().signout()
  signIn(member)
  expect(getTreeBookmarks()).toEqual({people: ['handle42']})
})

it('keeps a user’s items when another signs in without a sign-out', () => {
  signIn({sub: 'second', permissions: ['ViewPrivate']})
  expect(traces()).toEqual([])
  signIn(member)
  expect(getTreeBookmarks()).toEqual({people: ['handle42']})
})

it('drops a Guest’s items instead of keeping them', async () => {
  const guest = {sub: 'guest', permissions: []}
  signIn(guest)
  addBookmark('people', 'handle99')
  updateSettings({homePerson: 'I0099'}, true)
  await new Auth().signout()
  expect(kept()).not.toContain('handle99')
  expect(kept()).not.toContain('I0099')
  signIn(guest)
  expect(localStorage.getItem('bookmarks')).toBeNull()
  expect(home()).toBeUndefined()
})

it('gives un-keyed bookmarks to the user signed in when this version first loads', async () => {
  localStorage.removeItem('grampsjs_local_data_owner')
  claimLocalUserData(token(member))
  expect(getTreeBookmarks()).toEqual({people: ['handle42']})
  await new Auth().signout()
  signIn({sub: 'second', permissions: ['ViewPrivate']})
  expect(traces()).toEqual([])
  await new Auth().signout()
  signIn(member)
  expect(getTreeBookmarks()).toEqual({people: ['handle42']})
})

it('survives damaged storage', async () => {
  localStorage.setItem('bookmarks', '{not json')
  await new Auth().signout()
  signIn(member)
  expect(localStorage.getItem('bookmarks')).toBeNull()
  localStorage.setItem('grampsjs_kept_user_data', '{broken')
  await new Auth().signout()
  signIn(member)
  expect(() => getTreeBookmarks()).not.toThrow()
  localStorage.setItem(
    'grampsjs_kept_user_data',
    JSON.stringify({first: {bookmarks: '{bad', filters: 5, homePersons: []}})
  )
  signIn({sub: 'x', permissions: ['ViewPrivate']})
  signIn(member)
  expect(localStorage.getItem('bookmarks')).toBeNull()
})
