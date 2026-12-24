import {afterEach, expect, it, vi} from 'vitest'
import {isStory, storyParagraphs, storyTitle} from '../../src/stories.js'
import {holdPage, releasePage} from '../../src/scrollLock.js'
import '../../src/components/GrampsjsPlaceBox.js'
import '../../src/components/GrampsjsEvents.js'
import '../../src/components/GrampsjsMapFamilyFilter.js'
import '../../src/views/GrampsjsViewMap.js'
import {appState, mount} from './companionFixtures.js'

vi.mock('../../src/components/GrampsjsMap.js', () => ({}))

const translate = (text, ...args) =>
  args.reduce((result, arg) => result.replace('%s', arg), text)
const story = (handle, place, type = 'Story') => ({handle, place, type})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it('knows stories and reads them out', () => {
  expect(isStory({type: 'Story'})).toBe(true)
  expect(isStory({type: {string: 'Shipwreck'}})).toBe(true)
  expect(isStory({type: 'Birth'})).toBe(false)
  const title = (description, date) =>
    storyTitle({description, date}, translate)
  expect(title('The kite field at Larkmoor, spring 1923', '1923')).toBe(
    'Story: The kite field at Larkmoor, spring 1923'
  )
  document.documentElement.lang = 'en'
  expect(title('The lost mill', '1881-03-02')).toBe(
    'Story: The lost mill, March 2, 1881'
  )
  expect(title('', '')).toBe('Story')
  expect(
    storyParagraphs([{text: {string: 'One.\n\nTwo.'}}, {text: null}])
  ).toEqual(['One.', 'Two.'])
})

const places = [
  {handle: 'farm', name: 'Farm', lat: '44', long: '-94'},
  {handle: 'wreck', name: 'Reef', lat: '40', long: '-20'},
  {handle: 'town', name: 'Town', lat: '45', long: '-93'},
]
const events = [
  {handle: 'birth', place: 'town', type: 'Birth'},
  story('sod', 'farm'),
  story('ship', 'wreck', 'Shipwreck'),
]
const person = (handle, ...refs) => ({
  handle,
  event_ref_list: refs.map(ref => ({ref})),
  family_list: [],
  parent_family_list: [],
})

async function openMap(eventList = events) {
  const apiGet = vi.fn(async url => {
    if (url.startsWith('/api/places/coordinates/')) return {data: places}
    if (url.startsWith('/api/events/?keys')) return {data: eventList}
    if (url.startsWith('/api/events/?handles')) {
      return {
        data: [
          {handle: 'sod', extended: {tags: []}},
          {handle: 'ship', extended: {tags: [{name: 'Map highlight'}]}},
        ],
      }
    }
    if (url.startsWith('/api/people/')) {
      return {data: [person('me', 'birth', 'sod'), person('other', 'ship')]}
    }
    return {data: []}
  })
  const view = mount('grampsjs-view-map', {
    active: true,
    appState: {...appState, apiGet, linkedPerson: {handle: 'me'}},
  })
  await vi.waitFor(() => expect(view._links).not.toBeNull())
  await vi.waitFor(() => expect(view._shownCount).not.toBeNull())
  await view.updateComplete
  return view
}
const pins = list => (list ?? []).map(({handle}) => handle)

it('keeps stories apart from the pins and shows them on request', async () => {
  const view = await openMap()
  await vi.waitFor(() => expect(view._highlights.has('ship')).toBe(true))
  view._setGroup({kind: 'all'})
  await view.updateComplete
  // off: a place that only a story names is no pin
  expect(pins(view._placesForMap)).toEqual(['town'])
  expect(view._storiesForMap).toBeNull()
  const button = view.renderRoot
    .querySelector('grampsjs-map-family-filter')
    .renderRoot.querySelector('.stories')
  expect(button.getAttribute('aria-pressed')).toBe('false')
  button.click()
  await view.updateComplete
  // the whole world shows the tagged one, a closer look shows all
  expect(pins(view._storiesForMap)).toEqual(['wreck'])
  expect(view.renderRoot.textContent).toContain('Zoom in to see more stories')
  view._zoom = 9
  await view.updateComplete
  expect(pins(view._storiesForMap)).toEqual(['farm', 'wreck'])
  expect(pins(view._placesForMap)).toEqual(['town'])
  // a family shows its own stories at any zoom
  view._zoom = 2
  view._setGroup({kind: 'mine', person: 'me', scope: 'both'})
  await view.updateComplete
  expect(pins(view._storiesForMap)).toEqual(['farm'])
})

it('has no button without stories', async () => {
  const view = await openMap([events[0]])
  expect(
    view.renderRoot
      .querySelector('grampsjs-map-family-filter')
      .renderRoot.querySelector('.stories')
  ).toBeNull()
})

it('tells a story in the details of its place', async () => {
  const apiGet = vi.fn(async url =>
    url.startsWith('/api/places/')
      ? {
          data: {
            name: {value: 'Farm'},
            gramps_id: 'P1',
            extended: {
              backlinks: {
                event: [{...story('sod', 'farm'), description: 'Kite field'}],
              },
            },
            profile: {references: {event: [{type: 'Story'}]}},
          },
        }
      : {
          data: {
            description: 'The kite field',
            extended: {notes: [{text: {string: 'They flew it for a week.'}}]},
            profile: {
              date: '1923',
              participants: {
                people: [
                  {
                    person: {
                      gramps_id: 'I9',
                      name_given: 'Wren',
                      name_surname: 'Finch',
                    },
                  },
                ],
              },
            },
          },
        }
  )
  const box = mount('grampsjs-place-box', {
    handle: 'farm',
    storyHandles: new Set(['sod']),
    appState: {...appState, apiGet},
  })
  await vi.waitFor(() =>
    expect(box.renderRoot.querySelector('grampsjs-map-story')).not.toBeNull()
  )
  const {renderRoot: root} = box.renderRoot.querySelector('grampsjs-map-story')
  await vi.waitFor(() =>
    expect(root.textContent).toContain('They flew it for a week.')
  )
  expect(root.querySelector('h3').textContent.trim()).toBe('The kite field')
  expect(root.querySelector('a').getAttribute('href')).toBe('/person/I9')
  expect(root.querySelector('a').textContent).toContain('Finch')
  // no second line for it among the events
  expect(box.renderRoot.querySelector('grampsjs-events')).toBeNull()
})

it('holds the page still until the last layer has closed', () => {
  const [photo, dialog] = [1, 2].map(() =>
    Object.assign(document.createElement('div'), {open: true})
  )
  document.body.append(photo, dialog)
  holdPage(photo)
  holdPage(dialog)
  expect(document.documentElement.style.overflow).toBe('hidden')
  releasePage(photo)
  expect(document.documentElement.style.overflow).toBe('hidden')
  // a dialog can leave with its page
  dialog.remove()
  releasePage(photo)
  expect(document.documentElement.style.overflow).toBe('')
})
