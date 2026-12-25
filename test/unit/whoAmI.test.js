import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {GrampsJs} from '../../src/GrampsJs.js'
import {relationshipsFor} from '../../src/companionIntroduction.js'
import {readIdentityDraft} from '../../src/identityDraft.js'
import '../../src/components/GrampsjsCompanionClaim.js'
import '../../src/components/GrampsjsMemberHome.js'
import '../../src/components/GrampsjsOwnPageBar.js'
import '../../src/views/GrampsjsViewIdentity.js'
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

it.each([
  ['#confirm', {}, false, 'confirm', {user_id: 'applicant', person: 'older'}],
  ['#reject', {}, false, 'reject', {}],
  [
    '#confirm',
    {holder},
    true,
    'transfer',
    {user_id: 'applicant', person: 'older', from_user_id: 'earlier'},
  ],
])('lets an admin answer with one tap (%s %j)', async (...row) => {
  const [button, more, owner, action, body] = row
  answers.post = () => reply({claim: {...claim, state: 'confirmed'}})
  const element = mount('grampsjs-companion-claim', {
    appState: member,
    claim: {...claim, ...more},
    owner,
  })
  const updated = vi.fn()
  element.addEventListener('companion:claim-updated', updated)
  await element.updateComplete
  expect(element.renderRoot.textContent).toContain(
    'Rowan R. says they are Rowan Reed.'
  )
  element.renderRoot.querySelector(button).click()
  await vi.waitFor(() => expect(updated).toHaveBeenCalledOnce())
  expect(posts).toEqual([[`/claims/claim-3/${action}`, body]])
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
