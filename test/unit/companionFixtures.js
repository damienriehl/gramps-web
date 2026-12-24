import {vi} from 'vitest'

export const appState = {
  auth: {getValidAccessToken: async () => 'synthetic-token'},
  i18n: {strings: {}, lang: 'en'},
  permissions: {canEdit: false, canViewPrivate: true},
  settings: {},
}

export function item(overrides = {}) {
  return {
    id: 'synthetic',
    revision: 3,
    origin: 'relative',
    kind: 'correction',
    person: {handle: 'P1', name: 'Aster Finch', years: '1909–'},
    field: 'birth.date',
    current: '1909',
    proposed: '1911',
    conflict: false,
    source: 'Birth register',
    confidence: 2,
    author: {username: 'reed', relation: 'cousin'},
    created_at: '2026-12-16T18:00:00Z',
    state: 'pending',
    parked: null,
    agreements: {count: 1, needed: 2, names: ['lark'], mine: false},
    notes: [],
    mine: false,
    actions: [],
    ...overrides,
  }
}

export function mount(tag, properties) {
  const element = document.createElement(tag)
  Object.assign(element, {appState}, properties)
  document.body.append(element)
  return element
}

export function reply(data, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(data), {
      status,
      headers: {'Content-Type': 'application/json'},
    })
  )
}

// The suggestion form asks what sending would do. Answer that question here,
// so that a test's own mock sees only the requests that it is about.
export function stubCompanion(
  handler,
  outcome = () => ({outcome: 'votes', needed: 1})
) {
  vi.stubGlobal('fetch', (url, options) =>
    String(url).endsWith('/items/outcome')
      ? reply(outcome(JSON.parse(options.body)))
      : handler(url, options)
  )
}
