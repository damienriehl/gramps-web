import {afterEach, expect, it, vi} from 'vitest'
import {isStory, storyParagraphs, storyTitle} from '../../src/stories.js'
import {holdPage, releasePage} from '../../src/scrollLock.js'
import '../../src/components/GrampsjsPlaceBox.js'
import '../../src/components/GrampsjsEvents.js'
import '../../src/components/GrampsjsMapFamilyFilter.js'
import '../../src/views/GrampsjsViewMap.js'
import '../../src/components/GrampsjsEvent.js'
import {objectDescription} from '../../src/util.js'
import {appState, mount, reply} from './companionFixtures.js'

vi.mock('../../src/components/GrampsjsMap.js', () => ({}))

const translate = (text, ...args) =>
  args.reduce((result, arg) => result.replace('%s', arg), text)
const story = (handle, place, type = 'Story') => ({handle, place, type})

afterEach(() => {
  localStorage.removeItem('grampsjs_map_group')
  localStorage.removeItem('grampsjs_map_viewport')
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

it('calls a story by its title', async () => {
  const data = {
    ...story('sod', 'farm'),
    gramps_id: 'E1',
    description: 'The kite field',
    profile: {type: 'Story', summary: 'Story - Wren Finch'},
    extended: {notes: [], media: [], citations: [], tags: [], backlinks: {}},
    note_list: [],
    media_list: [],
    citation_list: [],
    attribute_list: [],
    tag_list: [],
    backlinks: {},
  }
  expect(objectDescription('event', data, {})).toBe('The kite field')
  const page = mount('grampsjs-event', {data, appState})
  await page.updateComplete
  const heading = page.renderRoot.querySelector('h2').textContent
  expect(heading).toContain('The kite field')
  expect(heading).not.toContain('Wren')
})

const places = [
  {handle: 'farm', name: 'Farm', lat: '44', long: '-94'},
  {handle: 'wreck', name: 'Reef', lat: '40', long: '-20'},
  {handle: 'mill', name: 'Mill', lat: '44', long: '-94'},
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
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => reply({tours: []}))
  )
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

it('shows the tagged stories first, and all of them on request', async () => {
  const view = await openMap()
  await vi.waitFor(() => expect(view._highlights.has('ship')).toBe(true))
  view._setGroup({kind: 'all'})
  await view.updateComplete
  // a place that only a story names is no pin like the others
  expect(pins(view._placesForMap)).toEqual(['mill', 'town'])
  expect(pins(view._storiesForMap)).toEqual(['wreck'])
  view._zoom = 9
  expect(pins(view._storiesForMap)).toEqual(['farm', 'wreck'])
  view._zoom = 2
  const button = view.renderRoot
    .querySelector('grampsjs-map-family-filter')
    .renderRoot.querySelector('button.stories')
  expect(button.getAttribute('aria-pressed')).toBe('false')
  button.click()
  await view.updateComplete
  expect(pins(view._storiesForMap)).toEqual(['farm', 'wreck'])
  expect(pins(view._placesForMap)).toEqual(['mill', 'town'])
  // with a branch, only the stories of its people
  view._setGroup({kind: 'mine', person: 'me', scope: 'both'})
  await view.updateComplete
  expect(pins(view._storiesForMap)).toEqual(['farm'])
})

it('counts several stories at one spot and reaches each of them', async () => {
  const view = await openMap([
    ...events,
    story('barn', 'farm'),
    story('well', 'farm'),
    story('chapel', 'mill'),
  ])
  view._setGroup({kind: 'all'})
  view._handleStoriesToggle()
  await view.updateComplete
  const shown = view._storiesForMap
  // three at the farm and one at a second place on the very same spot
  const [{lat, long}] = shown
  expect(
    pins(shown.filter(entry => entry.lat === lat && entry.long === long))
  ).toEqual(['farm', 'farm', 'farm', 'mill'])
  const layer = document.createElement('grampsjs-map-places-layer')
  layer.stories = shown
  expect(layer._sources().stories.cluster).toBe(true)
  expect(layer._sources().stories.data.features).toHaveLength(5)
  // a star with stories of one place opens it, and it tells them all
  view._handleMapClusterClicked({detail: {handles: ['farm', 'farm', 'farm']}})
  await view.updateComplete
  const box = view.renderRoot.querySelector('grampsjs-place-box')
  expect(box.handle).toBe('farm')
  expect([...box.storyHandles].sort()).toEqual(['barn', 'sod', 'well'])
  // a star over two places lists both
  view._handleMapClusterClicked({
    detail: {handles: ['farm', 'farm', 'farm', 'mill']},
  })
  await view.updateComplete
  expect(
    [...view.renderRoot.querySelectorAll('.place-list md-list-item')].map(
      item => item.textContent.replace(/\s+/g, ' ').trim()
    )
  ).toEqual(['Farm 3 stories', 'Mill 1 story'])
})

it('describes everyone before the family links have come', async () => {
  const view = await openMap()
  view._setGroup({kind: 'all'})
  view._links = null
  view._applyPlaceFilter()
  await view.updateComplete
  expect(view._groupDescription).toContain('Every place in the tree.')
})

it('widens an untouched family choice to everyone, and back', async () => {
  const view = await openMap()
  const kind = () => view._activeGroup.kind
  expect(kind()).toBe('mine')
  view._handleStoriesToggle()
  await view.updateComplete
  expect(kind()).toBe('all')
  expect(pins(view._storiesForMap)).toEqual(['farm', 'wreck'])
  view._handleStoriesToggle()
  expect(kind()).toBe('mine')
  // a choice made meanwhile is the reader's own
  view._handleStoriesToggle()
  view._setGroup({kind: 'mine', person: 'me', scope: 'ancestors'})
  expect(pins(view._storiesForMap)).toEqual(['farm'])
  view._handleStoriesToggle()
  view._handleStoriesToggle()
  expect(view._activeGroup.scope).toBe('ancestors')
})

it('lists a family whose only place is that of a story', async () => {
  const view = await openMap([story('sod', 'farm')])
  await view.updateComplete
  const filter = view.renderRoot.querySelector('grampsjs-map-family-filter')
  await filter.updateComplete
  filter.renderRoot.querySelector('.list').click()
  await view.updateComplete
  expect(view.renderRoot.querySelector('.place-list').textContent).toContain(
    'Farm'
  )
})

it('has no button without stories', async () => {
  const view = await openMap([events[0]])
  expect(
    view.renderRoot
      .querySelector('grampsjs-map-family-filter')
      .renderRoot.querySelector('button.stories')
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
