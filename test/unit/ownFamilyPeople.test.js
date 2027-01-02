import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {GrampsJs} from '../../src/GrampsJs.js'
import {GrampsjsViewPeople} from '../../src/views/GrampsjsViewPeople.js'
import {
  EVERYONE,
  MY_FAMILY,
  ownFamilyPreferenceKey,
  rememberOwnFamilyChoice,
} from '../../src/ownFamily.js'

const row = (id, given) => ({
  gramps_id: id,
  handle: `handle-${id}`,
  profile: {name_given: given, name_surname: 'Finch'},
  change: 1700000000,
})
const linked = row('I001', 'Rowan')
const relative = row('I002', 'Wren')
const outsider = row('I003', 'Ash')
const nameRule = {name: 'SearchName', values: ['Wren']}
const familyRule = {name: 'IsOwnFamilyOf', values: [linked.gramps_id]}
const people = [linked, relative, outsider]
const payload = data => ({data, total_count: String(data.length)})
const paramsFor = url => new URL(url, 'https://test.invalid/').searchParams
const rulesFor = url => JSON.parse(paramsFor(url).get('rules'))?.rules ?? []

function apiResponse(url) {
  const rules = rulesFor(url)
  const family = rules.find(rule => rule.name === 'IsOwnFamilyOf')
  const selected = !family
    ? people
    : family.values[0] === linked.gramps_id
    ? [linked, relative]
    : []
  return payload(
    rules.some(rule => rule.name === nameRule.name)
      ? selected.filter(person => person === relative)
      : selected
  )
}

const memberAuth = (sub = 'rowan', tree = 'invented-tree') => ({
  claims: {sub, tree, permissions: ['ViewPrivate']},
  session: {},
})

function open({
  apiGet = vi.fn(async url => apiResponse(url)),
  ...options
} = {}) {
  const view = new GrampsjsViewPeople()
  view.appState = {
    auth: memberAuth(),
    linkedPerson: linked,
    settings: {homePerson: outsider.gramps_id},
    permissions: {canViewPrivate: true},
    i18n: {lang: 'en', strings: {}},
    apiGet: url =>
      url.startsWith('/api/people/')
        ? apiGet(url)
        : Promise.resolve(payload([])),
    ...options,
  }
  view.active = true
  document.body.append(view)
  return {view, apiGet}
}

const scopeRoot = view =>
  view.renderRoot.querySelector('grampsjs-own-family-scope')?.renderRoot
const controls = view => [
  ...(scopeRoot(view)?.querySelectorAll('.family-buttons button') ?? []),
]
const own = view => controls(view)[0]
const everyone = view => controls(view)[1]
const names = view => view._data.map(person => person.given)
const status = view =>
  scopeRoot(view)?.querySelector('.family-scope [role="status"]')?.textContent
const retry = view =>
  scopeRoot(view)?.querySelector('.family-scope md-text-button:not([href])')
const alert = view =>
  scopeRoot(view)?.querySelector('.family-scope [role="alert"]')?.textContent
const last = mock => mock.mock.lastCall[0]

async function paint(view) {
  await view.updateComplete
  await view.updateComplete
}

function deferred() {
  let finish
  const promise = new Promise(resolve => {
    finish = resolve
  })
  return {promise, finish}
}

describe('the People family scope', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => document.body.replaceChildren())

  it('waits for the account link, then shows two buttons and the server count', async () => {
    const {view, apiGet} = open({
      linkedPerson: undefined,
      permissions: {canViewPrivate: false},
    })
    await paint(view)
    expect(apiGet).not.toHaveBeenCalled()
    expect(controls(view).map(button => button.textContent.trim())).toEqual([
      'My family',
      'Everyone',
    ])
    expect(own(view).disabled).toBe(true)
    expect(status(view)).toBe('Loading…')

    view.appState = {...view.appState, linkedPerson: linked}
    await paint(view)
    expect(apiGet).toHaveBeenCalledTimes(1)
    const firstUrl = last(apiGet)
    expect(rulesFor(firstUrl)).toEqual([familyRule])
    expect(paramsFor(firstUrl).get('page')).toBe('1')
    expect(paramsFor(firstUrl).get('pagesize')).toBe('24')
    expect(own(view).getAttribute('aria-pressed')).toBe('true')
    expect(everyone(view).getAttribute('aria-pressed')).toBe('false')
    expect(names(view)).toEqual(['Rowan', 'Wren'])
    expect(status(view)).toBe('Showing your own family (2 people).')
  })

  it('lets the reader explicitly choose Everyone while the link is still loading', async () => {
    const {view, apiGet} = open({linkedPerson: undefined})
    await paint(view)
    everyone(view).click()
    await paint(view)
    view.appState = {...view.appState, linkedPerson: linked}
    await paint(view)
    expect(apiGet).toHaveBeenCalledTimes(1)
    expect(rulesFor(last(apiGet))).toEqual([])
    expect(everyone(view).getAttribute('aria-pressed')).toBe('true')
  })

  it('remembers Everyone on a new visit for this account and tree only', async () => {
    const {view} = open()
    await paint(view)
    everyone(view).click()
    await paint(view)
    expect(names(view)).toContain('Ash')
    view.remove()

    const same = open()
    const another = open({auth: memberAuth('wren')})
    const otherTree = open({auth: memberAuth('rowan', 'another-tree')})
    await Promise.all([same, another, otherTree].map(item => paint(item.view)))
    expect(rulesFor(last(same.apiGet))).toEqual([])
    expect(rulesFor(last(another.apiGet))).toEqual([familyRule])
    expect(rulesFor(last(otherTree.apiGet))).toEqual([familyRule])
  })

  it('offers the existing identity picker and keeps Everyone usable when unlinked', async () => {
    const {view, apiGet} = open({linkedPerson: null})
    await paint(view)
    expect(own(view).disabled).toBe(true)
    expect(everyone(view).getAttribute('aria-pressed')).toBe('true')
    expect(
      scopeRoot(view)
        .querySelector('.family-scope [href="/identity"]')
        .textContent.trim()
    ).toBe('Choose a person')
    expect(names(view)).toEqual(['Rowan', 'Wren', 'Ash'])
    expect(rulesFor(last(apiGet))).toEqual([])
    expect(alert(view)).toBeUndefined()
  })

  it.each([
    {claims: {sub: 'guest', permissions: []}},
    {claims: {permissions: ['ViewPrivate']}},
    {
      claims: {
        sub: 'visitor',
        permissions: ['ViewPrivate'],
        limited_scope: true,
      },
    },
  ])('does not send an own-family rule or show controls for %j', async auth => {
    // A link and a stale permission from the previous reader are insufficient.
    const {view, apiGet} = open({auth})
    await paint(view)
    expect(controls(view)).toHaveLength(0)
    expect(apiGet).toHaveBeenCalledTimes(1)
    expect(rulesFor(last(apiGet))).toEqual([])
  })

  it('intersects other filters, includes them on each page and clears only its own rule', async () => {
    const {view, apiGet} = open()
    await paint(view)
    view._filters._pills = [{rule: nameRule}]
    view._filters._fireFiltersChanged()
    await paint(view)
    expect(rulesFor(last(apiGet))).toEqual([familyRule, nameRule])
    expect(rulesFor(view._selectAllUrl)).toEqual([familyRule, nameRule])
    expect(status(view)).toBe('Showing your own family (1 person).')
    view._page = 2
    await paint(view)
    expect(paramsFor(last(apiGet)).get('page')).toBe('2')
    expect(rulesFor(last(apiGet))).toEqual([familyRule, nameRule])

    everyone(view).click()
    await paint(view)
    expect(paramsFor(last(apiGet)).get('page')).toBe('1')
    expect(rulesFor(last(apiGet))).toEqual([nameRule])
    expect(names(view)).toEqual(['Wren'])
  })

  it('shows an empty family if the server omits an unknown or hidden start', async () => {
    const {view, apiGet} = open({linkedPerson: row('I999', 'Hidden')})
    await paint(view)
    expect(apiGet).toHaveBeenCalledTimes(1)
    expect(rulesFor(last(apiGet))).toEqual([{...familyRule, values: ['I999']}])
    expect(names(view)).toEqual([])
    expect(status(view)).toBe('Showing your own family (0 people).')
  })

  it('shows an inline error, retries the scoped request and still allows Everyone', async () => {
    const apiGet = vi.fn(async url =>
      rulesFor(url).length ? {error: 'Unavailable'} : apiResponse(url)
    )
    const {view} = open({apiGet})
    await paint(view)
    expect(alert(view)).toBe('Could not load your family.')
    expect(retry(view).textContent.trim()).toBe('Try again')
    expect(names(view)).toEqual([])
    expect(own(view).getAttribute('aria-pressed')).toBe('true')

    retry(view).click()
    await paint(view)
    expect(apiGet).toHaveBeenCalledTimes(2)
    expect(rulesFor(last(apiGet))).toEqual([familyRule])
    apiGet.mockImplementationOnce(async url => apiResponse(url))
    retry(view).click()
    await paint(view)
    expect(names(view)).toEqual(['Rowan', 'Wren'])
    expect(alert(view)).toBeUndefined()

    view._fetchData()
    await paint(view)
    everyone(view).click()
    await paint(view)
    expect(names(view)).toEqual(['Rowan', 'Wren', 'Ash'])
    expect(alert(view)).toBeUndefined()
  })

  it('treats a malformed family response as a retryable failure', async () => {
    const apiGet = vi.fn(async () => ({data: {}}))
    const {view} = open({apiGet})
    await paint(view)
    expect(names(view)).toEqual([])
    expect(alert(view)).toBe('Could not load your family.')
    expect(retry(view)).not.toBeNull()
  })

  it('ignores older successes and failures after quick switching and clears Everyone rows immediately', async () => {
    const oldFamily = deferred()
    const apiGet = vi.fn(async url => apiResponse(url))
    apiGet.mockImplementationOnce(() => oldFamily.promise)
    const {view} = open({apiGet})
    await paint(view)
    everyone(view).click()
    await paint(view)
    expect(names(view)).toContain('Ash')

    const newFamily = deferred()
    apiGet.mockImplementationOnce(() => newFamily.promise)
    own(view).click()
    await paint(view)
    expect(names(view)).toEqual([])
    newFamily.finish(payload([relative]))
    await vi.waitFor(() => expect(names(view)).toEqual(['Wren']))
    oldFamily.finish(payload([linked]))
    await paint(view)
    expect(names(view)).toEqual(['Wren'])

    const finalFamily = deferred()
    apiGet.mockImplementationOnce(() => finalFamily.promise)
    view._fetchData()
    everyone(view).click()
    await paint(view)
    finalFamily.finish({error: 'Unavailable'})
    await paint(view)
    expect(names(view)).toContain('Ash')
    expect(alert(view)).toBeUndefined()
  })

  it.each([
    ['', 'en'],
    ['en', 'en'],
    ['', 'fr'],
    ['fr', 'fr'],
  ])(
    'uses one read per scope when the language starts at %j and settles to %s',
    async (lang, configuredLang) => {
      const previous = deferred()
      const apiGet = vi.fn(async url => apiResponse(url))
      apiGet.mockImplementationOnce(() => previous.promise)
      const {view} = open({
        apiGet,
        i18n: {lang, strings: {}},
        settings: {lang: configuredLang},
      })
      await paint(view)
      const translated = {
        ...view.appState,
        i18n: {lang: configuredLang, strings: {People: 'People'}},
      }
      if (lang) {
        view.appState = translated
        await paint(view)
      }
      everyone(view).click()
      if (!lang) {
        await paint(view)
        view.appState = translated
      }
      await paint(view)
      previous.finish(payload([linked]))
      await paint(view)
      expect(names(view)).toEqual(['Rowan', 'Wren', 'Ash'])
      expect(apiGet.mock.calls.map(([url]) => rulesFor(url))).toEqual([
        [familyRule],
        [],
      ])
      expect(
        apiGet.mock.calls.map(([url]) => paramsFor(url).get('locale'))
      ).toEqual([configuredLang, configuredLang])
    }
  )

  it('clears results across a new account even if the Everybody request has the same URL', async () => {
    const previous = deferred()
    const apiGet = vi.fn(async url => apiResponse(url))
    apiGet.mockImplementationOnce(() => previous.promise)
    const {view} = open({apiGet, linkedPerson: null})
    await paint(view)
    view.appState = {...view.appState, auth: memberAuth('wren')}
    await paint(view)
    expect(apiGet).toHaveBeenCalledTimes(2)
    expect(apiGet.mock.calls[0]).toEqual(apiGet.mock.calls[1])
    previous.finish(payload([row('I999', 'Private prior result')]))
    await paint(view)
    expect(names(view)).toEqual(['Rowan', 'Wren', 'Ash'])
  })

  it('does not request the previous account or link during a stale-data refresh', async () => {
    const {view, apiGet} = open()
    await paint(view)
    view.appState = {
      ...view.appState,
      auth: memberAuth('wren'),
      linkedPerson: relative,
    }
    view.handleUpdateStaleData()
    expect(apiGet).toHaveBeenCalledTimes(1)
    await paint(view)
    expect(apiGet).toHaveBeenCalledTimes(2)
    expect(rulesFor(last(apiGet))).toEqual([
      {...familyRule, values: [relative.gramps_id]},
    ])
  })

  it.each([MY_FAMILY, EVERYONE])(
    'reads the newly saved relative once when returning to %s as the save completes',
    async scope => {
      const newRelative = row('I004', 'Lark')
      let saved = false
      const apiGet = vi.fn(async url => {
        const {data} = apiResponse(url)
        return payload(saved ? [...data, newRelative] : data)
      })
      const {view} = open({apiGet})
      const key = ownFamilyPreferenceKey(view.appState)
      rememberOwnFamilyChoice(key, scope === MY_FAMILY ? EVERYONE : MY_FAMILY)
      await paint(view)
      view.active = false
      await paint(view)
      rememberOwnFamilyChoice(key, scope)
      apiGet.mockClear()
      saved = true
      view.active = true
      window.dispatchEvent(new Event('db:changed'))
      await paint(view)
      expect(apiGet.mock.calls.map(([url]) => rulesFor(url))).toEqual([
        scope === MY_FAMILY ? [familyRule] : [],
      ])
      expect(names(view)).toContain('Lark')
    }
  )

  it('loads the configured home person on Home after skipping it on People', async () => {
    const load = GrampsJs.prototype._loadHomePersonInfo
    const apiGet = vi.fn(async () => payload([outsider]))
    const app = {
      appState: {
        path: {page: 'people'},
        settings: {homePerson: outsider.gramps_id},
        auth: memberAuth(),
        apiGet,
      },
    }
    load.call(app)
    expect(apiGet).not.toHaveBeenCalled()
    expect(app._homePersonLoadDeferred).toBe(true)
    app.appState.path = {page: 'home'}
    load.call(app)
    await Promise.resolve()
    expect(apiGet).toHaveBeenCalledTimes(1)
    expect(paramsFor(last(apiGet)).get('gramps_id')).toBe(outsider.gramps_id)
    expect(app._homePersonDetails).toEqual(outsider)
    expect(app._homePersonLoadDeferred).toBe(false)
  })
})
