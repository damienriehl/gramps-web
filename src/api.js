import {jwtDecode} from 'jwt-decode'

import {combineAbortSignals} from './abortSignals.js'
import {fireEvent, makeHandle, normalizeRect} from './util.js'

export const __APIHOST__ = 'http://localhost:5555'

const AUTH_SESSION_KEY = 'grampsjs_auth_session'
const LEGACY_AUTH_KEYS = [
  'access_token',
  'access_token_expires',
  'refresh_token',
  'id_token',
]
let tabAuth = null

function readAuthSession() {
  const stored = localStorage.getItem(AUTH_SESSION_KEY)
  if (stored !== null) {
    try {
      return JSON.parse(stored) ?? {}
    } catch {
      return {}
    }
  }
  // Existing installations can continue using their saved login. The next
  // sign-in publishes the single-record format.
  return {
    accessToken: localStorage.getItem('access_token'),
    refreshToken: localStorage.getItem('refresh_token'),
    idToken: localStorage.getItem('id_token'),
  }
}

export function tokenClaims(token) {
  try {
    return jwtDecode(token) ?? {}
  } catch {
    return {}
  }
}

function sessionIdentity({id, accessToken, refreshToken}) {
  // Use the per-login ID for a new record and the refresh token for an
  // existing legacy login. Bind either representation to the JWT subject.
  return JSON.stringify([
    id ?? refreshToken ?? null,
    tokenClaims(accessToken).sub ?? null,
    Boolean(accessToken),
  ])
}

function clearLegacyAuth() {
  LEGACY_AUTH_KEYS.forEach(key => localStorage.removeItem(key))
}

function clearAuthSession() {
  clearLegacyAuth()
  localStorage.removeItem(AUTH_SESSION_KEY)
}

export function isAuthStorageEvent(event) {
  return (
    (!event.storageArea || event.storageArea === localStorage) &&
    (event.key === null ||
      event.key === AUTH_SESSION_KEY ||
      LEGACY_AUTH_KEYS.includes(event.key))
  )
}

// What one person leaves behind while using the tree: record IDs, names in
// searches and drafts, and conversations. The next person on a shared device,
// or the same person as a Guest, must not find it.
const LOCAL_DATA_KEYS = [
  'recentObjects',
  'bookmarks',
  'chatMessages',
  'chatMessageHistoryRaw',
  'chatTaskId',
  'grampsjs_editor_drafts',
  'grampsjs_map_viewport',
  'grampsjs_map_group',
  'grampsjs_saved_filters',
]
const LOCAL_DATA_OWNER_KEY = 'grampsjs_local_data_owner'
// Bookmarks, saved filters, the home person and the choice of whose places the
// map shows live only in this browser, so a relative who signs out gets them
// back at the next sign-in. They wait here, under the account's ID, and no
// other account ever reads them.
const KEPT_DATA_KEY = 'grampsjs_kept_user_data'
const SETTINGS_TREE_KEY = 'grampsjs_settings_tree'
const MAP_GROUP_KEY = 'grampsjs_map_group'

function userKey(claims) {
  const key = claims?.sub ?? claims?.username
  return typeof key === 'string' && key ? key : null
}

function isGuestClaims(claims) {
  return !(
    Array.isArray(claims?.permissions) &&
    claims.permissions.includes('ViewPrivate')
  )
}

function readJson(key) {
  try {
    const data = JSON.parse(localStorage.getItem(key))
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  } catch {
    return {}
  }
}

function writeKept(kept) {
  if (Object.keys(kept).length) {
    localStorage.setItem(KEPT_DATA_KEY, JSON.stringify(kept))
  } else {
    localStorage.removeItem(KEPT_DATA_KEY)
  }
}

function setKept(user, entry) {
  const kept = readJson(KEPT_DATA_KEY)
  if (entry) kept[user] = entry
  else delete kept[user]
  writeKept(kept)
}

// Put one account's bookmarks, saved filters and home persons aside.
// A Guest's items are dropped, not kept.
function keepLocalUserData(claims) {
  const user = userKey(claims)
  if (!user) return
  const bookmarks = localStorage.getItem('bookmarks')
  const filters = localStorage.getItem('grampsjs_saved_filters')
  const mapGroup = localStorage.getItem(MAP_GROUP_KEY)
  const homePersons = {}
  Object.entries(readJson(SETTINGS_TREE_KEY)).forEach(([tree, value]) => {
    if (value?.homePerson) homePersons[tree] = value.homePerson
  })
  const empty =
    !bookmarks && !filters && !mapGroup && !Object.keys(homePersons).length
  setKept(
    user,
    isGuestClaims(claims) || empty
      ? null
      : {bookmarks, filters, mapGroup, homePersons}
  )
}

function restoreLocalUserData(claims) {
  const user = userKey(claims)
  if (!user || isGuestClaims(claims)) return
  const entry = readJson(KEPT_DATA_KEY)[user]
  if (!entry || typeof entry !== 'object') return
  setKept(user, null)
  ;[
    ['bookmarks', entry.bookmarks],
    ['grampsjs_saved_filters', entry.filters],
    [MAP_GROUP_KEY, entry.mapGroup],
  ].forEach(([key, value]) => {
    if (typeof value !== 'string') return
    try {
      JSON.parse(value)
      localStorage.setItem(key, value)
    } catch {
      // Damaged: leave it out.
    }
  })
  const homePersons = entry.homePersons
  if (homePersons && typeof homePersons === 'object') {
    const settings = readJson(SETTINGS_TREE_KEY)
    Object.entries(homePersons).forEach(([tree, id]) => {
      if (typeof id !== 'string') return
      settings[tree] = {...(settings[tree] ?? {}), homePerson: id}
    })
    localStorage.setItem(SETTINGS_TREE_KEY, JSON.stringify(settings))
  }
}

// `keepFor` holds the claims of the account that leaves; its bookmarks, saved
// filters and home person come back when it signs in again.
export function clearLocalUserData(keepFor = null) {
  if (keepFor) keepLocalUserData(keepFor)
  LOCAL_DATA_KEYS.forEach(key => localStorage.removeItem(key))
  localStorage.removeItem(LOCAL_DATA_OWNER_KEY)
  // The home person sits among display settings, which may stay.
  try {
    const settings = JSON.parse(localStorage.getItem(SETTINGS_TREE_KEY))
    Object.values(settings ?? {}).forEach(tree => delete tree.homePerson)
    if (settings) {
      localStorage.setItem(SETTINGS_TREE_KEY, JSON.stringify(settings))
    }
  } catch {
    localStorage.removeItem(SETTINGS_TREE_KEY)
  }
  fireEvent(window, 'local-data:cleared')
}

// Keep the local data only for the account and the view of the tree that it
// belongs to. A session that began before owners were recorded keeps its data
// (and so adopts un-keyed bookmarks); a new sign-in does not, but gets back
// what this account set aside at its last sign-out.
export function claimLocalUserData(accessToken, {signIn = false} = {}) {
  const claims = tokenClaims(accessToken)
  const user = userKey(claims)
  if (!user) return
  const seesPrivate = !isGuestClaims(claims)
  const owner = JSON.stringify([user, seesPrivate])
  const previous = localStorage.getItem(LOCAL_DATA_OWNER_KEY)
  if (previous === owner) return
  if (previous !== null || signIn) {
    let before = null
    try {
      const [prevUser, prevPrivate] = JSON.parse(previous)
      // A role that changed may hide records, so only a new account keeps.
      if (prevPrivate === true && prevUser !== user) {
        before = {sub: prevUser, permissions: ['ViewPrivate']}
      }
    } catch {
      // An unreadable owner keeps nothing.
    }
    clearLocalUserData(before)
  }
  localStorage.setItem(LOCAL_DATA_OWNER_KEY, owner)
  restoreLocalUserData(claims)
}

export function storeAuthSession(data) {
  claimLocalUserData(data.access_token, {signIn: true})
  localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({
      id: makeHandle(),
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? null,
      idToken: data.id_token ?? null,
    })
  )
  clearLegacyAuth()
  tabAuth?.invalidate()
  clearMediaCaches()
}

export function doLogout(detail) {
  clearAuthSession()
  localStorage.removeItem('grampsjs_editor_drafts')
  tabAuth?.invalidate()
  fireEvent(window, 'user:loggedout', detail)
}

// A saved login on this device, including one another tab just stored.
export function hasSavedSession() {
  const {accessToken, refreshToken} = readAuthSession()
  return Boolean(accessToken || refreshToken)
}

export function getSessionAccessToken() {
  return tabAuth ? tabAuth.accessToken : readAuthSession().accessToken ?? null
}

export function captureTabSession() {
  const auth = tabAuth
  const session = auth?.session
  return {
    signal: session?.signal,
    check: () => auth?.assertSession(session),
    isCurrent: () => auth?.isSessionCurrent(session) ?? true,
  }
}

export function getTreeId() {
  return tokenClaims(getSessionAccessToken()).tree
}

export function getTreeFromToken(token) {
  try {
    const claims = jwtDecode(token) || {}
    return claims.tree
  } catch {
    return null
  }
}

// Raised when the shared token has moved to a different tree than the one
// this tab pinned. Distinct from an auth failure: callers swallow those and
// let the backend answer, but a mismatch must abort the request.
export class TreeMismatchError extends Error {
  constructor() {
    super('The family tree was changed in another tab')
    this.name = 'TreeMismatchError'
  }
}

export class SessionExpiredError extends Error {
  constructor() {
    super('Please sign in again.')
    this.name = 'SessionExpiredError'
  }
}

// True when a tab pinned to `tabTreeId` holds a token for a different tree.
// Only called with a tree id read from a token that was actually obtained,
// so a missing `currentTreeId` means a treeless token, not a failed refresh.
export function isTreeMismatch(tabTreeId, currentTreeId) {
  return Boolean(tabTreeId) && tabTreeId !== currentTreeId
}

// Thumbnail and tile cache keys contain object handles, which are only unique
// within a tree, so these caches must be emptied whenever the tree changes.
export function clearMediaCaches() {
  const container = navigator.serviceWorker
  if (!container) return
  const message = {type: 'CLEAR_MEDIA_CACHES'}
  if (container.controller) {
    // Synchronous, so the message survives a caller that navigates next.
    container.controller.postMessage(message)
    return
  }
  // A hard reload leaves the page uncontrolled while the caches are still
  // populated. Callers in that state do not navigate, so the lookup is safe.
  container.getRegistration().then(reg => reg?.active?.postMessage(message))
}

export function getPermissions() {
  const accessToken = getSessionAccessToken()
  if (!accessToken || accessToken === '1') {
    return []
  }
  try {
    const claims = jwtDecode(accessToken) || {}
    return Array.isArray(claims.permissions) ? claims.permissions : []
  } catch (e) {
    return []
  }
}

// grampsjs_settings are tree-independent settings
// grampsjs_settings_tree are tree-dependendent settings
// this function returns all of them without distinguishing
export function getSettings() {
  try {
    const settingString = localStorage.getItem('grampsjs_settings')
    const settings = JSON.parse(settingString) || {}
    const settingStringTree = localStorage.getItem('grampsjs_settings_tree')
    const treeId = getTreeId() || 'unknown'
    const settingsTree = JSON.parse(settingStringTree)?.[treeId] || {}
    return {...settings, ...settingsTree}
  } catch (e) {
    return {}
  }
}

// update the settings; if `tree` is true, update the tree-dependent settings
// otherwise the tree-independent ones
export function updateSettings(settings, tree = false) {
  const key = tree ? 'grampsjs_settings_tree' : 'grampsjs_settings'
  const settingString = localStorage.getItem(key)
  const parsedSettings = JSON.parse(settingString) || {}
  const treeId = getTreeId() || 'unknown'
  const existingSettings = tree ? parsedSettings?.[treeId] : parsedSettings
  const finalSettings = {...existingSettings, ...settings}
  const data = tree
    ? {...parsedSettings, [treeId]: finalSettings}
    : finalSettings
  localStorage.setItem(key, JSON.stringify(data))
  fireEvent(window, 'settings:changed')
}

export function getMapViewport() {
  try {
    const treeId = getTreeId() || 'unknown'
    const {lat, lng, zoom} =
      JSON.parse(localStorage.getItem('grampsjs_map_viewport'))?.[treeId] ?? {}
    if (
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      typeof zoom === 'number'
    ) {
      return {lat, lng, zoom}
    }
  } catch (_) {
    // ignore
  }
  return null
}

export function saveMapViewport(lat, lng, zoom) {
  try {
    const treeId = getTreeId() || 'unknown'
    const existing =
      JSON.parse(localStorage.getItem('grampsjs_map_viewport')) ?? {}
    existing[treeId] = {lat, lng, zoom}
    localStorage.setItem('grampsjs_map_viewport', JSON.stringify(existing))
  } catch (_) {
    // ignore
  }
}

// Whose places the map shows, as {kind, person, scope}, per tree. Null
// until the user chooses.
export function getMapGroup() {
  const group = readJson(MAP_GROUP_KEY)[getTreeId() || 'unknown']
  return typeof group?.kind === 'string' ? group : null
}

export function saveMapGroup(group) {
  localStorage.setItem(
    MAP_GROUP_KEY,
    JSON.stringify({
      ...readJson(MAP_GROUP_KEY),
      [getTreeId() || 'unknown']: group,
    })
  )
}

// Map style ('base' or 'ohm'), hidden overlay handles and overlay opacity
// by handle of the map view, per tree.
export function getMapLayerSettings() {
  try {
    const treeId = getTreeId() || 'unknown'
    const settings = JSON.parse(localStorage.getItem('grampsjs_map_layers'))?.[
      treeId
    ]
    if (
      typeof settings?.style === 'string' &&
      Array.isArray(settings?.hiddenOverlays)
    ) {
      const {overlayOpacity} = settings
      return {
        ...settings,
        // settings saved before opacity have no overlay opacity
        overlayOpacity:
          overlayOpacity && typeof overlayOpacity === 'object'
            ? overlayOpacity
            : {},
      }
    }
  } catch (_) {
    // ignore
  }
  return null
}

export function saveMapLayerSettings({
  style,
  hiddenOverlays,
  overlayOpacity = {},
}) {
  try {
    const treeId = getTreeId() || 'unknown'
    const existing =
      JSON.parse(localStorage.getItem('grampsjs_map_layers')) ?? {}
    existing[treeId] = {style, hiddenOverlays, overlayOpacity}
    localStorage.setItem('grampsjs_map_layers', JSON.stringify(existing))
  } catch (_) {
    // ignore
  }
}

export const TREE_CONFIG_APP_TITLE = 'frontend.appTitle'

const DEFAULT_SITE_NAME = 'Family tree'

// The name the server puts into the start page (its SITE_NAME setting)
export function getSiteName() {
  return (
    document
      .querySelector('meta[name="application-name"]')
      ?.getAttribute('content')
      ?.trim() || DEFAULT_SITE_NAME
  )
}

// The name the app shows for the tree: the app title set for it, else the name
// of the site. The name of its database is a technical one and never shown.
export function getTreeName(appState) {
  return (
    appState?.treeConfig?.[TREE_CONFIG_APP_TITLE]?.trim() ||
    appState?.frontendConfig?.appTitle?.trim() ||
    getSiteName()
  )
}
export const TREE_CONFIG_PRIMARY_COLOR = 'frontend.primaryColor'
export const TREE_CONFIG_SECONDARY_COLOR = 'frontend.secondaryColor'
export const TREE_CONFIG_HOME_PAGE_NOTE = 'frontend.homePageNote'
export const TREE_CONFIG_HOME_PAGE_IMAGE = 'frontend.homePageImage'
// the plugins installed in the tree, [{mirror, id, sha, sha256, key, ...}]
export const TREE_CONFIG_PLUGINS = 'frontend.plugins'
// the plugin views shown in the main menu, ['<key>/<view>']
export const TREE_CONFIG_PLUGIN_MENU = 'frontend.pluginMenu'

export function getTreeConfig() {
  try {
    const treeId = getTreeId() ?? 'unknown'
    const data = JSON.parse(localStorage.getItem('grampsjs_tree_config')) ?? {}
    return data[treeId] ?? {}
  } catch (e) {
    return {}
  }
}

export function setTreeConfig(config) {
  try {
    const treeId = getTreeId() ?? 'unknown'
    const all = JSON.parse(localStorage.getItem('grampsjs_tree_config')) ?? {}
    all[treeId] = config
    localStorage.setItem('grampsjs_tree_config', JSON.stringify(all))
  } catch (e) {
    // ignore
  }
}

export function getRecentObjects() {
  try {
    const string = localStorage.getItem('recentObjects')
    const data = JSON.parse(string)
    if (Array.isArray(data)) {
      return data
    }
    const tree = getTreeId()
    if (tree) {
      return data[tree]
    }
    return []
  } catch (e) {
    return []
  }
}

export function setRecentObjects(data) {
  // A page that is still open after sign-out must not write its list back.
  if (!getSessionAccessToken()) return
  const tree = getTreeId()
  const objectData = tree ? {[tree]: data} : data
  const stringData = JSON.stringify(objectData)
  localStorage.setItem('recentObjects', stringData)
}

export function getChatHistory() {
  try {
    const string = localStorage.getItem('chatMessages')
    const data = JSON.parse(string)
    const tree = getTreeId()
    if (tree) {
      return data[tree]
    }
    return []
  } catch (e) {
    return []
  }
}

export function setChatHistory(data) {
  const tree = getTreeId()
  if (!tree) {
    return
  }
  const stringDataAll = localStorage.getItem('chatMessages')
  const objectDataAll = JSON.parse(stringDataAll)
  const objectDataNew = {[tree]: data}
  const objectData = {...objectDataAll, ...objectDataNew}
  const stringData = JSON.stringify(objectData)
  localStorage.setItem('chatMessages', stringData)
}

export function getChatTaskId() {
  try {
    const tree = getTreeId()
    if (!tree) {
      return null
    }
    const string = localStorage.getItem('chatTaskId')
    const data = JSON.parse(string)
    return data?.[tree] ?? null
  } catch (e) {
    return null
  }
}

export function setChatTaskId(taskId, onlyIfEquals = undefined) {
  const tree = getTreeId()
  if (!tree) {
    return
  }
  if (taskId === null) {
    try {
      const string = localStorage.getItem('chatTaskId')
      const data = JSON.parse(string) ?? {}
      if (onlyIfEquals !== undefined && data[tree] !== onlyIfEquals) {
        return
      }
      delete data[tree]
      localStorage.setItem('chatTaskId', JSON.stringify(data))
    } catch (e) {
      // ignore
    }
    return
  }
  try {
    const string = localStorage.getItem('chatTaskId')
    const data = {...(JSON.parse(string) ?? {}), [tree]: taskId}
    localStorage.setItem('chatTaskId', JSON.stringify(data))
  } catch (e) {
    // ignore
  }
}

export function getChatMessageHistoryRaw() {
  try {
    const tree = getTreeId()
    if (!tree) {
      return null
    }
    const string = localStorage.getItem('chatMessageHistoryRaw')
    const data = JSON.parse(string)
    return data?.[tree] ?? null
  } catch (e) {
    return null
  }
}

export function setChatMessageHistoryRaw(blob, onlyIfEquals = undefined) {
  const tree = getTreeId()
  if (!tree) {
    return
  }
  if (blob === null) {
    try {
      const string = localStorage.getItem('chatMessageHistoryRaw')
      const data = JSON.parse(string) ?? {}
      if (onlyIfEquals !== undefined && data[tree] !== onlyIfEquals) {
        return
      }
      delete data[tree]
      localStorage.setItem('chatMessageHistoryRaw', JSON.stringify(data))
    } catch (e) {
      // ignore
    }
    return
  }
  try {
    const string = localStorage.getItem('chatMessageHistoryRaw')
    const data = {...(JSON.parse(string) ?? {}), [tree]: blob}
    localStorage.setItem('chatMessageHistoryRaw', JSON.stringify(data))
  } catch (e) {
    // ignore
  }
}

// Editor draft management
const DRAFT_EXPIRY_DAYS = 7

// `base` is the text the draft was started from
export function saveDraft(key, data, base, previous) {
  const owner = userKey(tokenClaims(getSessionAccessToken()))
  const tree = getTreeId()
  if (!tree || !key) {
    return
  }
  try {
    const stringDataAll = localStorage.getItem('grampsjs_editor_drafts')
    const objectDataAll = stringDataAll ? JSON.parse(stringDataAll) : {}
    const treeDrafts = objectDataAll[tree] || {}

    treeDrafts[key] = {
      data,
      base,
      previous,
      owner,
      timestamp: Date.now(),
    }

    objectDataAll[tree] = treeDrafts
    localStorage.setItem(
      'grampsjs_editor_drafts',
      JSON.stringify(objectDataAll)
    )
  } catch (e) {
    // Silently fail if localStorage is full or unavailable
    console.warn('Failed to save draft:', e)
  }
}

export function getDraft(key) {
  const tree = getTreeId()
  if (!tree || !key) {
    return null
  }
  try {
    const stringDataAll = localStorage.getItem('grampsjs_editor_drafts')
    if (!stringDataAll) {
      return null
    }
    const objectDataAll = JSON.parse(stringDataAll)
    const treeDrafts = objectDataAll[tree] || {}
    const draft = treeDrafts[key]

    const owner = userKey(tokenClaims(getSessionAccessToken()))
    if (!draft || (draft.owner !== undefined && draft.owner !== owner)) {
      return null
    }

    // Check if draft is expired
    const ageInDays = (Date.now() - draft.timestamp) / (1000 * 60 * 60 * 24)
    if (ageInDays > DRAFT_EXPIRY_DAYS) {
      // Clean up expired draft
      delete treeDrafts[key]
      objectDataAll[tree] = treeDrafts
      localStorage.setItem(
        'grampsjs_editor_drafts',
        JSON.stringify(objectDataAll)
      )
      return null
    }

    return draft
  } catch (e) {
    return null
  }
}

export function clearDraft(key) {
  const tree = getTreeId()
  if (!tree || !key) {
    return
  }
  try {
    const stringDataAll = localStorage.getItem('grampsjs_editor_drafts')
    if (!stringDataAll) {
      return
    }
    const objectDataAll = JSON.parse(stringDataAll)
    const treeDrafts = objectDataAll[tree] || {}

    if (treeDrafts[key]) {
      delete treeDrafts[key]
      objectDataAll[tree] = treeDrafts
      localStorage.setItem(
        'grampsjs_editor_drafts',
        JSON.stringify(objectDataAll)
      )
    }
  } catch (e) {
    // Silently fail
  }
}

export function clearDraftsWithPrefix(prefix) {
  const tree = getTreeId()
  if (!tree || !prefix) {
    return
  }
  try {
    const stringDataAll = localStorage.getItem('grampsjs_editor_drafts')
    if (!stringDataAll) {
      return
    }
    const objectDataAll = JSON.parse(stringDataAll)
    const treeDrafts = objectDataAll[tree] || {}

    // Delete all keys that start with the prefix
    const keysToDelete = []
    Object.keys(treeDrafts).forEach(key => {
      if (key.startsWith(prefix)) {
        keysToDelete.push(key)
      }
    })

    if (keysToDelete.length > 0) {
      keysToDelete.forEach(key => {
        delete treeDrafts[key]
      })
      objectDataAll[tree] = treeDrafts
      localStorage.setItem(
        'grampsjs_editor_drafts',
        JSON.stringify(objectDataAll)
      )
    }
  } catch (e) {
    // Silently fail
  }
}

export function cleanOldDrafts() {
  try {
    const stringDataAll = localStorage.getItem('grampsjs_editor_drafts')
    if (!stringDataAll) {
      return
    }
    const objectDataAll = JSON.parse(stringDataAll)
    const cutoffTime = Date.now() - DRAFT_EXPIRY_DAYS * 24 * 60 * 60 * 1000

    // Clean all trees
    Object.keys(objectDataAll).forEach(treeId => {
      const treeDrafts = objectDataAll[treeId] || {}
      Object.keys(treeDrafts).forEach(key => {
        if (treeDrafts[key].timestamp < cutoffTime) {
          delete treeDrafts[key]
        }
      })
      objectDataAll[treeId] = treeDrafts
    })

    localStorage.setItem(
      'grampsjs_editor_drafts',
      JSON.stringify(objectDataAll)
    )
  } catch (e) {
    // Silently fail
  }
}

export async function apiResetPassword(identifier, lang = '') {
  try {
    const resp = await fetch(
      `${__APIHOST__}/api/users/-/password/reset/request/`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(lang ? {identifier, lang} : {identifier}),
      }
    )
    if (resp.status === 201 || resp.status === 202) {
      return {}
    }
    let resJson
    try {
      resJson = await resp.json()
    } catch (error) {
      resJson = {}
    }
    if (resp.status === 404) {
      throw new Error('User not found or user has no e-mail address.')
    }
    if (resp.status === 500) {
      throw new Error(
        'The server encountered an error while trying to send the e-mail.'
      )
    }
    throw new Error(
      resJson?.error?.message || resp.statusText || `Error ${resp.status}`
    )
  } catch (error) {
    return {error: error.message}
  }
}

export async function apiGetOIDCConfig() {
  try {
    const resp = await fetch(`${__APIHOST__}/api/oidc/config/`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    })
    if (!resp.ok) {
      let resJson
      try {
        resJson = await resp.json()
      } catch {
        resJson = {}
      }
      throw new Error(
        resJson?.error?.message || resp.statusText || `Error ${resp.status}`
      )
    }
    return await resp.json()
  } catch (error) {
    return {error: error.message}
  }
}

// Whether new accounts can be registered, in `tree` if given. Resolves to
// null when the server does not say, e.g. a backend without this endpoint.
export async function apiGetRegistrationEnabled(tree = '') {
  try {
    const query = tree ? `?${new URLSearchParams({tree})}` : ''
    const resp = await fetch(`${__APIHOST__}/api/register/config/${query}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    })
    if (!resp.ok) {
      return null
    }
    const {enabled} = await resp.json()
    return typeof enabled === 'boolean' ? enabled : null
  } catch {
    return null
  }
}

// `tree` names the tree a new account is created in; multi-tree servers
// need it for identities that are not linked to an account yet.
export async function apiOIDCLogin(providerId, tree = '') {
  try {
    if (!providerId) {
      throw new Error('Provider ID is required')
    }
    const params = new URLSearchParams({provider: providerId})
    if (tree) {
      params.append('tree', tree)
    }
    window.location.href = `${__APIHOST__}/api/oidc/login/?${params}`
    return {success: true}
  } catch (error) {
    return {error: error.message}
  }
}

export async function apiGetOIDCLogoutUrl(
  providerId,
  idToken,
  postLogoutRedirectUri
) {
  try {
    if (!providerId) {
      throw new Error('Provider ID is required')
    }
    const params = new URLSearchParams({provider: providerId})
    if (idToken) {
      params.append('id_token', idToken)
    }
    if (postLogoutRedirectUri) {
      params.append('post_logout_redirect_uri', postLogoutRedirectUri)
    }
    const resp = await fetch(
      `${__APIHOST__}/api/oidc/logout/?${params.toString()}`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
      }
    )
    let resJson
    try {
      resJson = await resp.json()
    } catch (error) {
      resJson = {}
    }
    if (!resp.ok) {
      throw new Error(
        resJson?.error?.message || resp.statusText || `Error ${resp.status}`
      )
    }
    return resJson
  } catch (error) {
    return {error: error.message, logout_url: null}
  }
}

// The registration endpoint accepts one request per second
export const REGISTER_RETRY_DELAY_MS = 1100

async function postRegistration(username, payload) {
  const resp = await fetch(`${__APIHOST__}/api/users/${username}/register/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })
  let resJson
  try {
    resJson = await resp.json()
  } catch (error) {
    resJson = {}
  }
  return {resp, resJson}
}

// The confirmation e-mail is in the language `locale`. API versions before
// 3.27.0 refuse the field, so the registration is then sent again without it.
export async function apiRegisterUser(
  username,
  password,
  email,
  fullname,
  tree,
  locale = ''
) {
  try {
    let payload = {password, email, full_name: fullname}
    payload = tree ? {...payload, tree} : payload
    let {resp, resJson} = await postRegistration(
      username,
      locale ? {...payload, locale} : payload
    )
    if (resp.status === 422 && resJson?.error?.messages?.json?.locale) {
      await new Promise(resolve => {
        setTimeout(resolve, REGISTER_RETRY_DELAY_MS)
      })
      ;({resp, resJson} = await postRegistration(username, payload))
    }
    if (resp.status === 409) {
      throw new Error('Username or e-mail already taken.')
    }
    if (resp.status !== 201) {
      throw new Error(
        resJson?.error?.message || resp.statusText || `Error ${resp.status}`
      )
    }
    return {}
  } catch (error) {
    return {error: error.message}
  }
}

export async function apiGetTokens(username, password, auth, options = {}) {
  const requestAuth = auth ?? tabAuth
  const session = requestAuth?.session
  const {signal, cleanup} = combineAbortSignals(session?.signal, options.signal)
  const identity = sessionIdentity(readAuthSession())
  const checkSession = () => {
    requestAuth?.assertSession(session)
    if (identity !== sessionIdentity(readAuthSession())) {
      throw new SessionExpiredError()
    }
  }
  try {
    checkSession()
    const resp = await retryRateLimited(
      () => {
        checkSession()
        return fetch(`${__APIHOST__}/api/token/`, {
          method: 'POST',
          signal,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({username, password}),
        })
      },
      {signal, onRetry: options.onRetry}
    )
    checkSession()
    if (resp.status !== 200) {
      let resJson
      try {
        resJson = await resp.json()
      } catch {
        resJson = {}
      }
      checkSession()
      if (resp.status === 401 || resp.status === 403) {
        const error = 'Wrong username or password'
        const errorType = resJson?.error?.type
        // The API names either state only after it has verified the password.
        if (
          resp.status === 403 &&
          ['ambiguous_credentials', 'account_disabled'].includes(errorType)
        ) {
          return {error, errorType}
        }
        return {error}
      }
      throw new Error(
        resJson?.error?.message || resp.statusText || `Error ${resp.status}`
      )
    }
    const data = await resp.json()
    checkSession()
    signal?.throwIfAborted()
    if (data.access_token === undefined) {
      return {error: 'Access token missing in response'}
    }
    if (data.refresh_token === undefined) {
      return {error: 'Refresh token missing in response'}
    }
    if (auth) auth.replaceSession(data, session)
    else storeAuthSession(data)
    return {}
  } catch (error) {
    try {
      checkSession()
    } catch (sessionError) {
      return {error: sessionError.message}
    }
    if (error instanceof RateLimitError) {
      return {error: error.message, errorType: 'rate_limited'}
    }
    return {error: error.message}
  } finally {
    cleanup?.()
  }
}

// Creates the first tree for a user whose token has no `tree` claim yet,
// assigns it via the one-time `PUT /users/-/` onboarding write, and
// refreshes the access token so it picks up the new claim.
// db:changed is suppressed for the intermediate calls: firing it before the
// token refresh completes would send <gramps-js> back into the "no tree"
// state via its own db:changed handler, even though this is about to succeed.
export async function createFirstTree(appState, name) {
  const res = await appState.apiPost('/api/trees/', {name}, {dbChanged: false})
  if ('error' in res) return res
  const treeId = res.data?.id
  if (!treeId) {
    return {error: 'Tree creation did not return an id'}
  }
  const res2 = await appState.apiPut(
    '/api/users/-/',
    {tree: treeId},
    {dbChanged: false}
  )
  if ('error' in res2) return res2
  await appState.refreshTokenIfNeeded(true)
  return {}
}

export function getExporterUrl(id, options) {
  const jwt = getSessionAccessToken()
  const queryParam = new URLSearchParams(options).toString()
  return `${__APIHOST__}/api/exporters/${id}/file?jwt=${jwt}&${queryParam}`
}

export function getExporterDownloadUrl(url) {
  const jwt = getSessionAccessToken()
  return `${__APIHOST__}${url}?jwt=${jwt}`
}

/**
 * Whether a task result URL points to a finished export or media archive,
 * the files the UI offers to download with the access token.
 */
export function isExportDownloadUrl(url) {
  return (
    typeof url === 'string' &&
    (url.startsWith('/api/exporters/') || url.startsWith('/api/media/archive/'))
  )
}

/**
 * Downloads an export file through `anchor`, an `<a>` in the caller's
 * template. The URL carries the access token, so the token is refreshed
 * first.
 */
export async function downloadExportFile(appState, anchor, url, fileName) {
  const {auth} = appState
  const session = auth?.session
  await appState.refreshTokenIfNeeded()
  auth?.assertSession?.(session)
  anchor.href = getExporterDownloadUrl(url)
  anchor.download = fileName
  anchor.click()
}

export function getTileUrl(handle, checksum = null) {
  const jwt = getSessionAccessToken()
  const base = `${__APIHOST__}/api/media/${handle}/tile/{z}/{x}/{y}`
  if (jwt === null) {
    return checksum ? `${base}?checksum=${checksum}` : base
  }
  return `${base}?jwt=${jwt}${_checksumParam(checksum)}`
}

export function getMediaUrl(handle, download = false) {
  const jwt = getSessionAccessToken()
  if (jwt === null) {
    const url = `${__APIHOST__}/api/media/${handle}/file`
    return download ? `${url}?download=1` : url
  }
  const url = `${__APIHOST__}/api/media/${handle}/file?jwt=${jwt}`
  return download ? `${url}&download=1` : url
}

function _isNormalizedRect(rect) {
  if (!Array.isArray(rect) || rect.length !== 4) {
    return false
  }
  const [x1, y1, x2, y2] = rect
  const values = [x1, y1, x2, y2]
  if (values.some(value => !Number.isInteger(value))) {
    return false
  }
  if (values.some(value => value < 0 || value > 100)) {
    return false
  }
  return x1 < x2 && y1 < y2
}

function _getRectForUrl(rect) {
  return _isNormalizedRect(rect) ? rect : normalizeRect(rect)
}

export function getMediaUrlCropped(handle, rect) {
  const normalizedRect = _getRectForUrl(rect)
  if (!normalizedRect) {
    return getMediaUrl(handle)
  }
  const jwt = getSessionAccessToken()
  const [x1, y1, x2, y2] = normalizedRect
  if (jwt === null) {
    return `${__APIHOST__}/api/media/${handle}/cropped/${x1}/${y1}/${x2}/${y2}`
  }
  return `${__APIHOST__}/api/media/${handle}/cropped/${x1}/${y1}/${x2}/${y2}?jwt=${jwt}`
}

function _checksumParam(checksum) {
  return checksum ? `&checksum=${checksum}` : ''
}

export function getThumbnailUrl(handle, size, square = false, checksum = null) {
  const jwt = getSessionAccessToken()
  const cs = _checksumParam(checksum)
  if (jwt === null) {
    return `${__APIHOST__}/api/media/${handle}/thumbnail/${size}?square=${square}${cs}`
  }
  return `${__APIHOST__}/api/media/${handle}/thumbnail/${size}?jwt=${jwt}&square=${square}${cs}`
}

export function getThumbnailUrlCropped(
  handle,
  rect,
  size,
  square = false,
  checksum = null
) {
  const normalizedRect = _getRectForUrl(rect)
  if (!normalizedRect) {
    return getThumbnailUrl(handle, size, square, checksum)
  }
  const jwt = getSessionAccessToken()
  const cs = _checksumParam(checksum)
  const [x1, y1, x2, y2] = normalizedRect
  if (jwt === null) {
    return `${__APIHOST__}/api/media/${handle}/cropped/${x1}/${y1}/${x2}/${y2}/thumbnail/${size}?square=${square}${cs}`
  }
  return `${__APIHOST__}/api/media/${handle}/cropped/${x1}/${y1}/${x2}/${y2}/thumbnail/${size}?jwt=${jwt}&square=${square}${cs}`
}

export async function queryNominatim(
  q,
  {lang = 'en', limit = 10, signal} = {}
) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
    q
  )}&format=jsonv2&limit=${limit}&accept-language=${lang}`
  try {
    const resp = await fetch(url, {
      headers: {Accept: 'application/json'},
      signal,
    })
    if (!resp.ok) {
      return {error: resp.statusText, status: resp.status}
    }
    return {data: await resp.json()}
  } catch (error) {
    if (error.name === 'AbortError') throw error
    return {error: error.message}
  }
}

export function getTreeBookmarks() {
  try {
    const string = localStorage.getItem('bookmarks')
    const data = JSON.parse(string)
    const tree = getTreeId()
    if (tree) {
      return data[tree]
    }
    return {}
  } catch (e) {
    return {}
  }
}

export function getAllBookmarks() {
  try {
    const string = localStorage.getItem('bookmarks')
    const data = JSON.parse(string) ?? {}
    return data
  } catch (e) {
    return {}
  }
}

export function hasBookmark(endpoint, handle) {
  const data = getTreeBookmarks()
  return !!data?.[endpoint]?.includes(handle)
}

export function addBookmark(endpoint, handle) {
  const tree = getTreeId()
  const data = getAllBookmarks()
  if (!Object.hasOwn(data, tree)) {
    data[tree] = {[endpoint]: [handle]}
  } else if (!Object.hasOwn(data[tree], endpoint)) {
    data[tree] = {...data[tree], [endpoint]: [handle]}
  } else {
    data[tree][endpoint] = [
      ...data[tree][endpoint].filter(h => h !== handle),
      handle,
    ]
  }
  const stringData = JSON.stringify(data)
  localStorage.setItem('bookmarks', stringData)
}

export function deleteBookmark(endpoint, handle) {
  const tree = getTreeId()
  const data = getAllBookmarks()
  if (data?.[tree]?.[endpoint]) {
    data[tree][endpoint] = [...data[tree][endpoint].filter(h => h !== handle)]
    const stringData = JSON.stringify(data)
    localStorage.setItem('bookmarks', stringData)
  }
}

const REFRESH_DEADLINE_MS = 15_000

function waitForPoll(ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, {once: true})
  })
}

export const rateLimitWaiting = 'One moment, please.'
// What a visitor hears after reading very much. It is a request, not an error.
export const guestBreaks = [
  "You've been looking at a lot of pages. Please take a short break.",
  "You've been looking at a lot of pages today. Please come back in a few hours.",
]
export const rateLimitBusy = 'The site is busy. Please try again in a minute.'

export class RateLimitError extends Error {
  constructor() {
    super(rateLimitBusy)
    this.status = 429
    this.code = 'rate_limited'
  }
}

export const readingStatusPath = '/api/users/-/reading/'
export function clearReadingBlock(auth) {
  auth.readingGeneration = (auth.readingGeneration ?? 0) + 1
  auth.readingBlock = null
}

// The API nests the error. The companion and recordings put its code at
// the top level. Only these two status/code pairs interrupt normal reading.
export function readingRefusal(
  auth,
  response,
  body,
  generation = auth?.readingGeneration ?? 0
) {
  if (generation !== (auth?.readingGeneration ?? 0)) return
  const code = body?.error?.type ?? body?.error
  const paused = response.status === 403 && code === 'member_paused'
  if (!paused && !(response.status === 429 && code === 'member_break')) return
  const seconds = Number(response.headers.get('Retry-After'))
  const block = {
    code,
    message: body.error?.message ?? body.message,
    until:
      !paused && seconds > 0 && Number.isFinite(seconds)
        ? Date.now() + seconds * 1000
        : null,
  }
  announceReadingBlock(auth, block)
  return block
}

export function announceReadingBlock(auth, block) {
  const {code} = block
  const paused = code === 'member_paused'
  const previous = auth?.readingBlock
  if (
    auth &&
    (!previous ||
      (paused && previous.code !== code) ||
      (previous.code === code && !(previous.until > Date.now()) && block.until))
  ) {
    auth.readingBlock = block
    fireEvent(window, 'reading:blocked', {auth, block})
  }
}

const imageChecks = new WeakMap()

// An image element cannot read the HTTP status of its own failed request.
export async function checkImageReading(appState) {
  const auth = appState?.auth ?? tabAuth
  if (!auth?.claims?.sub || auth.readingBlock) return
  const generation = auth.readingGeneration
  const session = auth.session
  const account = JSON.stringify([auth.claims.sub, auth.claims.tree])
  const previous = imageChecks.get(auth)
  if (
    previous &&
    previous.account === account &&
    previous.generation === generation &&
    previous.session === session
  )
    return
  imageChecks.set(auth, {account, generation, session})
  const result = await (appState?.apiGet
    ? appState.apiGet(readingStatusPath, {background: true})
    : apiGet(auth, readingStatusPath)
  ).catch(() => ({}))
  if (
    generation !== auth.readingGeneration ||
    session !== auth.session ||
    account !== JSON.stringify([auth.claims?.sub, auth.claims?.tree])
  )
    return
  const {data} = result
  if (!data || data.mode === 'off') return
  if (['paused', 'closed'].includes(data.state))
    announceReadingBlock(auth, {code: 'member_paused'})
  else if (data.state === 'break')
    announceReadingBlock(auth, {
      code: 'member_break',
      until: Number.isFinite(data.until) ? data.until * 1000 : null,
    })
}

export async function retryRateLimited(send, {signal, onRetry, auth} = {}) {
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted()
    const generation = auth?.readingGeneration ?? 0
    const response = await send()
    signal?.throwIfAborted()
    if ([403, 429].includes(response.status) && response.clone) {
      const body = await response
        .clone()
        .json()
        .catch(() => null)
      signal?.throwIfAborted()
      const block = readingRefusal(auth, response, body, generation)
      if (block) {
        if (auth)
          throw Object.assign(new Error(block.message), {
            status: response.status,
            code: block.code,
          })
        return response
      }
    }
    if (response.status !== 429) return response
    if (attempt === 5) throw new RateLimitError()
    const header = response.headers.get('Retry-After')?.trim()
    const delay = /^\d+$/.test(header ?? '')
      ? Number(header) * 1000
      : /[a-z]/i.test(header ?? '')
      ? Date.parse(header) - Date.now()
      : NaN
    onRetry?.()
    const wait = Number.isFinite(delay)
      ? Math.max(0, delay)
      : 1000 + Math.floor(Math.random() * 1000)
    const retryAt = Date.now() + wait
    // setTimeout treats a delay above the signed 32-bit maximum as immediate.
    let remaining = wait
    do {
      await waitForPoll(Math.min(remaining, 2_147_483_647), signal)
      signal?.throwIfAborted()
      remaining = retryAt - Date.now()
    } while (remaining > 0)
  }
}

export class Auth {
  constructor() {
    this._refreshingTokens = null
    this.unpinTree()
    this.tabTreeId = getTreeFromToken(this.accessToken) ?? null
  }

  bindToTab() {
    tabAuth = this
  }

  unbindFromTab() {
    if (tabAuth === this) tabAuth = null
  }

  // Start a new generation when the tab changes credentials.
  unpinTree(stored = readAuthSession()) {
    this.invalidate()
    clearReadingBlock(this)
    const {sub, tree} = tokenClaims(stored.accessToken)
    this._sessionController = new AbortController()
    this.session = Object.freeze({
      identity: sessionIdentity(stored),
      subject: sub,
      tree: tree ?? null,
      signal: this._sessionController.signal,
    })
    this.tabTreeId = null
    this._refreshedAccessToken = null
  }

  invalidate() {
    this._sessionController?.abort()
  }

  adoptSameAccountSession() {
    const stored = readAuthSession()
    const {sub, tree} = tokenClaims(stored.accessToken)
    const previousTree = this.tabTreeId ?? this.session.tree
    if (
      !sub ||
      sub !== this.session.subject ||
      (tree ?? null) !== previousTree
    ) {
      return false
    }

    // Keep the mounted page while cancelling requests made with the old grant.
    const {readingBlock} = this
    this.unpinTree(stored)
    this.readingBlock = readingBlock
    this.tabTreeId = previousTree
    this.onSessionReplaced?.()
    fireEvent(window, 'token:refreshed')
    return true
  }

  replaceSession(data, session = this.session) {
    this.assertSession(session)
    // A relogin can replace credentials while the same account stays on screen.
    const {sub, tree} = this.claims
    const next = tokenClaims(data.access_token)
    if (this.accessToken && (sub !== next.sub || tree !== next.tree)) {
      throw new SessionExpiredError()
    }
    storeAuthSession(data)
    const {readingBlock} = this
    this.unpinTree()
    this.readingBlock = readingBlock
    this.onSessionReplaced?.()
  }

  assertSession(session = this.session, stored = readAuthSession()) {
    if (session !== this.session || session.signal.aborted) {
      throw new SessionExpiredError()
    }
    // Preserve the distinction between a tree mismatch and an auth failure.
    const storedTree = getTreeFromToken(stored.accessToken)
    const tree = storedTree ?? getTreeFromToken(this._refreshedAccessToken)
    if (stored.accessToken && isTreeMismatch(this.tabTreeId, tree)) {
      throw new TreeMismatchError()
    }
    if (session.identity !== sessionIdentity(stored)) {
      throw new SessionExpiredError()
    }
  }

  isSessionCurrent(session = this.session) {
    try {
      this.assertSession(session)
      return true
    } catch {
      return false
    }
  }

  get accessToken() {
    const stored = readAuthSession()
    try {
      this.assertSession(this.session, stored)
      return this._refreshedAccessToken ?? stored.accessToken ?? null
    } catch {
      return null
    }
  }

  get refreshToken() {
    return this.isSessionCurrent()
      ? readAuthSession().refreshToken ?? null
      : null
  }

  async getValidAccessToken(
    force = false,
    rejectedToken,
    session = this.session
  ) {
    const stored = readAuthSession()
    this.assertSession(session, stored)
    const accessToken = this._refreshedAccessToken ?? stored.accessToken
    const {refreshToken} = stored
    const {exp, tree} = tokenClaims(accessToken)
    // A first-tree assignment is picked up by a tab-local refresh. A new
    // document must recheck a saved token issued before that assignment.
    const checkTreeAssignment = !tree && !this._refreshedAccessToken
    const recovering = rejectedToken !== undefined
    const shouldRefresh = recovering
      ? rejectedToken === accessToken
      : force ||
        (refreshToken &&
          exp &&
          (checkTreeAssignment || exp * 1000 < Date.now() + 60_000))
    let flight = this._refreshingTokens
    if (flight?.session !== session) flight = null
    if (!flight && shouldRefresh) {
      if (recovering && !refreshToken) {
        doLogout({sessionExpired: true})
        throw new SessionExpiredError()
      }
      flight = {
        session,
        promise: this.refreshAuthTokens(session, stored).finally(() => {
          if (this._refreshingTokens === flight) this._refreshingTokens = null
        }),
      }
      this._refreshingTokens = flight
    }
    if (flight) await flight.promise
    const current = readAuthSession()
    this.assertSession(session, current)
    const token = this._refreshedAccessToken ?? current.accessToken
    this.tabTreeId = getTreeFromToken(token) ?? this.tabTreeId
    return token ?? null
  }

  // A refreshed token stays in this tab. After a change of role, also save it
  // to the same sign-in, or a reload would start with the old role.
  saveRefreshedToken() {
    const stored = readAuthSession()
    if (!stored.id || !this._refreshedAccessToken || !this.isSessionCurrent())
      return
    localStorage.setItem(
      AUTH_SESSION_KEY,
      JSON.stringify({...stored, accessToken: this._refreshedAccessToken})
    )
  }

  get claims() {
    return tokenClaims(this.accessToken)
  }

  isTokenFresh() {
    return !!this.claims.fresh
  }

  async signout() {
    if (!this.isSessionCurrent()) return
    const oidcProvider = this.claims.oidc_provider
    const {idToken} = readAuthSession()
    const leaving = this.claims
    clearAuthSession()
    this.invalidate()
    clearLocalUserData(leaving)
    const signedOutIdentity = sessionIdentity(readAuthSession())

    // Resolve the logout URL before firing `user:loggedout`: the login view it
    // renders auto-redirects to the IdP, aborting this request and logging the
    // user straight back in (#1325).
    let logoutUrl = ''
    if (oidcProvider) {
      try {
        const postLogoutRedirectUri = window.location.origin
        const result = await apiGetOIDCLogoutUrl(
          oidcProvider,
          idToken,
          postLogoutRedirectUri
        )
        logoutUrl = result?.logout_url || ''
      } catch (error) {
        // eslint-disable-next-line no-console
        console.warn('Failed to get OIDC logout URL:', error)
      }
    }

    if (signedOutIdentity !== sessionIdentity(readAuthSession())) return
    fireEvent(window, 'user:loggedout', {redirecting: !!logoutUrl})
    if (logoutUrl) window.location.href = logoutUrl
  }

  async refreshAuthTokens(session, stored) {
    const {refreshToken} = stored
    if (!refreshToken) throw new Error('No refresh token found')
    this.assertSession(session)
    let data
    let limited = false
    let exhausted = false
    const notify = message =>
      fireEvent(window, 'token:rate-limited', {auth: this, message})
    try {
      const resp = await retryRateLimited(
        async () => {
          this.assertSession(session)
          const deadline = new AbortController()
          const {signal, cleanup} = combineAbortSignals(
            session.signal,
            deadline.signal
          )
          const timer = setTimeout(() => deadline.abort(), REFRESH_DEADLINE_MS)
          try {
            const response = await fetch(`${__APIHOST__}/api/token/refresh/`, {
              method: 'POST',
              signal,
              headers: {
                Authorization: `Bearer ${refreshToken}`,
                Accept: 'application/json',
                'Content-Type': 'application/json',
              },
            })
            if (![401, 403, 422, 429].includes(response.status)) {
              data = await response.json()
            }
            signal.throwIfAborted()
            return response
          } catch (error) {
            if (deadline.signal.aborted && !session.signal.aborted) {
              throw new Error('Network error')
            }
            throw error
          } finally {
            clearTimeout(timer)
            cleanup?.()
          }
        },
        {
          auth: this,
          signal: session.signal,
          onRetry: () => {
            limited = true
            notify(rateLimitWaiting)
          },
        }
      )
      this.assertSession(session)
      if ([401, 403, 422].includes(resp.status)) {
        this.invalidate()
        doLogout({sessionExpired: true})
        throw new SessionExpiredError()
      }
    } catch (error) {
      this.assertSession(session)
      exhausted = error instanceof RateLimitError
      if (exhausted) notify(rateLimitBusy)
      throw error
    } finally {
      if (limited && !exhausted) notify('')
    }
    this.assertSession(session)
    if (data.access_token === undefined) {
      throw new Error('Access token missing in response')
    }
    if (
      sessionIdentity({...stored, accessToken: data.access_token}) !==
        session.identity ||
      isTreeMismatch(this.tabTreeId, getTreeFromToken(data.access_token))
    ) {
      throw new SessionExpiredError()
    }
    // A tab-local refresh can never overwrite a sign-in in another tab.
    this._refreshedAccessToken = data.access_token
    fireEvent(window, 'token:refreshed')
  }
}

async function getOptionalAccessToken(auth, session) {
  try {
    return await auth.getValidAccessToken(false, undefined, session)
  } catch (error) {
    if (
      error instanceof TreeMismatchError ||
      error instanceof SessionExpiredError ||
      auth.accessToken
    ) {
      throw error
    }
    return null
  }
}

export async function sendWithAuthRetry(
  auth,
  send,
  {
    session = auth?.session,
    replay401 = true,
    skipAuth = false,
    allowBlocked = false,
  } = {}
) {
  const generation = auth?.readingGeneration ?? 0
  const check = () => auth?.assertSession?.(session)
  const signal = session?.signal
  try {
    check()
    if (!skipAuth && !allowBlocked && auth?.readingBlock) {
      const {code, message, until} = auth.readingBlock
      const status = code === 'member_break' ? 429 : 403
      return {
        generation,
        response: Response.json(
          {error: code, message},
          {
            status,
            headers: until
              ? {'Retry-After': String(Math.ceil((until - Date.now()) / 1000))}
              : {},
          }
        ),
      }
    }
    const token =
      auth && !skipAuth ? await getOptionalAccessToken(auth, session) : null
    check()
    const response = await send(token, signal)
    check()
    if (response.status !== 401 || !token) return {response, generation}

    const retryToken = await auth.getValidAccessToken(true, token, session)
    check()
    if (!retryToken) throw new SessionExpiredError()
    if (!replay401) return {response, generation, retryRequired: true}
    const retryResponse = await send(retryToken, signal)
    check()
    return {response: retryResponse, generation}
  } catch (error) {
    check()
    throw error
  }
}

function checkResponseError(auth, session, error) {
  try {
    auth?.assertSession?.(session)
    return error
  } catch (sessionError) {
    return sessionError
  }
}

// With `etag`, the request is conditional: an unchanged resource returns
// `{notModified: true}` with the response headers and no data.
export async function apiGet(
  auth,
  endpoint,
  {etag, cache, signal: pageSignal} = {}
) {
  const session = auth?.session
  const {signal, cleanup} = combineAbortSignals(session?.signal, pageSignal)
  let status
  let resJson
  try {
    const {response: resp, generation} = await sendWithAuthRetry(
      auth,
      accessToken => {
        signal?.throwIfAborted()
        return fetch(`${__APIHOST__}${endpoint}`, {
          method: 'GET',
          ...(cache ? {cache} : {}),
          signal,
          headers: {
            ...(etag ? {'If-None-Match': etag} : {}),
            ...(accessToken ? {Authorization: `Bearer ${accessToken}`} : {}),
          },
        })
      },
      {
        session,
        allowBlocked: [
          readingStatusPath,
          '/api/users/-/',
          '/api/metadata/',
        ].includes(endpoint),
      }
    )
    signal?.throwIfAborted()
    auth?.assertSession?.(session)
    status = resp.status
    if (etag && resp.status === 304) {
      return {
        notModified: true,
        total_count: resp.headers.get('X-Total-Count'),
        etag: resp.headers.get('ETag'),
      }
    }
    const body = await resp.json().catch(() => ({}))
    signal?.throwIfAborted()
    auth?.assertSession?.(session)
    resJson = body
    readingRefusal(auth, resp, body, generation)
    if (resp.status === 403) {
      throw new Error(
        resJson?.error?.message || resJson?.message || 'Authorization error'
      )
    }
    if (resp.status !== 200) {
      throw new Error(
        resJson?.error?.message ||
          resJson?.message ||
          resJson?.status ||
          resp.statusText ||
          `Error ${resp.status}`
      )
    }
    return {
      data: resJson,
      total_count: resp.headers.get('X-Total-Count'),
      etag: resp.headers.get('ETag'),
    }
  } catch (error) {
    const failure = checkResponseError(auth, session, error)
    const errorDetail = {
      method: 'GET',
      endpoint,
      status:
        failure instanceof SessionExpiredError ? 401 : failure.status ?? status,
      response: failure === error ? resJson : undefined,
    }
    if (failure instanceof TypeError) {
      return {error: 'Network error', errorDetail}
    }
    return {error: failure.message, errorDetail}
  } finally {
    cleanup?.()
  }
}

// Sends a request like fetch, with XMLHttpRequest, which reports the upload
// progress: `onUploadProgress` receives the fraction of the body sent so far,
// from 0 to 1. Resolves with an object offering the parts of a fetch Response
// that apiPutPostDelete reads.
export function sendWithUploadProgress(
  url,
  {method, headers, body, signal},
  onUploadProgress
) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    const cleanup = () => signal?.removeEventListener('abort', abort)
    xhr.open(method, url)
    Object.entries(headers).forEach(([name, value]) =>
      xhr.setRequestHeader(name, value)
    )
    xhr.upload.addEventListener('progress', e => {
      if (!signal?.aborted && e.lengthComputable && e.total > 0) {
        onUploadProgress(e.loaded / e.total)
      }
    })
    xhr.addEventListener('load', () => {
      cleanup()
      resolve({
        status: xhr.status,
        statusText: xhr.statusText,
        json: async () => JSON.parse(xhr.responseText),
        text: async () => xhr.responseText,
        headers: {get: name => xhr.getResponseHeader(name)},
      })
    })
    // fetch rejects with a TypeError on network failures, too
    const fail = () => {
      cleanup()
      reject(new TypeError('Network error'))
    }
    xhr.addEventListener('error', fail)
    xhr.addEventListener('abort', fail)
    xhr.addEventListener('timeout', fail)
    signal?.addEventListener('abort', abort, {once: true})
    try {
      xhr.send(body)
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

export async function apiPutPostDelete(
  auth,
  method,
  endpoint,
  payload,
  {
    isJson = true,
    acceptTextResult = false,
    dbChanged = true,
    requireFresh = false,
    skipAuth = false,
    onUploadProgress = null,
    headers: extraHeaders = {},
  } = {}
) {
  const session = auth?.session
  let resJson
  let status
  try {
    const headers = {...extraHeaders}
    if (isJson) {
      headers['Content-Type'] = 'application/json'
    }
    const stripVersion = (key, value) =>
      key === 'record_version' ? undefined : value
    const body = isJson
      ? JSON.stringify(payload, method === 'POST' ? stripVersion : undefined)
      : payload
    const url = `${__APIHOST__}${endpoint}`
    // PUT replaces resource state and DELETE removes it. POST may create
    // another object or task, so only replay it with a caller-supplied key.
    const replay401 =
      method === 'PUT' ||
      method === 'DELETE' ||
      Boolean(new Headers(headers).get('Idempotency-Key')?.trim())
    const {response: resp, generation} = await sendWithAuthRetry(
      auth,
      (accessToken, signal) => {
        const request = {
          method,
          signal,
          headers: accessToken
            ? {
                ...headers,
                Accept: 'application/json',
                Authorization: `Bearer ${accessToken}`,
              }
            : headers,
          body,
        }
        return onUploadProgress
          ? sendWithUploadProgress(url, request, progress => {
              if (!auth?.isSessionCurrent || auth.isSessionCurrent(session))
                onUploadProgress(progress)
            })
          : fetch(url, request)
      },
      {session, replay401, skipAuth}
    )
    auth?.assertSession?.(session)
    let responseBody
    try {
      const readAsText =
        acceptTextResult &&
        (resp.status === 200 || resp.status === 201) &&
        resp.headers.get('Content-Type')?.startsWith('text/')
      responseBody = readAsText ? await resp.text() : await resp.json()
    } catch (error) {
      // A missing conflict body can hide a duplicate-handle reply.
      if (resp.status !== 400 && resp.status !== 409) responseBody = {}
    }
    auth?.assertSession?.(session)
    resJson = responseBody
    status = resp.status
    readingRefusal(auth, resp, responseBody, generation)
    if (resp.status === 401) {
      if (requireFresh) {
        throw new Error(resJson.message)
      }
    }
    if (resp.status === 403) {
      throw new Error(
        resJson?.error?.message || resJson?.message || 'Not authorized'
      )
    }
    if (![200, 201, 202, 204].includes(resp.status)) {
      throw new Error(
        resJson?.error?.message ||
          resJson?.message ||
          resJson?.status ||
          resp.statusText ||
          `Error ${resp.status}`
      )
    }
    if (dbChanged) {
      fireEvent(window, 'db:changed')
      auth?.assertSession?.(session)
    }
    if (resp.status === 202 && 'task' in resJson) {
      return resJson
    }
    return {
      data: resJson,
      total_count: resp.headers.get('X-Total-Count'),
      etag: resp.headers.get('ETag'),
    }
  } catch (error) {
    const failure = checkResponseError(auth, session, error)
    return {
      error: failure.message,
      errorDetail: {
        method,
        endpoint,
        status: failure instanceof SessionExpiredError ? 401 : status,
        response: failure === error ? resJson : undefined,
      },
    }
  }
}

async function fetchStatus(auth, taskId) {
  const res = await apiGet(auth, `/api/tasks/${taskId}`)
  return res.data
}

// Maximum consecutive fetch failures before polling is abandoned.
const MAX_CONSECUTIVE_FAILURES = 5

export async function updateTaskStatus(
  auth,
  taskId,
  statusCallback,
  pollInterval = 1000,
  maxPolls = Infinity,
  shouldContinue = () => true
) {
  const session = auth?.session
  const canPoll = () =>
    (!auth?.isSessionCurrent || auth.isSessionCurrent(session)) &&
    shouldContinue()
  const doneStates = ['FAILURE', 'REVOKED', 'SUCCESS']
  let i = 0
  let consecutiveFailures = 0
  let status = {}
  // Let callers stop polling when the owning UI task changes or disconnects.
  while (canPoll() && !doneStates.includes(status?.state) && i < maxPolls) {
    // eslint-disable-next-line no-await-in-loop
    status = await fetchStatus(auth, taskId)
    if (!canPoll() || auth?.readingBlock) {
      break
    }
    // Guard: fetchStatus returns undefined when the API call fails (network
    // error, 404, etc.).  Count consecutive failures and abort after the limit
    // so a persistent error doesn't loop forever.
    if (!status) {
      consecutiveFailures += 1
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        statusCallback({
          state: 'FAILURE',
          info: 'Polling failed: no response from server',
        })
        break
      }
      // eslint-disable-next-line no-await-in-loop
      await waitForPoll(pollInterval, session?.signal)
      i += 1
      // Reset to empty object so the while condition stays valid on re-entry.
      status = {}
      // eslint-disable-next-line no-continue
      continue
    }
    consecutiveFailures = 0
    statusCallback(status)
    if (!canPoll() || doneStates.includes(status.state)) {
      break
    }
    // wait for pollInterval ms before next tick
    // eslint-disable-next-line no-await-in-loop
    await waitForPoll(pollInterval, session?.signal)
    i += 1
  }
}
