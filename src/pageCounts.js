import {companionRequest} from './companionApi.js'
import {storageIsTemporary} from './storageFallback.js'
import {isStory} from './stories.js'

const key = 'grampsjs_page_counts'
const sections = new Map([
  ['home', 'home'],
  ['tree', 'tree'],
  ['stories', 'stories'],
  ['medialist', 'photos'],
  ['map', 'map'],
])

function report(auth, body) {
  companionRequest(auth, '/views', {method: 'POST', body}).catch(() => {})
}

const localDay = () => {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-')
}

export function expireCounts() {
  try {
    const saved = localStorage.getItem(key)
    if (saved && JSON.parse(saved)?.day !== localDay())
      localStorage.removeItem(key)
  } catch {
    // Storage can be unavailable, including on the sign-in page.
  }
}

expireCounts()
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) expireCounts()
})

// One device-wide list for the current local day.
// Claim the page before sending, even if the server later fails.
export function countPage({auth, permissions, path}, kind, handle) {
  if (
    !auth?.claims?.sub ||
    !permissions?.canViewPrivate ||
    permissions.canEdit ||
    storageIsTemporary() ||
    auth.session?.signal?.aborted
  )
    return
  const page = path?.page
  const play = kind === 'recording' && ['record', 'place'].includes(page)
  if (!play && !sections.has(page) && page !== 'person' && page !== 'event')
    return
  if (kind === 'recording') {
    if (typeof handle !== 'string') return
    if (!/^[0-9a-f]{32}$/.test(handle)) return
  } else if (kind === 'person' || kind === 'story') {
    if (typeof handle !== 'string') return
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(handle)) return
  } else if (kind !== sections.get(page) || handle !== undefined) return

  const day = localDay()
  const item = handle ? kind + ':' + handle : kind
  let pages
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    pages = saved?.day === day ? saved.pages : []
    if (!Array.isArray(pages) || pages.includes(item)) return
    const value = JSON.stringify({day, pages: [...pages, item]})
    localStorage.setItem(key, value)
    if (localStorage.getItem(key) !== value) return
  } catch {
    return
  }
  if (!pages.length) report(auth, {kind: 'visit'})
  report(auth, handle ? {kind, handle} : {kind})
}

export function countSection(appState, previous) {
  const {page, pageId, pageId2} = appState.path
  if (
    previous?.page === page &&
    previous.pageId === pageId &&
    previous.pageId2 === pageId2
  )
    return
  if (sections.has(page)) countPage(appState, sections.get(page))
}

export function countRecord(appState, data) {
  const {page, pageId} = appState.path ?? {}
  if (!pageId || !data?.handle || data.gramps_id !== pageId) return
  if (page === 'person') countPage(appState, 'person', data.handle)
  if (page === 'event' && isStory(data))
    countPage(appState, 'story', data.handle)
}
