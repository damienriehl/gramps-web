import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {render} from 'lit'
import {create} from 'd3-selection'
import {appendPersonCard} from '../../src/charts/personCard.js'
import {displayDate} from '../../src/displayDate.js'
import {findPerson} from '../../src/recordings/format.js'
import '../../src/views/GrampsjsViewAnniversaries.js'
import '../../src/views/GrampsjsViewPerson.js'
import '../../src/views/GrampsjsViewEvent.js'
import '../../src/components/GrampsjsMapStory.js'
import '../../src/components/GrampsjsPersonBox.js'
import '../../src/components/GrampsjsSearchResultList.js'
import '../../src/components/GrampsjsPersonPicker.js'
import '../../src/components/GrampsjsMapTours.js'
import '../../src/components/GrampsjsStoryCredits.js'
import {
  appState,
  item,
  mount,
  reply,
  stubCompanion,
} from './companionFixtures.js'

const flag = {living_birth_dates_month: true}
const state = {...appState, dbInfo: flag}
const date = {dateval: [0, 5, 1990, false], year: 1990, sortval: 2448013}
const birth = (id, name, day = 0) => ({
  handle: id,
  gramps_id: id,
  type: {value: 12},
  backlinks: {},
  extended: {},
  date: {...date, dateval: [day, 5, 1990, false]},
  profile: {
    date: day ? '1990-05-17' : 'May 1990',
    summary: 'Birth of ' + name,
    participants: {families: [], people: [{role: 'Primary', person: {name}}]},
  },
})
const person = {
  handle: 'P1',
  gramps_id: 'I1',
  birth_ref_index: 0,
  profile: {
    name_given: 'Mira',
    name_surname: 'Vale',
    birth: {date: 'May 1990'},
    events: [{date: 'May 1990'}],
  },
  extended: {events: [birth('E1', 'Mira')]},
  primary_name: {first_name: 'Mira', surname_list: []},
  alternate_names: [],
  backlinks: {},
}
const question =
  'This replaces a full birth date with a less exact one. Save anyway?'
const refusal =
  'We already have this month and year. Add the day if you know it.'
const proposal = item({
  actions: ['accept'],
  current: '1990-05-17',
  proposed: 'May 1990',
})
const shown = template => {
  const root = document.createElement('div')
  render(template, root)
  return root.textContent
}
function checkMonth(text) {
  expect(text).toContain('May 1990')
  expect(text).not.toMatch(/\b[01] May|May [01],|NaN/)
}

beforeEach(() => {
  document.documentElement.lang = 'en'
  stubCompanion(() => reply({items: []}))
})
afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const homeUrl = '/api/anniversaries/home/?date=2026-05-17&locale=en'
const birthday = (id, name) => ({gramps_id: id, name, date: '1990-05-00'})
const day = {
  gramps_id: 'E2',
  title: 'Birth of Tess',
  date: '1990-05-17',
  year: 1990,
  place: '',
}
const home = (birthdays, total = birthdays?.length ?? null, today = [day]) => ({
  data: {today, birthdays, birthdays_total: total},
})

async function panel(apiGet, dbInfo = flag) {
  vi.useFakeTimers({toFake: ['Date'], now: new Date(2026, 4, 17)})
  const view = mount('grampsjs-view-anniversaries', {
    appState: {...state, dbInfo, apiGet},
  })
  await vi.waitFor(() => expect(view.loading).toBe(false))
  await view.updateComplete
  expect(apiGet.mock.calls).toEqual([[homeUrl, {background: true}]])
  return view
}

it('shows the full day list and only the returned month births in server order', async () => {
  const apiGet = vi.fn(async () =>
    home([birthday('E5', 'Bela'), birthday('E1', 'Mira')])
  )
  const view = await panel(apiGet)
  const lists = view.renderRoot.querySelectorAll('md-list')
  const ids = list =>
    [...list.querySelectorAll('md-list-item')].map(row =>
      row.getAttribute('href')
    )
  expect(ids(lists[0])).toEqual(['/event/E2'])
  expect(ids(lists[1])).toEqual(['/event/E5', '/event/E1'])
  expect(lists[1].textContent).toMatch(/Bela[\s\S]*Mira/)
  checkMonth(lists[1].textContent)
  expect(lists[1].querySelector('grampsjs-timedelta, .years')).toBeNull()
})

const names = total =>
  Array.from({length: total}, (_, i) =>
    birthday(`E${i}`, `Name ${String(i).padStart(2, '0')}`)
  )

it.each([10, 11, 60])('shows ten of %s birthdays, then all', async total => {
  const month = names(total)
  const apiGet = vi
    .fn()
    .mockResolvedValueOnce(home(month.slice(0, 10), total, []))
    .mockResolvedValueOnce(home(month, total, []))
  const view = await panel(apiGet)
  const root = view.renderRoot
  expect(root.querySelectorAll('md-list-item')).toHaveLength(10)
  const button = root.querySelector('#all-birthdays')
  if (total === 10) {
    expect(button).toBeNull()
    return
  }
  expect(button.textContent.trim()).toBe(`Show all ${total}`)
  const focus = vi.spyOn(
    root.querySelector('md-list-item').constructor.prototype,
    'focus'
  )
  button.click()
  await vi.waitFor(() =>
    expect(root.querySelectorAll('md-list-item')).toHaveLength(total)
  )
  expect(apiGet.mock.calls[1]).toEqual([
    homeUrl + '&birthdays=all',
    {background: true},
  ])
  expect(root.querySelector('#all-birthdays')).toBeNull()
  expect(focus.mock.contexts.at(-1)).toBe(
    root.querySelectorAll('md-list-item')[10]
  )
  expect(root.activeElement ?? document.activeElement).toBeTruthy()
})

it.each([false, undefined, true])(
  'hides a null birthday list when the flag is %s',
  async enabled => {
    const view = await panel(
      vi.fn(async () => home(null)),
      {living_birth_dates_month: enabled}
    )
    expect(view.renderRoot.textContent).not.toContain('Birthdays this month')
    expect(view.renderRoot.textContent).toContain('Birth of Tess')
  }
)

it('blocks a double press, keeps ten on failure and allows retry', async () => {
  let finish
  const apiGet = vi
    .fn()
    .mockResolvedValueOnce(home(names(10), 11))
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce(home(names(11)))
  const view = await panel(apiGet)
  const onError = vi.fn()
  view.addEventListener('grampsjs:error', onError)
  const button = view.renderRoot.querySelector('#all-birthdays')
  button.click()
  button.click()
  await view.updateComplete
  expect(button.disabled).toBe(true)
  expect(apiGet).toHaveBeenCalledTimes(2)
  finish({error: 'Unavailable', errorDetail: {status: 503}})
  await vi.waitFor(() => expect(button.disabled).toBe(false))
  expect(onError.mock.calls[0][0].detail).toEqual({
    message: 'Unavailable',
    detail: {status: 503},
  })
  expect(
    view.renderRoot.querySelectorAll('.birthdays md-list-item')
  ).toHaveLength(10)
  button.click()
  await vi.waitFor(() =>
    expect(
      view.renderRoot.querySelectorAll('.birthdays md-list-item')
    ).toHaveLength(11)
  )
})

it('reloads both lists when Show all is pressed after midnight', async () => {
  const apiGet = vi
    .fn()
    .mockResolvedValueOnce(home(names(10), 11))
    .mockResolvedValueOnce(home([], 0, []))
  const view = await panel(apiGet)
  vi.setSystemTime(new Date(2026, 4, 18))
  view.renderRoot.querySelector('#all-birthdays').click()
  await vi.waitFor(() =>
    expect(view.renderRoot.querySelectorAll('p')).toHaveLength(2)
  )
  expect(apiGet.mock.calls[1]).toEqual([
    homeUrl.replace('17', '18'),
    {background: true},
  ])
})

it('ignores a late expansion after the day changes', async () => {
  let finish
  const apiGet = vi
    .fn()
    .mockResolvedValueOnce(home(names(10), 11))
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce(home(null, null, []))
  const view = await panel(apiGet)
  view.renderRoot.querySelector('#all-birthdays').click()
  vi.setSystemTime(new Date(2026, 4, 18))
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => expect(view.renderRoot.textContent).toContain('None.'))
  finish(home(names(11)))
  await Promise.resolve()
  await view.updateComplete
  expect(view.renderRoot.querySelectorAll('md-list-item')).toHaveLength(0)
  expect(view.renderRoot.textContent).not.toContain('Birthdays this month')
})

it.each(['event', 'person'])(
  'asks once for a less exact %s save and repeats the same data',
  async type => {
    const apiPut = vi
      .fn()
      .mockResolvedValueOnce({
        error: 'Conflict',
        errorDetail: {
          status: 409,
          response: {error: {code: 409, reason: 'less_exact'}},
        },
      })
      .mockResolvedValueOnce({data: {}})
    const view = document.createElement('grampsjs-view-' + type)
    view.appState = {...state, apiPut}
    view._updateData = vi.fn(async () => {})
    const obj = type === 'event' ? birth('E1', 'Mira') : person
    view._data = obj
    view.grampsId = obj.gramps_id
    view.active = true
    document.body.append(view)
    await view.updateComplete
    const save = view.updateProp(
      obj,
      type,
      type === 'event' ? {date} : {primary_name: {date}}
    )
    await vi.waitFor(() =>
      expect(view.renderRoot.querySelector('md-dialog')?.textContent).toContain(
        question
      )
    )
    expect(apiPut).toHaveBeenCalledTimes(1)
    view.renderRoot.querySelector('md-dialog [value="ok"]').click()
    expect(await save).toBe(true)
    expect(apiPut).toHaveBeenCalledTimes(2)
    const [url, payload, options] = apiPut.mock.calls[0]
    expect(apiPut.mock.calls[1]).toEqual([
      url + '?less_exact=1',
      payload,
      options,
    ])
  }
)

it.each(['cancel', 'again', 'other'])(
  'handles %s without another prompt',
  async mode => {
    const apiPut = vi.fn(async () => ({
      error: 'Conflict',
      errorDetail: {
        status: 409,
        response: {error: {reason: mode === 'other' ? 'stale' : 'less_exact'}},
      },
    }))
    const view = document.createElement('grampsjs-view-event')
    view.appState = {...state, apiPut}
    view._data = birth('E1', 'Mira')
    view.grampsId = 'E1'
    view.active = true
    view._updateData = vi.fn(async () => {})
    document.body.append(view)
    await view.updateComplete
    const save = view.updateLinkedEvent(birth('E1', 'Mira'), {date})
    if (mode !== 'other') {
      await vi.waitFor(() =>
        expect(view.renderRoot.querySelector('md-dialog')).toBeTruthy()
      )
      view.renderRoot
        .querySelector(
          'md-dialog [value="' + (mode === 'cancel' ? 'cancel' : 'ok') + '"]'
        )
        .click()
    }
    expect(await save).toBe(false)
    expect(apiPut).toHaveBeenCalledTimes(mode === 'again' ? 2 : 1)
    expect(view.renderRoot.querySelector('md-dialog')).toBeNull()
  }
)

it('shows the date refusal at the field and the note under the evidence', async () => {
  stubCompanion(() => reply({error: {message: refusal}}, 422))
  const form = mount('grampsjs-companion-suggest', {person, appState: state})
  await form.updateComplete
  form.renderRoot.querySelector('#suggest').click()
  form._target = 'birth.date'
  await form.updateComplete
  const root = form.renderRoot
  expect(
    root.querySelector('[name="source"]').getAttribute('supporting-text')
  ).toContain('Relatives can read this.')
  root.querySelector('[name="date"]').value = 'May 1990'
  root.querySelector('[name="source"]').value = 'A note'
  root
    .querySelector('form')
    .dispatchEvent(new Event('submit', {cancelable: true}))
  await vi.waitFor(() =>
    expect(root.querySelector('[name="date"]').hasAttribute('error')).toBe(true)
  )
  expect(root.querySelector('[name="date"]').hasAttribute('error')).toBe(true)
  expect(root.querySelector('[name="date"]').getAttribute('error-text')).toBe(
    refusal
  )
  expect(root.querySelector('#suggestion-error')).toBeNull()
})

it('asks a relative with the full view before a less exact suggestion', async () => {
  const sent = []
  stubCompanion((url, options) => {
    sent.push(JSON.parse(options.body))
    return sent.length === 1
      ? reply({error: 'less_exact', message: 'Confirm'}, 409)
      : reply({item: item({state: 'applied'}), applied: true}, 201)
  })
  const form = mount('grampsjs-companion-suggest', {person, appState: state})
  await form.updateComplete
  const body = {kind: 'correction', field: 'birth.date', value: 'May 1990'}
  form._send(body)
  await vi.waitFor(() =>
    expect(form.renderRoot.querySelector('md-dialog')).toBeTruthy()
  )
  const asked = {...body, ask_namesakes: true}
  expect(sent).toEqual([asked])
  form.renderRoot.querySelector('md-dialog [value="ok"]').click()
  await vi.waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1]).toEqual({...asked, less_exact: true})
})

it.each([
  ['the person', ['accept', 'reject'], ['accept', 'reject']],
  ['an admin', ['note', 'park', 'accept', 'reject'], []],
  ['another relative', [], []],
])(
  'shows %s what they can decide on the person page',
  async (_who, actions, buttons) => {
    stubCompanion(() => reply({items: [item({actions})]}))
    const list = mount('grampsjs-companion-overlays', {
      items: [item({actions, open_disagreements: 0})],
      appState: state,
    })
    await list.updateComplete
    const inner = list.renderRoot.querySelector('grampsjs-companion-actions')
    await inner?.updateComplete
    const found = [
      ...(inner?.renderRoot.querySelectorAll('[data-action]') ?? []),
    ]
    expect(found.map(button => button.dataset.action)).toEqual(buttons)
  }
)

it('explains who decides when a vote is refused', async () => {
  const actions = mount('grampsjs-companion-actions', {
    item: item({vote_refusal: 'birth_date'}),
  })
  await actions.updateComplete
  expect(actions.renderRoot.textContent).toContain(
    "An admin or the person decides about a living relative's birth date."
  )
})

it.each([null, {code: 'less_exact'}, {error: {code: 'less_exact'}}])(
  'confirms the dates before acceptance for %j',
  async conflict => {
    const post = vi.fn(() => reply({item: item({state: 'applied'})}))
    if (conflict) post.mockImplementationOnce(() => reply(conflict, 409))
    stubCompanion(post)
    const actions = mount('grampsjs-companion-actions', {
      item: {...proposal, less_exact: !conflict},
      appState: state,
    })
    await actions.updateComplete
    const root = actions.renderRoot
    if (!conflict) expect(root.textContent).toContain('May 1990')
    root.querySelector('[data-action="accept"]').click()
    await vi.waitFor(() => expect(root.querySelector('md-dialog')).toBeTruthy())
    const dialog = root.querySelector('md-dialog')
    expect(dialog.textContent).toContain('May 17, 1990')
    checkMonth(dialog.textContent)
    expect(post).toHaveBeenCalledTimes(conflict ? 1 : 0)
    dialog.querySelector('md-text-button:last-child').click()
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(conflict ? 2 : 1))
    expect(JSON.parse(post.mock.calls.at(-1)[1].body)).toEqual({
      revision: 3,
      less_exact: true,
    })
  }
)

it.each([
  [0, 'P2', 'Relatives see month and year'],
  [17, 'P1', 'Only you, your parents and the family admins see the day.'],
  [17, 'P2', 'Only parents, your child and the family admins see the day.'],
  [17, 'P3', ''],
  [17, 'P4', ''],
  [
    17,
    'P1',
    'Only you, your parents, your spouse and the family admins see the day.',
    true,
  ],
  [
    17,
    'P2',
    'Only parents, your child, a spouse and the family admins see the day.',
    true,
  ],
  [
    17,
    'P4',
    'Only you two, the parents and the family admins see the day.',
    true,
  ],
])(
  'uses the returned date and relationship for the note (%s, %s, %s)',
  (day, handle, note, spouses = undefined) => {
    const card = document.createElement('grampsjs-person')
    card.appState = {
      ...state,
      linkedPerson: {handle},
      identity: {verified_link: true},
      dbInfo: {...state.dbInfo, living_birth_dates_spouses: spouses},
    }
    const event = birth('E1', 'Mira', day)
    card.data = {
      ...person,
      profile: {...person.profile, birth: {date: event.profile.date}},
      extended: {
        events: [event],
        parent_families: [{father_handle: 'P2'}],
        families: [{father_handle: 'P4', mother_handle: 'P1'}],
      },
    }
    const text = shown(card._renderBirth())
    if (!day) checkMonth(text)
    if (note) expect(text).toContain(note)
    else expect(text).not.toContain('see the day')
    card.appState = appState
    expect(shown(card._renderBirth())).not.toContain('see the day')
  }
)

it('keeps the day blank when editing a month and writing a new year', async () => {
  const form = mount('grampsjs-form-select-date', {data: date})
  await form.updateComplete
  expect(form.renderRoot.querySelector('.day').value).toBe('')
  expect(form.renderRoot.querySelector('input[type=date]').value).toBe('')
  const year = form.renderRoot.querySelector('.year')
  year.value = '1991'
  year.dispatchEvent(new Event('input'))
  expect(form.data.dateval).toEqual([0, 5, 1991, false])
})

it('shows the month on the event page, timeline, search hit and map', () => {
  const event = birth('E1', 'Mira')
  const view = document.createElement('grampsjs-event')
  view.appState = state
  view.data = event
  checkMonth(shown(view.renderProfile()))
  const card = document.createElement('grampsjs-person')
  card.appState = state
  card.data = person
  card.timelineData = [{handle: 'E1', age: '0 days'}]
  const timeline = card._getCombinedTimelineEvents()
  checkMonth(timeline.profile[0].date)
  expect(timeline.profile[0].age).toBe('0 days')
  const search = document.createElement('grampsjs-search-result-list')
  search.appState = state
  checkMonth(
    shown(search._renderSecondary({object_type: 'person', object: person}))
  )
  const story = document.createElement('grampsjs-map-story')
  story.appState = state
  story._data = {data: event}
  checkMonth(shown(story.renderContent()))
})

it('shows the month on a chart card and a person card', () => {
  const svg = create('svg')
  const nodes = svg.selectAll('g').data([person]).join('g')
  appendPersonCard(nodes, {profile: p => p.profile})
  checkMonth(svg.node().textContent)
  const card = document.createElement('grampsjs-person-box')
  card.appState = state
  card.personData = person
  checkMonth(shown(card.renderContent()))
})

it('keeps the month on matching cards and tours, and the name on story credits', async () => {
  const picker = document.createElement('grampsjs-person-picker')
  picker.appState = state
  checkMonth(
    shown(
      picker._renderCard(
        {name: 'Mira', born: '1990-05-00', also: [], parents: [], partners: []},
        'found'
      )
    )
  )
  const tour = document.createElement('grampsjs-map-tours')
  tour.appState = state
  tour.place = {index: 0}
  checkMonth(shown(tour._renderStop({name: 'Mira', years: '1990-05-00'})))
  const credit = await findPerson(
    {...state, apiGet: async () => ({data: person})},
    'P1'
  )
  const credits = mount('grampsjs-story-credits', {
    appState: {...state, apiGet: async () => ({data: person})},
    suggested: {people: [credit], only: true},
  })
  await credits.updateComplete
  const faces = credits.renderRoot.querySelector('.about')
  await faces.updateComplete
  expect(faces.renderRoot.textContent).toContain('Mira Vale')
  expect(faces.renderRoot.textContent).not.toMatch(/\b[01] May|NaN/)
})

it('reads a zero day in a numeric date as a month', () => {
  checkMonth(displayDate('1990-05-00'))
})

it('drops a pending question when the page changes', async () => {
  const apiPut = vi.fn(async () => ({
    error: 'Conflict',
    errorDetail: {status: 409, response: {error: {reason: 'less_exact'}}},
  }))
  const view = mount('grampsjs-view-event', {
    appState: {...state, apiPut},
    active: true,
    grampsId: 'E1',
    _data: birth('E1', 'Mira'),
    _updateData: vi.fn(async () => {}),
  })
  await view.updateComplete
  const saved = view.updateLinkedEvent(view._data, {date})
  await vi.waitFor(() =>
    expect(view.renderRoot.querySelector('md-dialog')).toBeTruthy()
  )
  view.grampsId = 'E2'
  expect(await saved).toBe(false)
  expect(apiPut).toHaveBeenCalledTimes(1)
})

it('cancels an acceptance and clears the question on a new revision', async () => {
  const post = vi.fn()
  stubCompanion(post)
  const actions = mount('grampsjs-companion-actions', {
    item: {...proposal, less_exact: true},
  })
  await actions.updateComplete
  const root = actions.renderRoot
  root.querySelector('[data-action="accept"]').click()
  await actions.updateComplete
  root.querySelector('md-dialog md-text-button').click()
  await actions.updateComplete
  expect(root.querySelector('md-dialog')).toBeNull()
  root.querySelector('[data-action="accept"]').click()
  await actions.updateComplete
  actions.item = {...actions.item, revision: 4}
  await actions.updateComplete
  expect(root.querySelector('md-dialog')).toBeNull()
  expect(post).not.toHaveBeenCalled()
})

it('drops the old answer when the setting changes during a request', async () => {
  let finish
  const apiGet = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce(home(null))
  vi.useFakeTimers({toFake: ['Date'], now: new Date(2026, 4, 17)})
  const view = mount('grampsjs-view-anniversaries', {
    appState: {...state, apiGet},
  })
  await vi.waitFor(() => expect(finish).toBeDefined())
  view.appState = {...appState, apiGet}
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain('Birth of Tess')
  )
  finish(home([birthday('E1', 'Mira')], 2, []))
  await Promise.resolve()
  await view.updateComplete
  expect(apiGet).toHaveBeenCalledTimes(2)
  expect(view.renderRoot.textContent).not.toContain('Birthdays this month')
  expect(view.renderRoot.textContent).toContain('Birth of Tess')
})

it('shows the eligible day event when the server skips an earlier alternate birth', async () => {
  const view = await panel(
    vi.fn(async () => home([], 0, [{...day, title: 'Birth of Luz'}]))
  )
  expect(
    view.renderRoot.querySelector('md-list-item')?.getAttribute('href')
  ).toBe('/event/E2')
})

it('uses the two dates returned with a refusal to accept', async () => {
  const updated = {...proposal, current: '1990-05-19', less_exact: true}
  const post = vi.fn(() => reply({code: 'less_exact', item: updated}, 409))
  stubCompanion(post)
  const actions = mount('grampsjs-companion-actions', {item: proposal})
  await actions.updateComplete
  actions.renderRoot.querySelector('[data-action="accept"]').click()
  await vi.waitFor(() =>
    expect(
      actions.renderRoot.querySelector('md-dialog')?.textContent
    ).toContain('May 19, 1990')
  )
  expect(post).toHaveBeenCalledTimes(1)
})
