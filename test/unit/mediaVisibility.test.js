import {afterEach, expect, test, vi} from 'vitest'
import {render} from 'lit'

import '../../src/GrampsJs.js'
import '../../src/components/GrampsjsObjectPreview.js'
import {IMAGE_PLACEHOLDER} from '../../src/inlineImages.js'
import {appState, mount} from './companionFixtures.js'

const media = {
  handle: 'M1',
  checksum: 'same-file',
  gramps_id: 'O1',
  desc: 'Family reunion',
  mime: 'image/jpeg',
  path: 'reunion.jpg',
  backlinks: {},
}
const row = {object_type: 'media', object: media}
const person = {object_type: 'person', object: {handle: 'P1', gramps_id: 'I1'}}
const hiddenState = {
  ...appState,
  hiddenPhotos: {handles: [], checksums: [media.checksum]},
}
const handleHiddenState = {
  ...appState,
  hiddenPhotos: {handles: [media.handle], checksums: []},
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  localStorage.clear()
})

function make(tag, properties) {
  return Object.assign(document.createElement(tag), {appState}, properties)
}

function draw(view, template = () => view.render()) {
  const host = document.createElement('div')
  return (state = appState) => {
    view.appState = state
    render(template(), host)
    return host
  }
}

test.each([
  ['grampsjs-view-bookmarks', {_data: {media: [media.handle]}}],
  ['grampsjs-view-recent', {_data: [{grampsId: media.gramps_id}]}],
])(
  '%s hides a previously loaded photo and shows it again',
  async (tag, data) => {
    const view = make(tag, {...data, _searchResult: [row]})
    const show = draw(view)
    const host = show()
    document.body.append(host)
    const list = host.querySelector('grampsjs-search-result-list')
    await list.updateComplete
    expect(list.renderRoot.textContent).toContain(media.desc)
    show(hiddenState)
    await list.updateComplete
    expect(list.renderRoot.textContent).not.toContain(media.desc)
    expect(list.renderRoot.textContent).toContain('None')
    show()
    await list.updateComplete
    expect(list.renderRoot.textContent).toContain(media.desc)
  }
)

test('a form list retains the original selection index when hiding a photo', async () => {
  const form = mount('grampsjs-form-object-list', {
    appState: hiddenState,
    objects: [row, person],
    deletable: true,
  })
  await form.updateComplete
  const list = form.renderRoot.querySelector('grampsjs-search-result-list')
  await list.updateComplete
  const items = list.renderRoot.querySelectorAll('md-list-item')
  expect(items).toHaveLength(1)
  items[0].click()
  expect(form.selectedIndex).toBe(1)
  expect(form.objects).toEqual([row, person])
})

test('a picker retains fetched rows and applies the latest visibility while open', async () => {
  const apiGet = vi.fn(async () => ({data: [row]}))
  const state = {...hiddenState, apiGet}
  const picker = mount('grampsjs-object-picker-dialog', {appState: state})
  await picker._fetchData()
  await picker.updateComplete
  const list = picker.renderRoot.querySelector('grampsjs-search-result-list')
  await list.updateComplete
  expect(list.renderRoot.textContent).not.toContain(media.desc)
  picker.appState = {...appState, apiGet}
  await picker.updateComplete
  await list.updateComplete
  expect(list.renderRoot.textContent).toContain(media.desc)
  picker.appState = {...handleHiddenState, apiGet}
  await picker.updateComplete
  await list.updateComplete
  expect(list.renderRoot.textContent).not.toContain(media.desc)
  expect(apiGet).toHaveBeenCalledOnce()
})

test('search box omits hidden suggestions from rows and the Show all count', async () => {
  const box = make('grampsjs-search-box', {
    _total: 5,
    _results: [row, person],
  })
  const show = draw(box, () => box._renderPanel())
  expect(show().querySelector('.all').textContent).toContain('(5)')
  const host = show(hiddenState)
  expect(host.querySelector('.all').textContent).toContain('(4)')
  expect(host.querySelector('grampsjs-search-result-list').data).toEqual([
    person,
  ])
})

test('backlinks hide media by checksum and retain ordinary references', () => {
  const refs = make('grampsjs-references', {
    data: [{media: [media], person: [person.object]}],
  })
  const show = draw(refs)
  expect(show().textContent).toContain(media.desc)
  const host = show(hiddenState)
  expect(host.textContent).not.toContain(media.desc)
  expect(host.querySelector('md-list-item[href="/person/I1"]')).toBeTruthy()
  expect(show().textContent).toContain(media.desc)
})

test('a hover preview drops the media record when the photo is hidden', async () => {
  const preview = mount('grampsjs-object-preview', {
    _objectType: 'media',
    _grampsId: media.gramps_id,
    _visible: true,
    _data: media,
  })
  await preview.updateComplete
  expect(preview.renderRoot.querySelector('grampsjs-media-object')).toBeTruthy()
  preview.appState = hiddenState
  await preview.updateComplete
  expect(preview.renderRoot.querySelector('grampsjs-media-object')).toBeNull()
  expect(preview.renderRoot.querySelector('#popup.visible')).toBeNull()
})

test('inline notes remove a hidden photo, caption, and link', async () => {
  const note = mount('grampsjs-note-content', {
    content: `<p>Before <a href="/media/O1">${IMAGE_PLACEHOLDER}</a> after</p>`,
    inlineMedia: {O1: media},
  })
  await note.updateComplete
  expect(note.renderRoot.textContent).toContain(media.desc)
  note.appState = hiddenState
  await note.updateComplete
  expect(note.renderRoot.querySelector('a[href="/media/O1"]')).toBeNull()
  expect(note.renderRoot.textContent).not.toContain(media.desc)
  expect(note.renderRoot.textContent).toContain('Before  after')
  note.appState = appState
  await note.updateComplete
  expect(note.renderRoot.textContent).toContain(media.desc)
})

test('the blog cover and the inline note receive current visibility', () => {
  const view = make('grampsjs-blog-post', {
    source: {media_list: [{ref: media.handle}], extended: {media: [media]}},
  })
  const show = draw(view)
  expect(show().querySelector('#image grampsjs-img')).toBeTruthy()
  const host = show(hiddenState)
  expect(host.querySelector('#image grampsjs-img')).toBeNull()
  expect(host.querySelector('grampsjs-note-content').appState).toBe(hiddenState)
})

test('My Suggestions retains the report while hiding its photo title', () => {
  const view = make('grampsjs-view-my-suggestions')
  const report = {
    kind: 'photo_report',
    content_report: {media: {...media, title: media.desc}},
    proposed: 'The person was misidentified.',
    actions: [],
  }
  const show = draw(view, () => view._renderReport(report))
  expect(show().querySelector('h2').textContent).toContain(media.desc)
  const host = show(hiddenState)
  expect(host.querySelector('h2').textContent).not.toContain(media.desc)
  expect(host.textContent).toContain(report.proposed)
})

test('place overlays omit hidden media from the map and layer switcher', () => {
  const view = make('grampsjs-view-map')
  view._placeVectors.layers = [{handle: media.handle, media, data: {}}]
  const show = draw(view, () => view._renderVectorLayers())
  expect(show().querySelector('grampsjs-map-vector-layer')).toBeTruthy()
  expect(
    view._getOverlaysForLayerSwitcher().some(layer => layer.desc === media.desc)
  ).toBe(true)
  expect(
    show(hiddenState).querySelector('grampsjs-map-vector-layer')
  ).toBeNull()
  expect(
    view._getOverlaysForLayerSwitcher().some(layer => layer.desc === media.desc)
  ).toBe(false)
})
