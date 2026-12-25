import {afterEach, expect, it, vi} from 'vitest'
import '../../src/components/GrampsjsCompanionGuestClaim.js'
import '../../src/components/GrampsjsNewcomer.js'
import {reviewerGuestClaim} from '../../src/companionJoin.js'
import {appState, mount, reply} from './companionFixtures.js'

const person = {
  id: 'claim-one',
  seen: 'digest',
  name: 'Rowan <i>Finch</i>',
  ancestor: 'Aster Finch',
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function open(...answers) {
  const fetch = vi.fn(() => {
    const [body, status] = answers.shift()
    return reply(body, status)
  })
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-newcomer', {appState})
  // Every case starts with the profile and at most one question.
  await new Promise(resolve => {
    setTimeout(resolve, 20)
  })
  await view.updateComplete
  const shown = text =>
    vi.waitFor(() => expect(view.renderRoot.textContent).toContain(text))
  return {view, fetch, shown, root: view.renderRoot}
}
const paths = fetch =>
  fetch.mock.calls.map(([url]) => url.replace('/companion/api', ''))

it('asks nothing and shows nothing unless the server offers it', async () => {
  const {fetch, root} = await open([{role: 1, verified_link: true}])
  expect(paths(fetch)).toEqual(['/me'])
  expect(root.textContent.trim()).toBe('')
})

it('stays away when nobody waits or the request fails', async () => {
  for (const answer of [[{newcomer: null}], [{}, 503]]) {
    // each case mounts its own card
    // eslint-disable-next-line no-await-in-loop
    const {root} = await open([{may_know_newcomers: true}], answer)
    expect(root.textContent.trim()).toBe('')
  }
})

it('asks about one person, sends the answer and offers the next', async () => {
  const {fetch, root, shown} = await open(
    [{may_know_newcomers: true}],
    [{newcomer: person}],
    [{newcomer: {...person, id: 'two', name: 'Next Person', ancestor: null}}]
  )
  await shown('Rowan <i>Finch</i> would like to join the family tree.')
  expect(root.textContent).toContain(
    'They chose Aster Finch as their ancestor.'
  )
  expect(root.querySelector('i')).toBeNull()
  expect(
    [...root.querySelectorAll('md-outlined-button')].map(b =>
      b.textContent.trim()
    )
  ).toEqual(['I know them', "I don't"])
  root.querySelector('[data-answer=no]').click()
  await shown('Thanks. The family admins can see your answer.')
  await shown('Next Person would like to join the family tree.')
  expect(root.textContent).not.toContain('They chose')
  expect(paths(fetch)[2]).toBe('/me/newcomer/answer')
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
    id: 'claim-one',
    seen: 'digest',
    answer: 'no',
  })
})

it('lets a relative skip the question, and says so', async () => {
  const {fetch, root, shown} = await open(
    [{may_know_newcomers: true}],
    [{newcomer: person}],
    [{newcomer: null}]
  )
  await shown('Not sure? Skip it, and nobody is told.')
  root.querySelector('[data-answer=skip]').click()
  await shown('Skipped.')
  expect(root.textContent).not.toContain('Thanks')
  expect(root.querySelector('.actions')).toBeNull()
  expect(JSON.parse(fetch.mock.calls[2][1].body).answer).toBe('skip')
})

it('says so when an admin was quicker', async () => {
  const {root, shown} = await open(
    [{may_know_newcomers: true}],
    [{newcomer: person}],
    [{error: 'conflict'}, 409],
    [{may_know_newcomers: true}],
    [{newcomer: null}]
  )
  await shown('Rowan')
  root.querySelector('[data-answer=yes]').click()
  await shown('This has already been taken care of. Thanks.')
  expect(root.querySelector('md-outlined-button')).toBeNull()
})

it('shows an admin what relatives said, and nothing without answers', async () => {
  const card = {
    id: 'claim-one',
    version: 1,
    state: 'open',
    user_id: 'synthetic-uuid',
    name: 'Rowan Finch',
    actions: [],
  }
  const review = async value => {
    const view = mount('grampsjs-companion-guest-claim', {
      appState: {...appState, permissions: {canEdit: true}},
      claim: reviewerGuestClaim(value),
    })
    await view.updateComplete
    return view.renderRoot
  }
  const root = await review({
    ...card,
    relatives_say: [
      {name: 'Ada Finch', answer: 'yes', at: 'x'},
      {name: 'Otto Oak', answer: 'no', at: 'x'},
      {name: 'Broken'},
    ],
  })
  expect(
    [...root.querySelectorAll('#relatives-say li')].map(li =>
      li.textContent.trim()
    )
  ).toEqual(['Ada Finch knows them', "Otto Oak doesn't know them"])
  expect((await review(card)).textContent).not.toContain('What relatives say')
  expect((await review(card)).textContent).not.toContain('We ask no relatives')
  expect(
    (await review({...card, relatives_not_asked: true})).textContent
  ).toContain('We ask no relatives about this person')
})
