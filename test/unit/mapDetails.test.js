import {afterEach, describe, expect, it} from 'vitest'

import '../../src/components/GrampsjsMapSearchbox.js'
import '../../src/components/GrampsjsPersonBox.js'
import '../../src/components/GrampsjsPlaceBox.js'

const appState = {i18n: {lang: 'en', strings: {}}, settings: {}}
const events = [
  {handle: 'other', gramps_id: 'E0001', type: 'Birth'},
  {handle: 'ancestor', gramps_id: 'E0002', type: 'Marriage'},
]
const profiles = [{summary: 'Other birth'}, {summary: 'Ancestor marriage'}]
const place = {
  gramps_id: 'P0001',
  name: {value: 'Test place'},
  lat: 51,
  long: 5,
  extended: {backlinks: {event: events}},
  profile: {references: {event: profiles}},
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('map place details', () => {
  const lists = box => [...box.renderRoot.querySelectorAll('grampsjs-events')]

  async function openPlace(data) {
    const box = document.createElement('grampsjs-place-box')
    Object.assign(box, {appState, loading: false, _data: {data}})
    document.body.append(box)
    await box.updateComplete
    return box
  }

  it('lists matching events first and the others on request', async () => {
    const box = await openPlace(place)
    expect(lists(box)[0].data).toEqual(events)
    expect(box.renderRoot.querySelector('.show-all')).toBeNull()

    box.eventHandles = new Set(['ancestor'])
    await box.updateComplete
    expect(lists(box)).toHaveLength(1)
    expect(lists(box)[0].data).toEqual([events[1]])
    expect(lists(box)[0].profile).toEqual([profiles[1]])

    const button = box.renderRoot.querySelector('.show-all')
    expect(button.textContent).toContain('(+1)')
    button.click()
    await box.updateComplete
    expect(lists(box).map(list => list.data)).toEqual([
      [events[1]],
      [events[0]],
    ])
    expect(lists(box)[1].profile).toEqual([profiles[0]])
  })

  it.each([
    [{notes: [{type: 'Estimated location', text: {string: 'x'}}]}, true],
    [
      {notes: [{type: 'General', text: {string: 'Estimated location: x'}}]},
      true,
    ],
    [{tags: [{name: 'Estimated location'}]}, true],
    [{notes: [{type: 'General', text: {string: 'A village'}}]}, false],
  ])('marks an estimated location (%#)', async (extended, marked) => {
    const box = await openPlace({
      ...place,
      extended: {...place.extended, ...extended},
    })
    expect(box.renderRoot.querySelector('.approximate') !== null).toBe(marked)
  })
})

describe('person search on the map', () => {
  it('asks for a name and closes after the choice', async () => {
    const box = document.createElement('grampsjs-map-searchbox')
    Object.assign(box, {appState, pickingPerson: true})
    document.body.append(box)
    await box.updateComplete
    const field = box.renderRoot.getElementById('searchfield')
    expect(field.placeholder).toBe('Type a name')
    box.setResults([{object_type: 'person', object: {handle: 'I1'}}])
    await box.updateComplete
    expect(box.renderRoot.getElementById('filter-pills')).toBeNull()
    // The view leaves the mode as soon as it hears of the choice.
    box.addEventListener('mapsearch:selected', () => {
      box.pickingPerson = false
    })
    box.renderRoot.querySelector('md-list-item').click()
    await box.updateComplete
    expect(
      box.renderRoot.getElementById('panel').classList.contains('hidden')
    ).toBe(true)
  })

  it('renders extra person actions beside the usual details link', async () => {
    const box = document.createElement('grampsjs-person-box')
    Object.assign(box, {appState, personData: {gramps_id: 'I0001'}})
    const action = document.createElement('md-outlined-button')
    action.slot = 'actions'
    action.textContent = 'Ancestors'
    box.append(action)
    document.body.append(box)
    await box.updateComplete

    const slot = box.renderRoot.querySelector('slot[name="actions"]')
    expect(slot.assignedElements()).toEqual([action])
    expect(slot.nextElementSibling.href).toBe('/person/I0001')
  })
})
