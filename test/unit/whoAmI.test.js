import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {GrampsJs} from '../../src/GrampsJs.js'
import {relationshipsFor} from '../../src/companionIntroduction.js'
import {listReader} from '../../src/paging.js'
import {
  clearAllIdentityDrafts,
  openQuestionDrafts,
  readIdentityDraft,
  saveIdentityDraft,
} from '../../src/identityDraft.js'
import '../../src/components/GrampsjsCompanionClaim.js'
import '../../src/components/GrampsjsMemberHome.js'
import '../../src/components/GrampsjsOwnPageBar.js'
import '../../src/views/GrampsjsViewIdentity.js'
import '../../src/views/GrampsjsViewReview.js'
import {appState, mount, reply} from './companionFixtures.js'
import english from '../../lang/en.json'

// All names are invented.
const card = (handle, more = {}) => ({
  handle,
  gramps_id: `I-${handle}`,
  name: 'Rowan Reed',
  first_name: 'Rowan',
  gender: 'male',
  born: null,
  died: null,
  dead: false,
  parents: [],
  partners: [],
  also: [],
  picture: null,
  ...more,
})
const older = card('older', {born: 1965, parents: ['Theo Reed', 'Ina Moss']})
const younger = card('younger', {born: 1996, partners: ['Mia Hale']})
const auth = {
  ...appState.auth,
  claims: {tree: 'synthetic-tree', sub: 'member'},
}
const member = {
  ...appState,
  auth,
  identity: {verified_link: false, claim: null},
  apiGet: vi.fn(async () => ({data: {full_name: 'Pia Lark-Reed'}})),
}

let answers
let posts
beforeEach(() => {
  answers = {guesses: [older, younger], found: [], more: false}
  posts = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url, options) => {
      const path = url.replace('/companion/api', '')
      const body = JSON.parse(options.body ?? 'null')
      if (path === '/me/identity/people') {
        if (answers.offline) return Promise.reject(new TypeError('offline'))
        const people = body.find ? answers.found : answers.guesses
        return reply({people, more: Boolean(body.find) && answers.more})
      }
      posts.push([path, body])
      return answers.post?.(path, body) ?? reply({}, 503)
    })
  )
})

afterEach(() => {
  document.body.replaceChildren()
  sessionStorage.clear()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const open = async (identity = member.identity) => {
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: {...member, identity},
  })
  await view.updateComplete
  const root = view.renderRoot
  return {
    view,
    root,
    picker: () => root.querySelector('grampsjs-person-picker').renderRoot,
    heading: () => root.querySelector('h1').textContent.trim(),
  }
}
const cards = async page => {
  await vi.waitFor(() =>
    expect(page.picker().querySelector('.card')).toBeTruthy()
  )
  return [...page.picker().querySelectorAll('.card')]
}
const type = async (page, words) => {
  await vi.waitFor(() =>
    expect(page.picker().querySelector('input')).toBeTruthy()
  )
  const input = page.picker().querySelector('input')
  input.value = words
  input.dispatchEvent(new InputEvent('input'))
}
const says = (page, words) =>
  vi.waitFor(() =>
    expect(page.picker().querySelector('#found').textContent).toContain(words)
  )

it('answers with one tap on a card and one on its button', async () => {
  answers.post = () =>
    reply({
      claim: {id: 3, state: 'claimed', linked: true, person: {name: 'x'}},
    })
  const page = await open()
  const submitted = vi.fn()
  page.view.addEventListener('identity:submitted', submitted)
  expect(page.heading()).toBe('Which one is you?')
  const [first, second] = await cards(page)
  // Two people of one name differ on the card itself.
  expect(first.textContent).toMatch(/Born 1965\s+Parents: Theo Reed and Ina/)
  expect(second.textContent).toMatch(/Born 1996\s+Married to Mia Hale/)
  expect(page.picker().querySelector('.confirm')).toBeNull()
  second.click()
  await vi.waitFor(() =>
    expect(page.picker().querySelector('.confirm')).toBeTruthy()
  )
  expect(second.getAttribute('aria-expanded')).toBe('true')
  // A second tap on the same card does not take the button away.
  second.click()
  await page.view.updateComplete
  page.picker().querySelector('.confirm md-filled-button').click()
  await vi.waitFor(() => expect(submitted).toHaveBeenCalledOnce())
  expect(posts).toEqual([['/me/identity/claim', {person: 'younger'}]])
  expect(submitted.mock.calls[0][0].detail.person).toEqual(younger)
  expect(page.heading()).toBe("You're all set.")
  expect(page.root.textContent).not.toMatch(/wait|confirm/i)
})

it('opens the only guess at once', async () => {
  answers.guesses = [older]
  const page = await open()
  await cards(page)
  await vi.waitFor(() =>
    expect(page.picker().querySelector('.confirm')).toBeTruthy()
  )
})

it('searches while somebody types, and says what it found', async () => {
  answers.guesses = []
  const page = await open()
  await type(page, 'R')
  await says(page, 'Type at least two letters.')
  answers.found = [older, younger]
  answers.more = true
  await type(page, 'Reed')
  await says(page, 'Looking…')
  await says(page, 'Many people have that name. Add a first name.')
  expect(await cards(page)).toHaveLength(2)
  answers.more = false
  await type(page, 'Rowan')
  await says(page, '2 people. Tap your card.')
  answers.found = []
  await type(page, 'Quill')
  await says(page, 'Nobody by that name.')
  answers.offline = true
  await type(page, 'Quill Moss')
  await says(page, "We couldn't look just now. Your words are still here.")
  expect(page.picker().querySelector('input').value).toBe('Quill Moss')
  Object.assign(answers, {offline: false, found: [older], more: false})
  page.picker().querySelector('#search-again').click()
  await says(page, '1 person')
})

it('shows a match below the search even if it stands among the guesses', async () => {
  const page = await open()
  await cards(page)
  expect(page.picker().querySelector('.hint').textContent).toBe(
    'Tap your card.'
  )
  answers.found = [older]
  await type(page, 'Rowan Reed')
  await says(page, '1 person')
  const below = page.picker().querySelectorAll('.search .card')
  expect(below).toHaveLength(1)
  below[0].click()
  await vi.waitFor(() =>
    expect(page.picker().querySelector('.search .confirm')).toBeTruthy()
  )
  expect(page.picker().querySelectorAll('.confirm')).toHaveLength(1)
})

it('finds somebody whom an admin ruled out, and asks again', async () => {
  answers.guesses = []
  answers.found = [{...older, declined: true}]
  answers.post = () =>
    reply({
      claim: {id: 5, state: 'claimed', linked: false, waits_for: 'declined'},
    })
  const page = await open({
    ...member.identity,
    declined: {id: 4, name: 'Rowan Reed'},
  })
  await type(page, 'Rowan Reed')
  await says(page, '1 person')
  ;(await cards(page))[0].click()
  await vi.waitFor(() =>
    expect(page.picker().querySelector('.confirm p')?.textContent.trim()).toBe(
      "An admin said this isn't you. Ask us to look again."
    )
  )
  const ask = page.picker().querySelector('.confirm md-filled-button')
  expect(ask.textContent.trim()).toBe('Ask us to look again')
  ask.click()
  await vi.waitFor(() => expect(page.heading()).toBe("We'll sort it out."))
  expect(posts).toEqual([['/me/identity/claim', {person: 'older'}]])
})

it('offers help in its own words after two choices', async () => {
  const page = await open({
    ...member.identity,
    claim: {state: 'claimed', linked: false, waits_for: 'help', person: older},
  })
  expect(page.heading()).toBe('Let us help you find your place.')
  expect(page.root.textContent).toContain("We'll be in touch today.")
  expect(page.root.textContent).not.toContain('already signed in')
})

it('asks other relatives how exactly, and one line more', async () => {
  answers.post = () =>
    reply({introduction: {id: 'intro-2', state: 'open', name: 'Pia'}}, 201)
  const page = await open()
  await cards(page)
  page.root.querySelector('#not-there').click()
  await vi.waitFor(() => expect(page.heading()).toContain('closest relative'))
  ;(await cards(page))[0].click()
  await vi.waitFor(() => expect(page.root.querySelector('form')).toBeTruthy())
  const form = page.root.querySelector('form')
  await vi.waitFor(() => expect(form.elements.name.value).toBe('Pia'))
  expect(form.querySelector('[name=wide]')).toBeNull()
  form.querySelector('[value=other]').click()
  await vi.waitFor(() =>
    expect(form.querySelectorAll('[name=wide]')).toHaveLength(8)
  )
  form.querySelector('[value="Niece or nephew"]').click()
  form.elements.line.value = 'My mother is Mia.'
  form.elements.line.dispatchEvent(new InputEvent('input', {bubbles: true}))
  form.requestSubmit()
  await vi.waitFor(() => expect(posts).toHaveLength(1))
  expect(posts[0][1]).toMatchObject({
    relation: 'other',
    note: 'Niece or nephew. My mother is Mia.',
  })
})

it('forgets typed words at sign-out, but not at an expired session', () => {
  saveIdentityDraft(auth, {find: 'Rowan'})
  sessionStorage.setItem('other', 'stays')
  clearAllIdentityDrafts()
  expect(readIdentityDraft(auth)).toEqual({})
  expect(sessionStorage.getItem('other')).toBe('stays')
})

it.each(['this tab', 'another tab'])(
  'clears every stored answer draft when the reader signs out in %s',
  tab => {
    const accounts = ['rowan', 'briar'].map(sub =>
      JSON.stringify([sub, 'tree'])
    )
    accounts.forEach(account =>
      openQuestionDrafts.save(account, {hill: 'A draft'})
    )
    const app = shell({
      style: {},
      _historyPoller: {stop: vi.fn()},
      appState: {
        ...member,
        auth: {
          ...auth,
          unpinTree: vi.fn(),
          isSessionCurrent: () => false,
          adoptSameAccountSession: () => false,
          invalidate: vi.fn(),
        },
        clearSessionState: vi.fn(),
      },
    })
    vi.spyOn(window.location, 'replace').mockImplementation(() => {})
    if (tab === 'this tab') GrampsJs.prototype._handleLogout.call(app)
    else GrampsJs.prototype._checkTabSession.call(app)
    accounts.forEach(account =>
      expect(openQuestionDrafts.read(account)).toEqual({})
    )
  }
)

it('notices on focus that another tab said who this is', async () => {
  let profile = {verified_link: false, person_handle: null}
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply(profile))
  )
  const {_refreshIdentity: refresh} = GrampsJs.prototype
  const app = shell()
  app.appState.linkedPerson = null
  await refresh.call(app)
  expect(app._loadIdentity).not.toHaveBeenCalled()
  profile = {verified_link: true, person_handle: 'older'}
  // Not more often than every few seconds
  await refresh.call(app)
  expect(fetch).toHaveBeenCalledOnce()
  app._identityRefreshedAt = 0
  await refresh.call(app)
  expect(app._loadIdentity).toHaveBeenCalledOnce()
  expect(app._loadLinkedPerson).toHaveBeenCalledOnce()
})

it.each([
  ['focus', {picture: false}],
  ['focus', undefined],
  ['identity', undefined],
])(
  'ignores an older %s profile after a newer focus response sets features to %j',
  async (reader, features) => {
    const first = Promise.withResolvers()
    const second = Promise.withResolvers()
    const profiles = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    vi.stubGlobal('fetch', url =>
      url.endsWith('/me')
        ? profiles()
        : reply({verified_link: false, required: true})
    )
    const app = shell()
    app.appState.companionFeatures = {picture: true}
    const {_refreshIdentity: refresh, _loadIdentity: load} = GrampsJs.prototype
    const older = (reader === 'focus' ? refresh : load).call(app)
    await vi.waitFor(() => expect(profiles).toHaveBeenCalledOnce())
    app._identityRefreshedAt = 0
    const newer = refresh.call(app)
    await vi.waitFor(() => expect(profiles).toHaveBeenCalledTimes(2))

    second.resolve(await reply({verified_link: false, features}))
    await newer
    expect(app.appState.companionFeatures).toEqual(features)
    first.resolve(
      await reply({verified_link: false, features: {picture: true}})
    )
    await older
    expect(app.appState.companionFeatures).toEqual(features)
  }
)

it('shows eight of many at first', async () => {
  answers.guesses = []
  answers.found = Array.from({length: 12}, (_, n) => card(`p${n}`))
  const page = await open()
  await type(page, 'Reed')
  await vi.waitFor(async () => expect(await cards(page)).toHaveLength(8))
  page.picker().querySelector('.more').click()
  await vi.waitFor(async () => expect(await cards(page)).toHaveLength(12))
})

it('adds somebody who is not there with a relative, a chip and a name it knows', async () => {
  answers.post = () =>
    reply(
      {
        introduction: {
          id: 'intro-1',
          state: 'open',
          name: 'Pia Lark-Reed',
          relative: {handle: 'older', name: 'Rowan Reed'},
        },
      },
      201
    )
  const page = await open()
  await cards(page)
  page.root.querySelector('#not-there').click()
  await vi.waitFor(() =>
    expect(page.heading()).toBe('Who is your closest relative here?')
  )
  const [relative] = await cards(page)
  relative.click()
  await vi.waitFor(() => expect(page.root.querySelector('form')).toBeTruthy())
  const form = page.root.querySelector('form')
  expect(form.querySelector('select')).toBeNull()
  expect(page.root.querySelector('legend').textContent).toBe('Rowan Reed is my')
  expect(
    [...form.querySelectorAll('[name=relation]')].map(x => x.value)
  ).toEqual(['father', 'brother', 'husband', 'son', 'other'])
  await vi.waitFor(() => expect(form.elements.name.value).toBe('Pia'))
  expect(form.elements.last_name.value).toBe('Lark-Reed')
  form.requestSubmit()
  await page.view.updateComplete
  const error = page.root.querySelector('#identity-error')
  expect(error.textContent.trim()).toBe('Tap how you are related.')
  expect(posts).toEqual([])
  form.querySelector('[value=father]').click()
  form.requestSubmit()
  await vi.waitFor(() => expect(page.heading()).toBe('Thank you, Pia!'))
  expect(posts).toEqual([
    [
      '/me/introductions',
      {
        relative: 'older',
        relation: 'father',
        name: 'Pia Lark-Reed',
        birth_year: null,
        note: null,
      },
    ],
  ])
  expect(page.root.textContent).toContain("We'll add you beside Rowan Reed.")
  expect(page.root.querySelector('[href="/person/I-older"]')).toBeTruthy()
  expect(readIdentityDraft(auth)).toEqual({})
})

it('offers every relationship if the tree does not know the gender', () => {
  expect(relationshipsFor(null)).toHaveLength(9)
  expect(relationshipsFor('female')).toContain('mother')
  expect(relationshipsFor('female')).not.toContain('father')
})

it('keeps the words through a failure, Back and a reload', async () => {
  let page = await open()
  await cards(page)
  page.root.querySelector('#not-there').click()
  await vi.waitFor(() => expect(page.heading()).toContain('closest relative'))
  ;(await cards(page))[0].click()
  await vi.waitFor(() => expect(page.root.querySelector('form')).toBeTruthy())
  let form = page.root.querySelector('form')
  await vi.waitFor(() => expect(form.elements.name.value).toBe('Pia'))
  form.querySelector('[value=brother]').click()
  form.elements.last_name.value = 'Oakes'
  form.elements.last_name.dispatchEvent(
    new InputEvent('input', {bubbles: true})
  )
  form.requestSubmit()
  await vi.waitFor(() =>
    expect(page.root.querySelector('#identity-error').textContent).toContain(
      'Nothing is lost.'
    )
  )
  expect(form.elements.last_name.value).toBe('Oakes')
  // Choosing another relative never sends the form.
  expect(page.root.querySelector('#back').type).toBe('button')
  document.body.replaceChildren()
  page = await open()
  await vi.waitFor(() => expect(page.root.querySelector('form')).toBeTruthy())
  form = page.root.querySelector('form')
  expect(form.elements.last_name.value).toBe('Oakes')
  expect(form.querySelector('[value=brother]').checked).toBe(true)
  page.root.querySelector('#back').click()
  await vi.waitFor(() => expect(page.heading()).toContain('closest relative'))
})

it('forgets the draft of another account in the same tab', async () => {
  const page = await open()
  await type(page, 'Rowan')
  await vi.waitFor(() => expect(readIdentityDraft(auth).find).toBe('Rowan'))
  const other = {claims: {...auth.claims, sub: 'second'}}
  expect(readIdentityDraft(other)).toEqual({})
})

it.each([
  ['taken', 'Somebody already signed in as Rowan Reed.'],
  ['declined', "We'll ask in the family about Rowan Reed."],
])('lets somebody whose claim waits go on (%s)', async (reason, words) => {
  const page = await open({
    ...member.identity,
    claim: {state: 'claimed', linked: false, waits_for: reason, person: older},
  })
  expect(page.heading()).toBe("We'll sort it out.")
  expect(page.root.textContent).toContain(words)
  expect(page.root.querySelector('#leave').textContent.trim()).toBe(
    'Look around'
  )
  page.root.querySelector('#again').click()
  await vi.waitFor(() => expect(page.heading()).toBe('Which one is you?'))
})

it('asks again kindly after an admin said no', async () => {
  const page = await open({
    ...member.identity,
    declined: {id: 4, name: 'Rowan Reed'},
  })
  expect(page.root.querySelector('.note').textContent.trim()).toBe(
    'It turns out that Rowan Reed is somebody else. Could you look once more?'
  )
  expect(await cards(page)).toHaveLength(2)
})

it('says that the dead cannot be chosen', async () => {
  answers.post = () => reply({error: 'person_died'}, 422)
  answers.guesses = [older]
  const page = await open()
  await vi.waitFor(() =>
    expect(page.picker().querySelector('.confirm')).toBeTruthy()
  )
  page.picker().querySelector('.confirm md-filled-button').click()
  await vi.waitFor(() =>
    expect(page.root.querySelector('#identity-error').textContent).toContain(
      'The tree says that Rowan Reed has died.'
    )
  )
})

const shell = (extra = {}) => ({
  appState: {...member, path: {page: 'home'}},
  _identityRequest: 0,
  _identityKey: GrampsJs.prototype._identityKey,
  _handleNav: vi.fn(),
  _loadLinkedPerson: vi.fn(),
  _loadIdentity: vi.fn(),
  _openOwnPage: GrampsJs.prototype._openOwnPage,
  _updateAppState(change) {
    this.appState = {...this.appState, ...change}
  },
  ...extra,
})

it.each([undefined, {picture: false}, {picture: true}])(
  'offers identity on sign-in while the link is still loading with switches %j',
  async features => {
    const linked = Promise.withResolvers()
    vi.stubGlobal('fetch', url =>
      url.endsWith('/me')
        ? reply({verified_link: false, features})
        : reply({verified_link: false, required: true})
    )
    const app = shell({
      isConnected: true,
      updateComplete: Promise.resolve(),
      setPermissions: vi.fn(),
      _loadTreeConfig: vi.fn(),
      _loadLinkedPerson: () => linked.promise,
      _loadIdentity: GrampsJs.prototype._loadIdentity,
      appState: {
        ...member,
        path: {page: 'home'},
        identity: undefined,
        linkedPerson: undefined,
        loadActiveTasks: vi.fn(),
      },
    })
    GrampsJs.prototype._setReady.call(app)
    try {
      await vi.waitFor(() =>
        expect(app._handleNav).toHaveBeenCalledWith({
          detail: {path: 'identity'},
        })
      )
      expect(app.appState.linkedPerson).toBeUndefined()
    } finally {
      app.isConnected = false
      linked.resolve()
    }
  }
)

it('loads the initial linked person before publishing family picture features', async () => {
  const linked = Promise.withResolvers()
  vi.stubGlobal('fetch', url =>
    url.endsWith('/me')
      ? reply({verified_link: false, features: {picture: true}})
      : reply({verified_link: false, required: false})
  )
  const app = shell({
    isConnected: true,
    updateComplete: Promise.resolve(),
    setPermissions: vi.fn(),
    _loadTreeConfig: vi.fn(),
    appState: {...member, identity: undefined, loadActiveTasks: vi.fn()},
    async _loadLinkedPerson() {
      this._updateAppState({linkedPerson: await linked.promise})
    },
    _loadIdentity: GrampsJs.prototype._loadIdentity,
  })

  GrampsJs.prototype._setReady.call(app)
  await vi.waitFor(() =>
    expect(app.appState.identity?.verified_link).toBe(false)
  )
  expect(app.appState.companionFeatures).toBeUndefined()
  linked.resolve(older)
  await vi.waitFor(() =>
    expect(app.appState.companionFeatures).toEqual({picture: true})
  )
  expect(app.appState.linkedPerson).toBe(older)
})

it('enables the picture after the reader leaves identity while their link is loading', async () => {
  const linked = Promise.withResolvers()
  vi.stubGlobal('fetch', url =>
    url.endsWith('/me')
      ? reply({verified_link: false, features: {picture: true}})
      : reply({verified_link: false, required: true})
  )
  const app = shell({
    isConnected: true,
    updateComplete: Promise.resolve(),
    setPermissions: vi.fn(),
    _loadTreeConfig: vi.fn(),
    _disableEditMode: vi.fn(),
    _closeDrawer: vi.fn(),
    _loadIdentity: GrampsJs.prototype._loadIdentity,
    async _loadLinkedPerson() {
      this._updateAppState({linkedPerson: await linked.promise})
    },
    _handleNav({detail: {path}}) {
      GrampsJs.prototype._loadPage.call(
        this,
        path === 'home' ? '/' : '/' + path
      )
    },
    appState: {
      ...member,
      path: {page: 'home'},
      identity: undefined,
      linkedPerson: undefined,
      loadActiveTasks: vi.fn(),
    },
  })
  GrampsJs.prototype._setReady.call(app)
  await vi.waitFor(() => {
    expect(app.appState.path.page).toBe('identity')
    expect(app.appState.identity?.verified_link).toBe(false)
  })
  GrampsJs.prototype._leaveIdentity.call(app)
  expect(app.appState.path.page).toBe('home')
  linked.resolve(null)
  await vi.waitFor(() =>
    expect(app.appState.companionFeatures).toEqual({picture: true})
  )
})

it('publishes initial picture features together with the settled identity grant', async () => {
  const identity = Promise.withResolvers()
  const readIdentity = vi.fn(() => identity.promise)
  vi.stubGlobal('fetch', url =>
    url.endsWith('/me')
      ? reply({verified_link: false, features: {picture: true}})
      : readIdentity()
  )
  const app = shell({
    appState: {...member, linkedPerson: older, identity: undefined},
  })
  const load = GrampsJs.prototype._loadIdentity.call(app, true)
  await vi.waitFor(() => expect(readIdentity).toHaveBeenCalledOnce())
  expect(app.appState.companionFeatures).toBeUndefined()
  identity.resolve(await reply({verified_link: false, required: false}))
  await load
  expect(app.appState.identity.verified_link).toBe(false)
  expect(app.appState.companionFeatures).toEqual({picture: true})
})

it('keeps the linked person when a second batch save interrupts its refresh', async () => {
  const people = Promise.withResolvers()
  const apiGet = vi.fn(url =>
    url === '/api/users/-/'
      ? Promise.resolve({data: {person_handle: older.handle}})
      : people.promise
  )
  const app = shell({
    appState: {
      ...member,
      dbInfo: {gramps_webapi: {version: '3.27.0'}},
      linkedPerson: older,
      apiGet: listReader(apiGet, auth),
    },
    _linkedPersonGeneration: 0,
    _loadLinkedPerson: GrampsJs.prototype._loadLinkedPerson,
    _setHomePersonFromLink: vi.fn(),
  })

  // The first save's metadata response has started reading the linked person.
  const refresh = app._loadLinkedPerson()
  await vi.waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2))
  // The second save retires the list before its metadata response can start
  // a newer linked-person refresh.
  window.dispatchEvent(new Event('db:changed'))
  people.resolve({data: [older]})
  await refresh
  expect(app.appState.linkedPerson).toBe(older)
  expect(app._setHomePersonFromLink).not.toHaveBeenCalled()

  apiGet.mockResolvedValueOnce({data: {person_handle: null}})
  await app._loadLinkedPerson()
  expect(app.appState.linkedPerson).toBeNull()
})

it('keeps the initial scope pending and retries a failed linked-person lookup', async () => {
  const apiGet = vi
    .fn()
    .mockResolvedValueOnce({error: 'Network error'})
    .mockResolvedValueOnce({data: {person_handle: older.handle}})
    .mockResolvedValueOnce({data: [older]})
  const app = shell({
    appState: {...member, apiGet, linkedPerson: undefined},
    _linkedPersonGeneration: 0,
    _loadLinkedPerson: GrampsJs.prototype._loadLinkedPerson,
    _setHomePersonFromLink: vi.fn(),
  })

  await app._loadLinkedPerson({checkVersion: false})
  expect(app.appState.linkedPerson).toBeUndefined()
  expect(app.appState.linkedPersonError).toBe(true)
  expect(apiGet).toHaveBeenCalledOnce()

  await app._loadLinkedPerson({checkVersion: false})
  expect(app.appState.linkedPerson).toEqual(older)
  expect(app.appState.linkedPersonError).toBe(false)
  expect(apiGet.mock.calls.map(([url]) => url)).toEqual([
    '/api/users/-/',
    '/api/users/-/',
    expect.stringContaining(`handles=${older.handle}&`),
  ])
})

it('opens the own page with a welcome, and takes it back', async () => {
  const app = shell()
  app.appState.path = {page: 'identity'}
  GrampsJs.prototype._identitySubmitted.call(app, {
    detail: {claim: {linked: true}, person: older},
  })
  await vi.waitFor(() =>
    expect(app._handleNav).toHaveBeenCalledWith({
      detail: {path: 'person/I-older', replace: true},
    })
  )
  expect(app._welcome).toBe('Rowan')
  expect(app._loadLinkedPerson).toHaveBeenCalledOnce()
  await GrampsJs.prototype._identityUndone.call(app)
  expect(app._handleNav).toHaveBeenLastCalledWith({
    detail: {path: 'identity', replace: true},
  })
})

it('retires the withdrawn link before the follow-up reads finish', async () => {
  const read = Promise.withResolvers()
  const app = shell({
    appState: {
      ...member,
      linkedPerson: older,
      identity: {verified_link: true},
    },
    _loadLinkedPerson: () => read.promise,
  })
  const withdraw = GrampsJs.prototype._identityUndone.call(app)
  try {
    expect(app.appState.identity?.verified_link).toBe(false)
    expect(app.appState.linkedPerson).toBeNull()
  } finally {
    read.resolve()
    await withdraw
  }
})

it('offers That’s not me on the own page while it still counts', () => {
  const render = (until, pageId) =>
    GrampsJs.prototype._renderOwnPageBar.call({
      appState: {
        ...member,
        path: {page: 'person', pageId},
        linkedPerson: {gramps_id: 'I-older'},
        identity: {verified_link: true, undo: {claim_id: 3, until}},
      },
    })
  const later = new Date(Date.now() + 60000).toISOString()
  expect(render(later, 'I-older')).not.toBe('')
  expect(render(later, 'I-younger')).toBe('')
  expect(render('2026-01-01T00:00:00Z', 'I-older')).toBe('')
})

it('welcomes by first name and undoes with one tap', async () => {
  answers.post = () => reply({claim: {state: 'withdrawn'}})
  const bar = mount('grampsjs-own-page-bar', {
    appState: member,
    claimId: 3,
    welcome: 'Rowan',
  })
  const undone = vi.fn()
  bar.addEventListener('identity:undone', undone)
  await bar.updateComplete
  expect(bar.renderRoot.querySelector('p').textContent.trim()).toBe(
    "Welcome, Rowan! You're all set."
  )
  bar.renderRoot.querySelector('md-text-button').click()
  await vi.waitFor(() => expect(undone).toHaveBeenCalledOnce())
  expect(posts).toEqual([['/claims/3/withdraw', {}]])
})

it('asks once more on the next visit after an admin said no', async () => {
  const declined = {id: 9, name: 'Rowan Reed'}
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      reply({verified_link: false, required: true, claim: null, declined})
    )
  )
  const app = shell({_loadIdentity: GrampsJs.prototype._loadIdentity})
  localStorage.setItem(app._identityKey(), 'seen')
  await app._loadIdentity(true)
  expect(app._handleNav).toHaveBeenCalledExactlyOnceWith({
    detail: {path: 'identity'},
  })
  await app._loadIdentity(true)
  expect(app._handleNav).toHaveBeenCalledOnce()
})

it.each([
  [{}, 'Find myself in the tree'],
  [{claim: {state: 'claimed'}}, 'Choose somebody else'],
  [{introduction: {state: 'open'}}, 'Look for myself again'],
])('keeps a small reminder on the home page (%j)', async (identity, words) => {
  const home = mount('grampsjs-member-home', {
    appState: {
      ...member,
      apiGet: vi.fn(async () => ({data: []})),
      linkedPerson: null,
      identity,
    },
  })
  await home.updateComplete
  const link = home.renderRoot.querySelector('#fit a')
  expect(link.getAttribute('href')).toBe('/identity')
  expect(link.textContent.trim()).toBe(words)
})

const claim = {
  id: 'claim-3',
  user_id: 'applicant',
  person: {handle: 'older', name: 'Rowan Reed', years: '1965–'},
  author: {display_name: 'Rowan R.'},
  email: 'rowan@example.test',
  state: 'claimed',
}
const holder = {
  user_id: 'earlier',
  display_name: 'Rowan',
  email: 'other@example.test',
}

// The card ignores taps that follow each other within a second.
const calm = () => {
  const {now} = Date
  let ahead = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead)
  return () => {
    ahead += 1001
  }
}
const answerCard = async (more = {}, owner = false) => {
  let version = 1
  answers.post = path => {
    version += 1
    const state = {reject: 'rejected', undo: 'claimed'}[path.split('/').pop()]
    return reply({
      claim: {id: 3, state: state ?? 'confirmed', version: `v${version}`},
    })
  }
  const element = mount('grampsjs-companion-claim', {
    appState: member,
    claim: {...claim, version: 'v1', ...more},
    owner,
  })
  const updated = vi.fn()
  element.addEventListener('companion:claim-updated', updated)
  await element.updateComplete
  const wait = calm()
  const press = async button => {
    element.renderRoot.querySelector(button).click()
    await vi.waitFor(() => expect(element._busy).toBeFalsy())
    await element.updateComplete
  }
  const text = () =>
    element.renderRoot.querySelector('article').textContent.replace(/\s+/g, ' ')
  return {element, updated, press, wait, text}
}

it.each([
  [{}, false, 'confirm', {user_id: 'applicant', person: 'older'}],
  [
    {holder},
    true,
    'transfer',
    {user_id: 'applicant', person: 'older', from_user_id: 'earlier'},
  ],
])('confirms with one tap, and undoes it (%j)', async (...row) => {
  const [more, owner, action, body] = row
  const card = await answerCard(more, owner)
  expect(card.text()).toContain('Rowan R. says they are Rowan Reed.')
  await card.press('#confirm')
  expect(card.text()).toContain("You linked Rowan R.'s sign-in to Rowan Reed.")
  card.wait()
  await card.press('#undo')
  expect(card.text()).toContain('Rowan R. says they are Rowan Reed.')
  expect(posts).toEqual([
    [`/claims/claim-3/${action}`, {...body, version: 'v1'}],
    ['/claims/claim-3/undo', {version: 'v2'}],
  ])
  // Undo gave the claim a new version.
  card.wait()
  await card.press('#confirm')
  expect(posts[2][1].version).toBe('v3')
})

it('asks once before "Not them", and then offers Undo', async () => {
  const card = await answerCard()
  await card.press('#reject')
  expect(posts).toEqual([])
  expect(card.text()).toContain(
    'Not them? rowan@example.test loses this page until they pick again.'
  )
  card.wait()
  await card.press('#keep')
  card.wait()
  await card.press('#reject')
  card.wait()
  await card.press('#confirm-reject')
  expect(card.text()).toContain('You ruled out Rowan Reed.')
  expect(card.updated.mock.calls[0][0].detail.action).toBe('reject')
  card.wait()
  await card.press('#undo')
  expect(posts.map(([path]) => path)).toEqual([
    '/claims/claim-3/reject',
    '/claims/claim-3/undo',
  ])
})

it('ignores the second tap of a pair', async () => {
  const card = await answerCard()
  await card.press('#reject')
  await card.press('#confirm-reject')
  expect(posts).toEqual([])
  card.wait()
  await card.press('#confirm-reject')
  await card.press('#undo')
  expect(posts).toHaveLength(1)
})

it('keeps the list in place after an answer', () => {
  const view = {_counts: {relatives: 3, parked: 1}, _loadQueue: vi.fn()}
  const {_claimAnswered: answered} = customElements.get(
    'grampsjs-view-review'
  ).prototype
  answered.call(view, {detail: {action: 'reject'}})
  expect(view._counts).toEqual({relatives: 2, parked: 1})
  answered.call(view, {detail: {action: 'undo'}})
  expect(view._counts.relatives).toBe(3)
  expect(view._loadQueue).not.toHaveBeenCalled()
})

it('answers with the newest version after Undo, inside the review list', async () => {
  let version = 1
  const sent = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url, options) => {
      if (url.endsWith('/me')) return reply({role: 4})
      if (options.method !== 'POST') {
        return reply({
          counts: {relatives: 1},
          items: [
            {
              ...claim,
              kind: 'identity',
              state: 'pending',
              past: null,
              version: 'v1',
              changes: [],
              actions: ['confirm', 'reject'],
            },
          ],
        })
      }
      const action = url.split('/').pop()
      sent.push([action, JSON.parse(options.body).version])
      version += 1
      const state = action === 'reject' ? 'rejected' : 'claimed'
      return reply({claim: {id: 3, state, version: `v${version}`}})
    })
  )
  const view = mount('grampsjs-view-review', {
    active: true,
    appState: {...member, permissions: {canEdit: true}},
  })
  const card = () => view.renderRoot.querySelector('grampsjs-companion-claim')
  await vi.waitFor(() => expect(card()).toBeTruthy())
  const wait = calm()
  for (const button of [
    '#reject',
    '#confirm-reject',
    '#undo',
    '#reject',
    '#confirm-reject',
  ]) {
    // one tap after the other
    // eslint-disable-next-line no-await-in-loop
    await vi.waitFor(() =>
      expect(card().renderRoot.querySelector(button)).toBeTruthy()
    )
    wait()
    card().renderRoot.querySelector(button).click()
    // eslint-disable-next-line no-await-in-loop
    await vi.waitFor(() => expect(card()._busy).toBeFalsy())
  }
  await vi.waitFor(() => expect(sent).toHaveLength(3))
  expect(sent).toEqual([
    ['reject', 'v1'],
    ['undo', 'v2'],
    ['reject', 'v3'],
  ])
})

it('says so if the claim changed since the screen showed it', async () => {
  const card = await answerCard()
  answers.post = () => reply({error: 'conflict', claim}, 409)
  await card.press('#confirm')
  expect(card.text()).toContain('This changed meanwhile.')
})

it('shows where a word that was taken back went', async () => {
  const change = (id, more) => ({
    id,
    kind: 'correction',
    person: {name: 'Rowan Reed'},
    proposed: `Name ${id}`,
    reversed: false,
    ...more,
  })
  const card = await answerCard({
    state: 'withdrawn',
    past: 'withdrawn',
    actions: ['seen'],
    changes: [change('9'), change('8')],
  })
  expect(card.text()).toContain(
    'Rowan R. said they were Rowan Reed, then changed their mind.'
  )
  const buttons = () => [
    ...card.element.renderRoot.querySelectorAll('[data-change]'),
  ]
  // The newest change goes first, because it can stand on the others.
  expect(buttons().map(button => button.disabled)).toEqual([false, true])
  await card.press('[data-change="9"]')
  expect(buttons().map(button => button.dataset.change)).toEqual(['8'])
  card.wait()
  await card.press('#seen')
  expect(posts).toEqual([
    ['/items/9/reverse', {}],
    ['/claims/claim-3/seen', {version: 'v1'}],
  ])
  expect(card.text()).toContain('You reviewed the changes for Rowan Reed.')
  expect(card.element.renderRoot.querySelector('#undo')).toBeNull()
})

it('lets an admin take a yes back on the person page', async () => {
  const card = await answerCard({state: 'confirmed', linked: true})
  expect(card.text()).toContain('Rowan R. is signed in as Rowan Reed.')
  expect(card.element.renderRoot.querySelector('#confirm')).toBeNull()
  expect(card.element.renderRoot.querySelector('#reject')).toBeTruthy()
})

it('leaves a person whom somebody has to the owner', async () => {
  const element = mount('grampsjs-companion-claim', {
    appState: member,
    claim: {...claim, holder},
  })
  await element.updateComplete
  expect(element.renderRoot.querySelector('#confirm')).toBeNull()
  expect(element.renderRoot.textContent).toContain(
    'Only the owner can say yes to this.'
  )
  expect(element.renderRoot.querySelector('#reject')).toBeTruthy()
})

it('shows English words as they stand in the code', () => {
  const different = Object.entries(english).filter(
    ([key, text]) => key !== text
  )
  expect(different.map(([key]) => key)).toEqual(['Answer (optional)'])
})
