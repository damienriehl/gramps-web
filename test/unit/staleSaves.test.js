import {afterEach, expect, it, vi} from 'vitest'
import {getInitialAppState} from '../../src/appState.js'
import '../../src/views/GrampsjsViewFamily.js'
import '../../src/views/GrampsjsViewRevision.js'
import '../../src/components/GrampsjsTreeChartAddPerson.js'
import {GrampsjsViewMedia} from '../../src/views/GrampsjsViewMedia.js'
import {GrampsjsViewNewEvent} from '../../src/views/GrampsjsViewNewEvent.js'
import {GrampsjsViewNewMedia} from '../../src/views/GrampsjsViewNewMedia.js'
import {GrampsjsFormNewMedia} from '../../src/components/GrampsjsFormNewMedia.js'
import {GrampsjsViewDnaMatches} from '../../src/views/GrampsjsViewDnaMatches.js'
import {GrampsjsViewYDna} from '../../src/views/GrampsjsViewYDna.js'
import {linkChild} from '../../src/util/familyLinks.js'

const changed = 'Somebody else changed this page. Your change was not saved.'
const family = {
  handle: 'family',
  gramps_id: 'F0001',
  child_ref_list: [],
  father_handle: 'parent',
  mother_handle: '',
  note_list: [],
}
const person = {
  handle: 'parent',
  gramps_id: 'I0001',
  person_ref_list: [],
  event_ref_list: [],
  attribute_list: [],
  media_list: [],
}
const media = {handle: 'photo', gramps_id: 'O0001', desc: 'Photo'}

function state(editor = true) {
  const token = `fixture.${btoa(
    JSON.stringify({
      sub: 'fixture',
      tree: 'tree',
      exp: 9999999999,
      permissions: editor ? ['EditObject', 'AddObject'] : [],
    })
  )}.fixture`
  localStorage.setItem(
    'grampsjs_auth_session',
    JSON.stringify({id: 'fixture', accessToken: token, refreshToken: token})
  )
  return getInitialAppState()
}

function server() {
  const records = {
    '/api/families/family': {...family},
    '/api/people/parent': {...person},
  }
  const versions = new Map()
  const writes = []
  const posts = []
  const read = (url, key) => ({
    ...records[key],
    ...(url.searchParams.get('versions') === '1' && {
      record_version: versions.get(key) ?? 1,
    }),
  })
  const fetch = vi.fn(async (endpoint, {method, body}) => {
    const url = new URL(endpoint, 'http://fixture.test')
    const key = url.pathname
    if (method === 'GET') {
      if (key === '/api/people/') {
        return Response.json([
          {
            ...read(url, '/api/people/parent'),
            extended: {families: [read(url, '/api/families/family')]},
          },
        ])
      }
      if (key === '/api/families/') {
        return Response.json([read(url, '/api/families/family')])
      }
      return Response.json(read(url, key))
    }
    if (method === 'POST') {
      posts.push(body)
      if (key === '/api/media/') {
        records['/api/media/photo'] = {...media}
        return Response.json([{new: media}], {status: 201})
      }
      return Response.json([{new: {handle: 'note'}}], {status: 201})
    }
    const payload = JSON.parse(body)
    writes.push(payload)
    const version = versions.get(key) ?? 1
    if (
      payload.record_version !== undefined &&
      payload.record_version !== version
    ) {
      return Response.json({error: {reason: 'record_changed'}}, {status: 409})
    }
    const {record_version: _, ...saved} = payload
    const old = records[key]
    records[key] = saved
    versions.set(key, version + 1)
    return Response.json([{old, new: saved}])
  })
  vi.stubGlobal('fetch', fetch)
  return {records, writes, posts, fetch}
}

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('gets nested versions only for editors and strips versions from POST', async () => {
  const {posts} = server()
  const guest = state(false)
  expect(
    (await guest.apiGet('/api/people/?extend=families')).data[0]
  ).not.toHaveProperty('record_version')
  const editor = state()
  const [loaded] = (await editor.apiGet('/api/people/?extend=families')).data
  expect(loaded.extended.families[0].record_version).toBe(1)
  await editor.apiPost('/api/objects/', [loaded.extended.families[0]])
  expect(JSON.parse(posts[0])[0]).not.toHaveProperty('record_version')
})

it('refuses a stale family save and keeps the draft beside the newest changes', async () => {
  const {records, writes} = server()
  const appState = state()
  const issues = document.createElement('grampsjs-save-issues')
  issues.appState = appState
  document.body.append(issues)
  const url = '/api/families/family'
  const old = (await appState.apiGet(url)).data
  await appState.apiPut(url, {
    ...old,
    child_ref_list: [{ref: 'child'}],
  })
  const result = await appState.apiPut(url, {...old, name: 'Draft Finch'})
  expect(result.error).toBe(changed)
  expect(records[url].child_ref_list).toEqual([{ref: 'child'}])
  expect(writes).toHaveLength(2)
  await issues.updateComplete
  const root = issues.shadowRoot
  expect(root.textContent).toContain(changed)
  expect(root.textContent).toContain('Draft Finch')
  root.querySelector('[data-action="newest"]').click()
  await vi.waitFor(() => expect(root.textContent).toContain('Children'))
  expect(root.textContent).toContain('Draft Finch')
  expect(writes).toHaveLength(2)
})

it('uses the new family version for a second chart link on the same loaded person', async () => {
  const {writes, records} = server()
  const app = state()
  const [loaded] = (await app.apiGet('/api/people/?extend=families')).data
  const first = await linkChild(app, loaded, 'child')
  const second = await linkChild(app, loaded, 'sibling')
  expect(first.error ?? second.error).toBeUndefined()
  expect(writes.map(write => write.record_version)).toEqual([1, 2])
  expect(
    records['/api/families/family'].child_ref_list.map(item => item.ref)
  ).toEqual(['child', 'sibling'])
})

it('reads fresh family versions when adding a person to the same family twice', async () => {
  const {writes} = server()
  const view = document.createElement('grampsjs-view-family')
  view.appState = state()
  view._updateData = vi.fn()
  const action = {
    detail: {
      action: 'addPersonToExistingFamily',
      data: {familyHandle: 'family'},
    },
  }
  view._data = {handle: 'child'}
  view.handleEditAction(action)
  await vi.waitFor(() => expect(view._updateData).toHaveBeenCalledTimes(1))
  view._data = {handle: 'sibling'}
  view.handleEditAction(action)
  await vi.waitFor(() => expect(view._updateData).toHaveBeenCalledTimes(2))
  expect(writes.map(write => write.record_version)).toEqual([1, 2])
  expect(writes[1].child_ref_list.map(child => child.ref)).toEqual([
    'child',
    'sibling',
  ])
})

it('reads fresh versions for successive media region saves', async () => {
  const {writes} = server()
  const view = new GrampsjsViewMedia()
  view.appState = state()
  await view.addMediaRef('parent', 'person', 'photo', [0, 0, 20, 20], false)
  await view.addMediaRef('parent', 'person', 'photo', [20, 20, 40, 40], false)
  expect(writes.map(write => write.record_version)).toEqual([1, 2])
  expect(writes[1].media_list).toHaveLength(2)
})

it('reads fresh versions for two event roles on the same person', async () => {
  const {writes} = server()
  const view = new GrampsjsViewNewEvent()
  view.appState = state()
  expect(await view._addEventRef('parent', 'people', 'event', 'Primary')).toBe(
    true
  )
  expect(await view._addEventRef('parent', 'people', 'event', 'Witness')).toBe(
    true
  )
  expect(writes.map(write => write.record_version)).toEqual([1, 2])
  expect(writes[1].event_ref_list).toHaveLength(2)
})

it('uses the upload and updated versions for metadata in a media form', async () => {
  const {writes, posts} = server()
  const form = new GrampsjsFormNewMedia()
  form.appState = state()
  const file = new File(['photo'], 'photo.jpg', {type: 'image/jpeg'})
  Object.defineProperty(form, 'shadowRoot', {
    value: {getElementById: () => ({file})},
  })
  expect((await form.upload({desc: 'Aster'})).error).toBeUndefined()
  expect((await form.upload({desc: 'Finch'})).error).toBeUndefined()
  expect(posts).toHaveLength(1)
  expect(writes.map(write => write.record_version)).toEqual([1, 2])
})

it('uses the uploaded media version before writing metadata in the new media view', async () => {
  const {writes} = server()
  const view = new GrampsjsViewNewMedia()
  view.appState = state()
  const file = new File(['photo'], 'photo.jpg', {type: 'image/jpeg'})
  Object.defineProperty(view, 'shadowRoot', {
    value: {
      getElementById: () => ({files: [file]}),
      querySelectorAll: () => [],
    },
  })
  await view._submit()
  expect(view._errorMessage).toBe('')
  expect(view.error).toBe(false)
  expect(writes.map(write => write.record_version)).toEqual([1])
})

it('uses a fresh person version for successive DNA matches', async () => {
  const {writes} = server()
  const view = new GrampsjsViewDnaMatches()
  view.appState = state()
  const save = target =>
    view._handleSaveMatch({
      detail: {
        data: {
          source_handle: 'parent',
          target_handle: target,
          raw_data: ['dna'],
        },
      },
    })
  await save('child')
  await save('sibling')
  expect(writes.map(write => write.record_version)).toEqual([1, 2])
  expect(writes[1].person_ref_list.map(ref => ref.ref)).toEqual([
    'child',
    'sibling',
  ])
})

it('uses a fresh person version for successive Y-DNA saves', async () => {
  const {writes} = server()
  const view = new GrampsjsViewYDna()
  view.appState = state()
  await view._saveYdnaData('parent', 'first', false)
  await view._saveYdnaData('parent', 'second', false)
  expect(writes.map(write => write.record_version)).toEqual([1, 2])
  expect(writes[1].attribute_list.map(attr => attr.value)).toEqual(['second'])
})

it('keeps a typed note when the create step fails and does not try to link it', async () => {
  const appState = state()
  const view = document.createElement('grampsjs-view-family')
  view.appState = {
    ...appState,
    apiPost: vi.fn().mockResolvedValue({error: 'Fixture refusal'}),
    apiPut: vi.fn(),
  }
  view._data = {...family}
  const issues = document.createElement('grampsjs-save-issues')
  issues.appState = view.appState
  document.body.append(issues)
  await view.handleEditAction({
    detail: {
      action: 'newNote',
      data: {
        handle: 'note',
        text: {_class: 'StyledText', string: 'Typed note'},
      },
    },
  })
  await issues.updateComplete
  expect(issues.shadowRoot?.textContent).toContain('Fixture refusal')
  expect(issues.shadowRoot.textContent).toContain('Typed note')
  expect(view.appState.apiPut).not.toHaveBeenCalled()
})

it('retries only the link after an added note hits a changed family', async () => {
  const {writes, posts, records} = server()
  const appState = state()
  const url = '/api/families/family'
  const old = (await appState.apiGet(url)).data
  await appState.apiPut(url, {...old, child_ref_list: [{ref: 'child'}]})
  const view = document.createElement('grampsjs-view-family')
  view.appState = appState
  view._data = old
  const issues = document.createElement('grampsjs-save-issues')
  issues.appState = appState
  document.body.append(issues)
  await view.handleEditAction({
    detail: {
      action: 'newNote',
      data: {
        handle: 'note',
        text: {_class: 'StyledText', string: 'Typed note'},
      },
    },
  })
  await issues.updateComplete
  issues.shadowRoot?.querySelector('[data-action="dismiss"]')?.click()
  await issues.updateComplete
  expect(issues.shadowRoot?.textContent).toContain(
    'The record was added but is not linked yet.'
  )
  issues.shadowRoot.querySelector('[data-action="link"]').click()
  await vi.waitFor(() => expect(records[url].note_list).toEqual(['note']))
  expect(records[url].child_ref_list).toEqual([{ref: 'child'}])
  expect(writes.map(write => write.record_version)).toEqual([1, 1, 2])
  expect(posts).toHaveLength(1)
})

it('lists later references before letting an editor force an undo', async () => {
  const view = document.createElement('grampsjs-view-revision')
  view.appState = {
    i18n: {lang: 'en', strings: {}},
    apiGet: vi.fn().mockResolvedValue({
      data: {
        can_undo_without_force: false,
        conflicts: [
          {reason: 'later_reference', obj_class: 'Family', gramps_id: 'F0001'},
        ],
      },
    }),
  }
  view.transactionId = '1'
  const {render} = await import('lit')
  const root = document.createElement('div')
  await view._handleUndoClick()
  render(view._renderUndoDialog(), root, {host: view})
  expect(root.textContent).toContain(
    'Later changes to these records will be lost.'
  )
  expect(root.textContent).toContain('Family F0001')
  expect(root.textContent).toContain('Added a reference later')
})

it('does not give a family edit the version of an intervening write', async () => {
  const {fetch, writes, records} = server()
  const app = state()
  const [loaded] = (await app.apiGet('/api/people/?extend=families')).data
  const transport = fetch.getMockImplementation()
  fetch.mockImplementationOnce(async (url, options) => {
    const result = await transport(url, options)
    await transport(url, {
      method: 'PUT',
      body: JSON.stringify({
        ...records['/api/families/family'],
        record_version: 2,
        child_ref_list: [{ref: 'child'}, {ref: 'other-page'}],
      }),
    })
    return result
  })
  await linkChild(app, loaded, 'child')
  const result = await linkChild(app, loaded, 'sibling')
  expect(result.error).toBe(changed)
  expect(writes.map(write => write.record_version)).toEqual([1, 2, 1])
  expect(
    records['/api/families/family'].child_ref_list.map(item => item.ref)
  ).toEqual(['child', 'other-page'])
})

it('refuses existing Y-DNA data changed since opening its editor', async () => {
  const {writes, records} = server()
  const view = new GrampsjsViewYDna()
  view.appState = state()
  const original = {type: 'Y-DNA', value: 'original', private: false}
  records['/api/people/parent'].attribute_list = [{...original, value: 'newer'}]
  await view._handleClickSaveYDna(
    {
      detail: {
        data: {person_handle: 'parent', raw_data: 'my draft', private: false},
      },
    },
    original
  )
  expect(writes).toHaveLength(0)
  expect(records['/api/people/parent'].attribute_list[0].value).toBe('newer')
})

it('refuses DNA segments changed since the match editor loaded them', async () => {
  const {GrampsjsFormEditMatch} = await import(
    '../../src/components/GrampsjsFormEditMatch.js'
  )
  const form = new GrampsjsFormEditMatch()
  const association = {ref: 'child', rel: 'DNA', note_list: ['note']}
  form.personHandle = 'parent'
  form.association = association
  form.original = {
    handle: 'child',
    raw_data: ['original'],
    note_handles: ['note'],
    person_ref_idx: 0,
  }
  form.data = {...form.original, raw_data: ['my draft']}
  form.appState = {
    apiGet: async url =>
      url.startsWith('/api/people/')
        ? {data: {...person, person_ref_list: [association], record_version: 1}}
        : {data: {handle: 'note', text: {string: 'newer'}, record_version: 2}},
    apiPut: vi.fn().mockResolvedValue({data: []}),
  }
  await form._handleSaveButton()
  expect(form.appState.apiPut).not.toHaveBeenCalled()
  expect(form.data.raw_data).toEqual(['my draft'])
})

it('keeps the chart form after a create refusal and reuses the added person after a link refusal', async () => {
  const {records, writes, posts} = server()
  const appState = state()
  const [loaded] = (await appState.apiGet('/api/people/?extend=families')).data
  await appState.apiPut('/api/families/family', {
    ...loaded.extended.families[0],
    child_ref_list: [{ref: 'other-page'}],
  })
  const chart = document.createElement('grampsjs-tree-chart-add-person')
  chart.appState = {
    ...appState,
    apiPost: vi
      .fn(appState.apiPost)
      .mockResolvedValueOnce({error: 'Fixture refusal'}),
  }
  chart.open(loaded)
  chart._selectRelationship('child', 'new')
  const draft = [
    {_class: 'Person', handle: 'child', primary_name: {first_name: 'Aster'}},
  ]
  const issues = document.createElement('grampsjs-save-issues')
  issues.appState = appState
  document.body.append(issues)
  await chart._handleNewPersonSave({detail: {data: {processedData: draft}}})
  expect(chart._formOpen).toBe(true)
  await issues.updateComplete
  expect(issues.shadowRoot.textContent).toContain('Aster')
  issues.shadowRoot.querySelector('[data-action="dismiss"]').click()
  await chart._handleNewPersonSave({detail: {data: {processedData: draft}}})
  expect(chart._formOpen).toBe(false)
  await issues.updateComplete
  issues.shadowRoot.querySelector('[data-action="dismiss"]').click()
  await issues.updateComplete
  issues.shadowRoot.querySelector('[data-action="link"]').click()
  await vi.waitFor(() => {
    expect(
      records['/api/families/family'].child_ref_list.map(item => item.ref)
    ).toEqual(['other-page', 'child'])
  })
  expect(writes.map(write => write.record_version)).toEqual([1, 1, 2])
  expect(posts).toHaveLength(1)
})

it('reuses the current version when metadata is edited after a later upload fails', async () => {
  const {fetch, posts, records, writes} = server()
  const view = new GrampsjsViewNewMedia()
  view.appState = state()
  const files = ['photo.jpg', 'second.jpg'].map(
    name => new File(['photo'], name, {type: 'image/jpeg'})
  )
  const transport = fetch.getMockImplementation()
  let failSecond = true
  fetch.mockImplementation(async (url, options) => {
    if (
      new URL(url, 'http://fixture.test').pathname === '/api/media/' &&
      options.body?.name === 'second.jpg'
    ) {
      if (failSecond)
        return Response.json({message: 'Fixture refusal'}, {status: 400})
      const newRecord = {handle: 'second', gramps_id: 'O0002', desc: 'Second'}
      records['/api/media/second'] = newRecord
      return Response.json([{new: newRecord}], {status: 201})
    }
    return transport(url, options)
  })
  Object.defineProperty(view, 'shadowRoot', {
    value: {getElementById: () => ({files}), querySelectorAll: () => []},
  })
  view.filesData = [{desc: 'Typed first'}, {desc: 'Typed second'}]
  await view._submit()
  expect(view.error).toBe(true)
  view.filesData[0] = {...view.filesData[0], desc: 'Edited after save'}
  failSecond = false
  await view._submit()
  expect(view.error).toBe(false)
  expect(posts).toHaveLength(1)
  expect(writes.map(write => write.record_version)).toEqual([1, 2, 1])
  expect(records['/api/media/photo'].desc).toBe('Edited after save')
})
