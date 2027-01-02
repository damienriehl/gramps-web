import {afterEach, expect, it, vi} from 'vitest'
import {getInitialAppState} from '../../src/appState.js'
import '../../src/views/GrampsjsViewFamily.js'
import '../../src/views/GrampsjsViewEvent.js'
import '../../src/views/GrampsjsViewNote.js'
import '../../src/views/GrampsjsViewPerson.js'
import '../../src/views/GrampsjsViewRevision.js'
import '../../src/components/GrampsjsTreeChartAddPerson.js'
import {GrampsjsViewMedia} from '../../src/views/GrampsjsViewMedia.js'
import {GrampsjsViewNewEvent} from '../../src/views/GrampsjsViewNewEvent.js'
import {GrampsjsViewNewMedia} from '../../src/views/GrampsjsViewNewMedia.js'
import {GrampsjsFormNewMedia} from '../../src/components/GrampsjsFormNewMedia.js'
import {GrampsjsViewDnaMatches} from '../../src/views/GrampsjsViewDnaMatches.js'
import {GrampsjsViewYDna} from '../../src/views/GrampsjsViewYDna.js'
import {GrampsjsViewTasks} from '../../src/views/GrampsjsViewTasks.js'
import {saveObject} from '../../src/lessExactSave.js'
import {getDraft, saveDraft, storeAuthSession} from '../../src/api.js'
import {fireEvent} from '../../src/util.js'
import {linkChild} from '../../src/util/familyLinks.js'

const changed = 'Somebody else changed this page. Your change was not saved.'
const family = {
  _class: 'Family',
  handle: 'family',
  gramps_id: 'F0001',
  child_ref_list: [],
  father_handle: 'parent',
  mother_handle: '',
  note_list: [],
}
const person = {
  _class: 'Person',
  handle: 'parent',
  gramps_id: 'I0001',
  person_ref_list: [],
  event_ref_list: [],
  attribute_list: [],
  media_list: [],
}
const firstVersion = 'a'.repeat(64)
const nextVersion = 'b'.repeat(64)
const thirdVersion = 'c'.repeat(64)
const staleError = {
  error: {
    code: 409,
    message: 'The record changed since it was read.',
    reason: 'record_changed',
    current_change: 1798761600,
  },
}
const forbidden = () =>
  Response.json({code: 403, status: 'Forbidden'}, {status: 403})
const lessExactError = {
  error: {
    code: 409,
    message:
      'The tree has a more exact date than this one. To replace it anyway, repeat the request with less_exact=1.',
    reason: 'less_exact',
  },
}
const undoConflicts = [
  {
    object_class: 'Media',
    handle: 'secret-photo-handle',
    gramps_id: 'O0001',
    conflict_type: 'external_reference',
    description: 'Person secret-person-handle still refers to this object',
    referrer_class: 'Person',
    referrer_handle: 'secret-person-handle',
    referrer_gramps_id: 'I0001',
  },
]
const transaction = (type, old, current, version) => [
  {
    type,
    handle: current.handle,
    _class: current._class,
    old,
    new: version ? {...current, record_version: version} : current,
  },
]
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
    '/api/people/child': {...person, handle: 'child', gramps_id: 'I0002'},
  }
  const versions = new Map()
  const changeRecord = (key, record) => {
    records[key] = record
    versions.set(key, (versions.get(key) ?? 0) + 1)
  }
  const currentVersion = key =>
    [firstVersion, nextVersion, thirdVersion][versions.get(key) ?? 0]
  const writes = []
  const posts = []
  const read = (url, key) => ({
    ...records[key],
    ...(key === '/api/media/photo' && {profile: {}, extended: {}}),
    ...(url.searchParams.get('versions') === '1' && {
      record_version: currentVersion(key),
    }),
  })
  const fetch = vi.fn(async (endpoint, {method, body}) => {
    const url = new URL(endpoint, 'http://fixture.test')
    const key = url.pathname
    if (method === 'GET') {
      if (key === '/api/media/photo/face_detection') return Response.json([])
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
      if (key === '/api/media/') {
        return Response.json([read(url, '/api/media/photo')])
      }
      return Response.json(read(url, key))
    }
    if (method === 'POST') {
      posts.push(body)
      if (key === '/api/media/') {
        records['/api/media/photo'] = {...media}
        return Response.json(
          transaction('add', null, {...media, _class: 'Media'}),
          {status: 201}
        )
      }
      const payload = JSON.parse(body)
      const objects = Array.isArray(payload)
        ? payload
        : [{_class: 'Note', ...payload}]
      return Response.json(
        objects.flatMap(object =>
          transaction('add', null, {...object, handle: object.handle ?? 'note'})
        ),
        {status: 201}
      )
    }
    const file = key.endsWith('/file')
    const recordKey = file ? key.slice(0, -5) : key
    const payload = file
      ? {
          ...records[recordKey],
          record_version: url.searchParams.get('record_version') ?? undefined,
        }
      : JSON.parse(body)
    writes.push(payload)
    const version = currentVersion(recordKey)
    if (
      payload.record_version !== undefined &&
      payload.record_version !== version
    ) {
      return Response.json(staleError, {status: 409})
    }
    const {record_version: _, ...saved} = payload
    const old = records[recordKey]
    changeRecord(recordKey, saved)
    return Response.json(
      transaction(
        'update',
        old,
        saved,
        payload.record_version && currentVersion(recordKey)
      )
    )
  })
  vi.stubGlobal('fetch', fetch)
  return {records, writes, posts, fetch, changeRecord}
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
  expect(loaded.extended.families[0].record_version).toBe(firstVersion)
  await editor.apiPost('/api/objects/', [loaded.extended.families[0]])
  expect(JSON.parse(posts[0])[0]).not.toHaveProperty('record_version')
})

it('refuses a stale family save and keeps the draft beside the newest changes', async () => {
  const {fetch, records, writes} = server()
  records['/api/people/child'].primary_name = {
    first_name: 'Aster',
    surname_list: [{surname: 'Finch'}],
  }
  const transport = fetch.getMockImplementation()
  fetch.mockImplementation((url, options) =>
    new URL(url, 'http://fixture.test').pathname === '/api/people/hidden'
      ? Promise.resolve(forbidden())
      : transport(url, options)
  )
  const appState = state()
  const issues = document.createElement('grampsjs-save-issues')
  issues.appState = appState
  document.body.append(issues)
  const url = '/api/families/family'
  const old = (await appState.apiGet(url)).data
  const children = [{ref: 'child'}, {ref: 'hidden'}]
  await appState.apiPut(url, {
    ...old,
    child_ref_list: children,
  })
  const result = await appState.apiPut(url, {...old, name: 'Draft Finch'})
  expect(result.error).toBe(changed)
  expect(records[url].child_ref_list).toEqual(children)
  expect(writes).toHaveLength(2)
  await issues.updateComplete
  const root = issues.shadowRoot
  expect(root.textContent).toContain(changed)
  expect(root.textContent).toContain('Draft Finch')
  root.querySelector('[data-action="newest"]').click()
  await vi.waitFor(() => expect(root.textContent).toContain('Children'))
  expect(root.textContent).toContain('Draft Finch')
  const comparison = root.querySelector('pre').textContent.trim().split('\n')
  expect(comparison).toContain('Children: Aster Finch (I0002)')
  expect(comparison).toContain('Children: Person')
  expect(root.querySelector('div[slot="headline"]').textContent.trim()).toBe(
    changed
  )
  expect(writes).toHaveLength(2)
})

it('uses the new family version for a second chart link on the same loaded person', async () => {
  const {writes, records} = server()
  const app = state()
  const [loaded] = (await app.apiGet('/api/people/?extend=families')).data
  const first = await linkChild(app, loaded, 'child')
  const second = await linkChild(app, loaded, 'sibling')
  expect(first.error ?? second.error).toBeUndefined()
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    nextVersion,
  ])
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
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    nextVersion,
  ])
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
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    nextVersion,
  ])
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
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    nextVersion,
  ])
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
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    nextVersion,
  ])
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
  expect(writes.map(write => write.record_version)).toEqual([firstVersion])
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
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    nextVersion,
  ])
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
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    nextVersion,
  ])
  expect(writes[1].attribute_list.map(attr => attr.value)).toEqual(['second'])
})

it('keeps a typed note when the create step fails and does not try to link it', async () => {
  const {fetch, writes} = server()
  fetch.mockImplementationOnce(forbidden)
  const view = document.createElement('grampsjs-view-family')
  view.appState = state()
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
  expect(issues.shadowRoot?.textContent).toContain('Not authorized')
  expect(issues.shadowRoot.textContent).toContain('Typed note')
  expect(writes).toHaveLength(0)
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
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    firstVersion,
    nextVersion,
  ])
  expect(posts).toHaveLength(1)
})

it('lists later references before letting an editor force an undo', async () => {
  const view = document.createElement('grampsjs-view-revision')
  view.appState = {
    i18n: {lang: 'en', strings: {}},
    apiGet: vi.fn().mockResolvedValue({
      data: {
        can_undo_without_force: false,
        transaction_id: 1,
        total_changes: 1,
        conflicts_count: 1,
        conflicts: undoConflicts,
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
  expect(root.textContent).toContain('Media O0001')
  expect(root.textContent).toContain('Person I0001')
  expect(root.textContent).not.toContain('secret-')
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
        record_version: nextVersion,
        child_ref_list: [{ref: 'child'}, {ref: 'other-page'}],
      }),
    })
    return result
  })
  await linkChild(app, loaded, 'child')
  const result = await linkChild(app, loaded, 'sibling')
  expect(result.error).toBe(changed)
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    nextVersion,
    nextVersion,
  ])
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
        ? {
            data: {
              ...person,
              person_ref_list: [association],
              record_version: firstVersion,
            },
          }
        : {
            data: {
              handle: 'note',
              text: {string: 'newer'},
              record_version: nextVersion,
            },
          },
    apiPut: vi.fn().mockResolvedValue({data: []}),
  }
  await form._handleSaveButton()
  expect(form.appState.apiPut).not.toHaveBeenCalled()
  expect(form.data.raw_data).toEqual(['my draft'])
})

it('keeps the chart form after a create refusal and reuses the added person after a link refusal', async () => {
  const {records, writes, posts, fetch} = server()
  const appState = state()
  const [loaded] = (await appState.apiGet('/api/people/?extend=families')).data
  await appState.apiPut('/api/families/family', {
    ...loaded.extended.families[0],
    child_ref_list: [{ref: 'other-page'}],
  })
  const chart = document.createElement('grampsjs-tree-chart-add-person')
  chart.appState = appState
  fetch.mockImplementationOnce(forbidden)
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
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    firstVersion,
    nextVersion,
  ])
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
        return Response.json({code: 400, status: 'Bad Request'}, {status: 400})
      const newRecord = {handle: 'second', gramps_id: 'O0002', desc: 'Second'}
      records['/api/media/second'] = newRecord
      return Response.json(
        transaction('add', null, {...newRecord, _class: 'Media'}),
        {status: 201}
      )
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
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    nextVersion,
    firstVersion,
  ])
  expect(records['/api/media/photo'].desc).toBe('Edited after save')
})

it('keeps the opening event snapshot when the event list reloads', async () => {
  const {records, writes} = server()
  const appState = state()
  const url = '/api/events/event'
  records[url] = {_class: 'Event', handle: 'event', description: 'Original'}
  const {data: original} = await appState.apiGet(url)
  const view = document.createElement('grampsjs-view-family')
  view.appState = appState
  const list = document.createElement('grampsjs-events')
  list.data = [original]
  list.eventRef = [{ref: 'event'}]
  list.profile = [{type: 'Birth'}]
  list.edit = true
  list.appState = appState
  view.append(list)
  document.body.append(view)
  await list.updateComplete
  list._selectedIndex = 0
  list._handleEdit()
  await list.updateComplete
  const form = list.shadowRoot.querySelector(
    'grampsjs-form-edit-event-in-context'
  )
  await form.updateComplete
  await appState.apiPut(url, {...original, description: 'Newer'})
  list.data = [(await appState.apiGet(url)).data]
  form.data = {...form.data, description: 'My draft'}
  form._handleDialogSave()
  await vi.waitFor(() => expect(writes).toHaveLength(2))
  expect(writes[1]).toMatchObject({
    handle: 'event',
    record_version: firstVersion,
    description: 'My draft',
  })
  expect(records[url].description).toBe('Newer')
})

it('keeps the linked event dialog and its text when the write fails', async () => {
  const {fetch, records} = server()
  const transport = fetch.getMockImplementation()
  const appState = state()
  const url = '/api/events/event'
  records[url] = {_class: 'Event', handle: 'event', description: 'Original'}
  const {data: original} = await appState.apiGet(url)
  const view = document.createElement('grampsjs-view-family')
  const list = document.createElement('grampsjs-events')
  view.appState = appState
  list.appState = appState
  list.data = [original]
  list.eventRef = [{ref: 'event'}]
  list.profile = [{type: 'Birth'}]
  list.edit = true
  view.append(list)
  document.body.append(view)
  await list.updateComplete
  list._selectedIndex = 0
  list._handleEdit()
  const dialog = list.dialogContent
  await list.updateComplete
  const form = list.shadowRoot.querySelector(
    'grampsjs-form-edit-event-in-context'
  )
  await form.updateComplete
  form.data = {...form.data, description: 'Typed description'}
  fetch.mockImplementation((endpoint, options) => {
    if (options.method === 'PUT') throw new TypeError('Network error')
    return transport(endpoint, options)
  })
  form._handleDialogSave()
  expect(list.dialogContent).toBe(dialog)
  await vi.waitFor(() => expect(form.saving).toBe(false))
  expect(list.dialogContent).toBe(dialog)
  expect(form.data.description).toBe('Typed description')
  expect(records[url].description).toBe('Original')
  fetch.mockImplementation(transport)
  form._handleDialogSave()
  await vi.waitFor(() => expect(list.dialogContent).toBe(''))
  expect(records[url].description).toBe('Typed description')
})

it('reuses the event already created for a linked-event dialog after a lost reply', async () => {
  const {records, fetch} = server()
  const transport = fetch.getMockImplementation()
  const appState = state()
  const view = document.createElement('grampsjs-view-family')
  view.appState = appState
  const familyUrl = '/api/families/family'
  records[familyUrl].event_ref_list = []
  view._data = (await appState.apiGet(familyUrl)).data
  const list = document.createElement('grampsjs-events')
  list.appState = appState
  list.edit = true
  view.append(list)
  document.body.append(view)
  await list.updateComplete
  list._handleAdd()
  await list.updateComplete
  const form = list.shadowRoot.querySelector('grampsjs-form-new-event')
  const submitted = []
  fetch.mockImplementation(async (endpoint, options) => {
    const url = new URL(endpoint, 'http://fixture.test')
    if (options.method === 'POST' && url.pathname === '/api/events/') {
      const payload = JSON.parse(options.body)
      submitted.push(payload.handle)
      const key = `/api/events/${payload.handle}`
      if (records[key]) {
        return Response.json(
          {error: {code: 400, message: 'Error while adding object'}},
          {status: 400}
        )
      }
      records[key] = {...payload, gramps_id: 'E0001'}
      throw new TypeError('Reply lost')
    }
    return transport(endpoint, options)
  })
  form.data = {_class: 'Event', description: 'Recorded by Aster'}
  form._handleDialogSave()
  await vi.waitFor(() => expect(form.saving).toBe(false))
  expect(list.dialogContent).not.toBe('')
  expect(records[familyUrl].event_ref_list).toEqual([])
  form._handleDialogSave()
  await vi.waitFor(() => expect(list.dialogContent).toBe(''))
  expect(submitted).toEqual([submitted[0], submitted[0]])
  expect(records[familyUrl].event_ref_list).toMatchObject([{ref: submitted[0]}])
})

it.each(['update', 'remove'])(
  'refuses to %s a participant reference whose occurrence changed',
  async action => {
    const {records, writes} = server()
    const view = document.createElement('grampsjs-view-event')
    view.appState = state()
    view._data = {handle: 'event'}
    const original = {_class: 'EventRef', ref: 'event', role: 'Primary'}
    records['/api/people/parent'].event_ref_list = [
      {...original, role: 'Witness'},
    ]
    const issues = document.createElement('grampsjs-save-issues')
    issues.appState = view.appState
    document.body.append(issues)
    expect(
      await view.changeParticipantRef({
        action,
        objectType: 'person',
        handle: 'parent',
        occurrence: 0,
        original,
        eventHandle: 'event',
        data: {role: 'Family'},
      })
    ).toBe(false)
    expect(writes).toHaveLength(0)
    await issues.updateComplete
    expect(issues.shadowRoot.textContent).toContain(changed)
  }
)

async function openPhotoPage(page, appState, edit = false) {
  const view = document.createElement(`grampsjs-view-${page}`)
  if (page === 'person') view.renderElement = () => ''
  Object.assign(view, {
    appState,
    active: true,
    grampsId: page === 'media' ? media.gramps_id : person.gramps_id,
    edit,
  })
  document.body.append(view)
  await vi.waitFor(() => expect(view._data.record_version).toBe(firstVersion))
  return view
}

it.each([true, false])(
  'refreshes person and media versions after a companion move (person active: %s)',
  async personActive => {
    const {records, writes, fetch, changeRecord} = server()
    const personUrl = '/api/people/parent'
    const mediaUrl = '/api/media/photo'
    const remaining = {
      ref: 'portrait',
      rect: [10, 20, 70, 80],
      attribute_list: [{type: 'Main picture', value: '1', private: true}],
    }
    const other = {ref: 'other-photo'}
    records[personUrl] = {
      ...person,
      media_list: [{ref: 'photo'}, remaining, other],
    }
    records[mediaUrl] = {...media, _class: 'Media', mime: 'image/jpeg'}
    const link = {
      handle: 'parent',
      link_id: 13,
      revision: 2,
      actions: ['move'],
    }
    const photo = {id: 7, handle: 'photo', people: [link], actions: []}
    const transport = fetch.getMockImplementation()
    fetch.mockImplementation((url, options) => {
      if (url === '/companion/api/photos/7/people/parent/move') {
        changeRecord(personUrl, {...person, media_list: [remaining, other]})
        changeRecord(mediaUrl, {...records[mediaUrl], private: true})
        return Response.json({
          ...photo,
          people: [{...link, handle: 'child', revision: 3}],
        })
      }
      return transport(url, options)
    })
    const appState = state()
    const personPage = await openPhotoPage('person', appState, true)
    const mediaPage = await openPhotoPage('media', appState, true)
    personPage.active = personActive
    await personPage.updateComplete
    const panel = document.createElement('grampsjs-photo-actions')
    Object.assign(panel, {
      appState: {
        ...appState,
        permissions: {canViewPrivate: true, canManageUsers: true},
      },
      item: {type: 'photo', id: 'photo-13', photo},
    })
    document.body.append(panel)
    await panel.updateComplete
    panel._removal('move')
    panel._moveTarget = {handle: 'child', name: 'Aster Finch'}
    await panel._act('move')
    personPage.active = true

    await vi.waitFor(() => {
      expect(personPage._data.record_version).toBe(nextVersion)
      expect(mediaPage._data.record_version).toBe(nextVersion)
    })
    expect(personPage.edit).toBe(true)
    expect(mediaPage.edit).toBe(true)
    fireEvent(personPage, 'edit:action', {
      action: 'moveListItem',
      prop: 'media_list',
      index: 0,
      to: 1,
    })
    await vi.waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0]).toMatchObject({
      record_version: nextVersion,
      media_list: [other, remaining],
    })
    expect(records[personUrl].media_list).toEqual([other, remaining])
  }
)

it.each([false, true])(
  'keeps a typed media caption through refresh (stored caption changed: %s)',
  async captionChanged => {
    const {records, writes, changeRecord} = server()
    const url = '/api/media/photo'
    records[url] = {...media, _class: 'Media', mime: 'image/jpeg'}
    const view = await openPhotoPage('media', state(), true)
    const issues = document.createElement('grampsjs-save-issues')
    issues.appState = view.appState
    document.body.append(issues)
    const title = view.renderRoot
      .querySelector('grampsjs-media-object')
      .renderRoot.querySelector('grampsjs-editable-title')
    await title._handleEdit()
    title._input.value = 'Aster at the station'
    changeRecord(url, {
      ...records[url],
      private: true,
      desc: captionChanged ? 'Finch family at the station' : media.desc,
    })
    await view._updateData(false)
    await title.updateComplete
    expect(title._input.value).toBe('Aster at the station')
    title._save()

    await vi.waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].record_version).toBe(
      captionChanged ? firstVersion : nextVersion
    )
    expect(records[url]).toMatchObject({
      private: true,
      desc: captionChanged
        ? 'Finch family at the station'
        : 'Aster at the station',
    })
    if (captionChanged) {
      await vi.waitFor(() =>
        expect(issues.shadowRoot.textContent).toContain(changed)
      )
      expect(issues.shadowRoot.textContent).toContain('Aster at the station')
    }
  }
)

it('keeps the caption draft when a photo is hidden and restored', async () => {
  const {records, writes, changeRecord} = server()
  const url = '/api/media/photo'
  records[url] = {...media, _class: 'Media', mime: 'image/jpeg'}
  const appState = state()
  const view = await openPhotoPage('media', appState, true)
  const mediaObject = () =>
    view.renderRoot.querySelector('grampsjs-media-object')
  const caption = mediaObject().renderRoot.querySelector(
    'grampsjs-editable-title'
  )
  await caption._handleEdit()
  caption._input.value = 'Aster at the station'
  view.appState = {
    ...appState,
    hiddenPhotos: {handles: ['photo'], checksums: []},
  }
  await view.updateComplete
  expect(mediaObject()).toBeNull()
  expect(writes).toHaveLength(0)

  changeRecord(url, {...records[url], private: true})
  view.appState = appState
  await view._updateData(false)
  await view.updateComplete
  expect(
    mediaObject().renderRoot.querySelector('grampsjs-editable-title')
  ).toBe(caption)
  expect(caption._input.value).toBe('Aster at the station')
})

it('keeps an open media form tied to its opening version across take-down and restore', async () => {
  const {records, changeRecord} = server()
  const url = '/api/media/photo'
  records[url] = {...media, _class: 'Media', mime: 'image/jpeg'}
  const appState = state()
  const view = await openPhotoPage('media', appState, true)
  const object = view.renderRoot.querySelector('grampsjs-media-object')
  object._handleEditDate()
  await object.updateComplete
  const form = object.renderRoot.querySelector('grampsjs-form-edit-date')
  const opening = form.openingRecord
  expect(opening.record_version).toBe(firstVersion)

  view.appState = {
    ...appState,
    hiddenPhotos: {handles: ['photo'], checksums: []},
  }
  await view.updateComplete
  expect(form.isConnected).toBe(false)
  changeRecord(url, {...records[url], private: true})
  await view._updateData(false)
  view.appState = appState
  await view.updateComplete

  expect(form.isConnected).toBe(true)
  expect(view._data.record_version).toBe(nextVersion)
  expect(form.openingRecord).toBe(opening)
})

it('sends the opened media version with replacement bytes and shows a stale refusal', async () => {
  const {records, writes} = server()
  records['/api/media/photo'] = {...media}
  const appState = state()
  const opening = (await appState.apiGet('/api/media/photo')).data
  await appState.apiPut('/api/media/photo', {...opening, desc: 'Newer caption'})
  const view = new GrampsjsViewMedia()
  view.appState = appState
  view._data = opening
  view._reloadImage = vi.fn()
  const issues = document.createElement('grampsjs-save-issues')
  issues.appState = appState
  document.body.append(issues)
  view._handleUploadFile({
    detail: {
      handle: 'photo',
      record: opening,
      data: new File(['photo'], 'photo.jpg'),
    },
  })
  await vi.waitFor(() =>
    expect(issues.shadowRoot.textContent).toContain(changed)
  )
  expect(writes[1].record_version).toBe(firstVersion)
  expect(records['/api/media/photo'].desc).toBe('Newer caption')
})

it.each([true, false])(
  'keeps the replacement picker disabled until the media refresh arrives (saved: %s)',
  async succeeds => {
    const {render} = await import('lit')
    const appState = state()
    const view = new GrampsjsViewMedia()
    view.appState = appState
    view.grampsId = 'O0001'
    view._reloadImage = vi.fn()
    const opening = {...media, record_version: firstVersion}
    view._data = opening
    const root = document.createElement('div')
    const pickerRoot = document.createElement('div')
    const picker = () => {
      render(view.renderElement(), root, {host: view})
      const detail = root.querySelector('grampsjs-media-object')
      render(detail._renderReplaceFile(), pickerRoot, {host: detail})
      return pickerRoot.querySelector('grampsjs-form-upload')
    }
    let finishPut
    const pendingPut = new Promise(resolve => {
      finishPut = resolve
    })
    appState.apiPut = vi.fn().mockReturnValue(pendingPut)
    let finishGet
    const pendingGet = new Promise(resolve => {
      finishGet = resolve
    })
    appState.apiGet = vi.fn().mockReturnValue(pendingGet)
    const replace = record =>
      view._handleUploadFile({
        detail: {record, data: new File(['photo'], 'photo.jpg')},
      })
    expect(picker().disabled).toBe(false)
    const replacing = replace(opening)
    expect(picker().disabled).toBe(true)
    await replace(opening)
    expect(appState.apiPut).toHaveBeenCalledTimes(1)
    finishPut(succeeds ? {data: []} : {error: 'Connection lost'})
    await vi.waitFor(() => expect(appState.apiGet).toHaveBeenCalledTimes(1))
    expect(picker().disabled).toBe(true)
    await replace(opening)
    expect(appState.apiPut).toHaveBeenCalledTimes(1)
    const refreshed = {...opening, record_version: nextVersion}
    finishGet({data: [refreshed]})
    await replacing
    expect(picker().disabled).toBe(false)
    expect(view._data).toBe(refreshed)
    await replace(refreshed)
    expect(appState.apiPut.mock.calls[1][0]).toContain(nextVersion)
  }
)

it('submits a new event once at a time and reconciles a lost reply on retry', async () => {
  const {fetch, records, writes} = server()
  const transport = fetch.getMockImplementation()
  const view = new GrampsjsViewNewEvent()
  view.appState = state()
  view._reset = vi.fn()
  view._participants = [
    {handle: 'parent', object_type: 'person', role: 'Primary'},
  ]
  const nav = vi.fn()
  view.addEventListener('nav', nav)
  const handles = []
  let loseReply
  fetch.mockImplementation(async (endpoint, options) => {
    const url = new URL(endpoint, 'http://fixture.test')
    if (options.method === 'POST' && url.pathname === '/api/events/') {
      const created = JSON.parse(options.body)
      handles.push(created.handle)
      const key = `/api/events/${created.handle}`
      if (records[key]) {
        return Response.json(
          {error: {code: 400, message: 'Error while adding object'}},
          {status: 400}
        )
      }
      records[key] = {...created, gramps_id: 'E0001'}
      if (handles.length > 1) {
        return Response.json(transaction('add', null, records[key]), {
          status: 201,
        })
      }
      return new Promise((_resolve, reject) => {
        loseReply = () => reject(new TypeError('Network error'))
      })
    }
    return transport(endpoint, options)
  })
  const first = view._submit()
  await view._submit()
  await vi.waitFor(() => expect(handles).toHaveLength(1))
  loseReply()
  await first
  expect(nav).not.toHaveBeenCalled()
  await view._submit()
  expect(handles).toEqual([handles[0], handles[0]])
  expect(writes[0].event_ref_list[0].ref).toBe(handles[0])
  expect(nav.mock.calls[0][0].detail.path).toBe('event/E0001')
})

it('queues two changes to a task using the version returned by its first write', async () => {
  const {records, writes, fetch} = server()
  const appState = state()
  const url = '/api/sources/task'
  records[url] = {
    _class: 'Source',
    handle: 'task',
    gramps_id: 'S0001',
    attribute_list: [],
  }
  const view = new GrampsjsViewTasks()
  view.appState = appState
  const {data: object} = await appState.apiGet(url)
  const change = (key, value) =>
    view._handleUpdateAttribute({detail: {objects: [object], key, value}})
  await Promise.all([change('Status', 'Done'), change('Priority', 'High')])
  expect(writes.map(write => write.record_version)).toEqual([
    firstVersion,
    nextVersion,
  ])
  expect(records[url].attribute_list.map(attr => attr.value)).toEqual([
    'Done',
    'High',
  ])
  expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual([
    'GET',
    'PUT',
    'PUT',
  ])
})

it('keeps an older draft beside the current note until explicit discard', async () => {
  const appState = state()
  const editor = document.createElement('grampsjs-editor')
  editor.appState = {...appState, path: {page: 'note', pageId: 'N0001'}}
  editor.id = 'note'
  const text = string => ({_class: 'StyledText', string, tags: []})
  saveDraft('note:N0001:note', text('My older draft'), text('Original'))
  editor.initialData = text('Current note')
  document.body.append(editor)
  await editor.updateComplete
  await editor.updateComplete
  expect(editor.shadowRoot.textContent).toContain('My older draft')
  expect(editor.data.string).toBe('Current note')
  expect(getDraft('note:N0001:note').data.string).toBe('My older draft')
  editor._discardOlderDraft()
  expect(getDraft('note:N0001:note')).toBeNull()
})

it('keeps the payload available when the less-exact confirmation is cancelled', async () => {
  const {fetch} = server()
  fetch.mockResolvedValueOnce(Response.json(lessExactError, {status: 409}))
  const appState = state()
  const view = {appState, active: true, isConnected: true, grampsId: 'E0001'}
  const issues = document.createElement('grampsjs-save-issues')
  issues.appState = appState
  document.body.append(issues)
  const pending = saveObject(view, '/api/events/event', {
    description: 'My draft',
  })
  await vi.waitFor(() => expect(view._lessExact).toBeTypeOf('function'))
  view._lessExact(false)
  await pending
  await issues.updateComplete
  expect(issues.shadowRoot.textContent).toContain('My draft')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('drops save issues when a refreshed token changes permissions', async () => {
  server()
  const appState = state()
  const issues = document.createElement('grampsjs-save-issues')
  issues.appState = appState
  document.body.append(issues)
  const {showSaveIssue} = await import('../../src/recordSave.js')
  showSaveIssue(appState, {
    message: changed,
    draft: {description: 'Private draft'},
  })
  await issues.updateComplete
  expect(issues.shadowRoot.textContent).toContain('Private draft')
  const token = permissions =>
    `fixture.${btoa(
      JSON.stringify({
        sub: 'fixture',
        tree: 'tree',
        exp: 9999999999,
        permissions,
      })
    )}.fixture`
  appState.auth._refreshedAccessToken = token([])
  fireEvent(window, 'token:refreshed')
  await issues.updateComplete
  expect(issues.shadowRoot.textContent).not.toContain('Private draft')
  appState.auth._refreshedAccessToken = token(['EditObject', 'AddObject'])
  fireEvent(window, 'token:refreshed')
  await issues.updateComplete
  expect(issues.shadowRoot.textContent).not.toContain('Private draft')
})

it('keeps the opening owner and index when an attribute dialog outlives a page reload', async () => {
  const {render} = await import('lit')
  const {writes, records} = server()
  const appState = state()
  const view = document.createElement('grampsjs-view-family')
  view.appState = appState
  const url = '/api/families/family'
  records[url].attribute_list = [
    {type: 'Label', value: 'Before'},
    {type: 'Label', value: 'Opening'},
  ]
  view._data = (await appState.apiGet(url)).data
  const list = document.createElement('grampsjs-attributes')
  list.appState = appState
  list.data = view._data.attribute_list
  view.append(list)
  document.body.append(view)
  list._selectedIndex = 1
  list._handleEdit()
  const root = document.createElement('div')
  list.append(root)
  render(list.dialogContent, root, {host: list})
  const original = view._data
  await appState.apiPut(url, {
    ...original,
    attribute_list: [{type: 'Label', value: 'Newer'}],
  })
  view._data = (await appState.apiGet(url)).data
  list.data = view._data.attribute_list
  list._selectedIndex = 0
  fireEvent(root.querySelector('grampsjs-form-edit-attribute'), 'object:save', {
    data: {value: 'My draft'},
  })
  await vi.waitFor(() => expect(writes).toHaveLength(2))
  expect(writes[1].record_version).toBe(firstVersion)
  expect(writes[1].attribute_list.map(attr => attr.value)).toEqual([
    'Before',
    'My draft',
  ])
  expect(records[url].attribute_list[0].value).toBe('Newer')
})

it('keeps a gallery form after metadata or link refusal and finishes the same upload', async () => {
  const gallery = document.createElement('grampsjs-gallery')
  const form = new GrampsjsFormNewMedia()
  const {posts, fetch, writes} = server()
  form.appState = state()
  const file = new File(['photo'], 'photo.jpg')
  Object.defineProperty(form, 'shadowRoot', {
    value: {getElementById: () => ({file})},
  })
  Object.defineProperty(gallery, 'renderRoot', {
    value: {querySelector: () => form},
  })
  gallery.dialogContent = 'open'
  const transport = fetch.getMockImplementation()
  fetch.mockImplementation(async (url, options) => {
    if (options.method === 'PUT' && writes.length === 0) {
      writes.push(JSON.parse(options.body))
      return forbidden()
    }
    return transport(url, options)
  })
  const link = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
  gallery.addEventListener('edit:action', e =>
    e.detail.complete?.(link(e.detail.data))
  )
  const draft = {desc: 'Aster'}
  const save = () =>
    gallery._handleNewMediaSave({
      target: form,
      detail: {data: draft},
      preventDefault() {},
      stopPropagation() {},
    })
  await save()
  expect(gallery.dialogContent).toBe('open')
  expect(link).not.toHaveBeenCalled()
  await save()
  expect(gallery.dialogContent).toBe('open')
  await save()
  expect(gallery.dialogContent).toBe('')
  expect(posts).toHaveLength(1)
  expect(writes).toHaveLength(2)
  expect(link.mock.calls).toEqual([[{ref: 'photo'}], [{ref: 'photo'}]])
})

it('checks the displayed undo conflicts again before sending a forced request', async () => {
  const {render} = await import('lit')
  const view = document.createElement('grampsjs-view-revision')
  view.transactionId = '1'
  const secondRef = {
    ...undoConflicts[0],
    referrer_gramps_id: 'I0002',
    referrer_handle: 'second',
  }
  const thirdRef = {...secondRef, referrer_handle: 'another'}
  const check = conflicts => ({
    data: {conflicts, can_undo_without_force: false},
  })
  view.appState = {
    apiGet: vi
      .fn()
      .mockResolvedValueOnce(check([undoConflicts[0], secondRef]))
      .mockResolvedValueOnce(check([undoConflicts[0], thirdRef]))
      .mockResolvedValueOnce(check([thirdRef, undoConflicts[0]])),
    apiPost: vi.fn().mockResolvedValue({data: []}),
  }
  await view._handleUndoClick()
  await view._handleUndoConfirm(true)
  expect(view.appState.apiPost).not.toHaveBeenCalled()
  expect(view._undoDialogOpen).toBe(true)
  expect(view._undoConflicts).toEqual([undoConflicts[0], thirdRef])
  const root = document.createElement('div')
  render(view._renderUndoDialog(), root, {host: view})
  expect(root.textContent).toContain('Person I0002')
  await view._handleUndoConfirm(true)
  expect(view.appState.apiGet).toHaveBeenLastCalledWith(
    '/api/transactions/history/1/undo',
    {cache: 'no-store'}
  )
  expect(view.appState.apiPost).toHaveBeenCalledExactlyOnceWith(
    '/api/transactions/history/1/undo?force=1',
    null,
    {saving: false, dbChanged: false}
  )
})

it.each(['direct', 'finished', 'opaque'])(
  'shows conflicts after a %s undo refusal',
  async mode => {
    const view = document.createElement('grampsjs-view-revision')
    view.transactionId = '1'
    view._undoDialogOpen = true
    const error = {
      code: 409,
      message: 'Undo conflicts with the current tree.',
      conflicts: undoConflicts,
    }
    view.appState = {
      apiGet: vi.fn().mockResolvedValue({
        data: {
          transaction_id: 1,
          can_undo_without_force: false,
          conflicts: undoConflicts,
        },
      }),
      apiPost: vi.fn().mockResolvedValue({
        error: error.message,
        errorDetail: {status: 409, response: {error}},
      }),
    }
    if (mode === 'direct') await view._handleUndoConfirm()
    else
      await view._handleUndoError({
        detail: {
          status: {
            state: 'FAILURE',
            info:
              mode === 'opaque'
                ? 'Task failed with an unreadable result'
                : JSON.stringify({error}),
            result_object: mode === 'opaque' ? null : {error},
            result:
              mode === 'opaque'
                ? 'Task failed with an unreadable result'
                : JSON.stringify({error}),
          },
        },
      })
    expect(view._undoDialogOpen).toBe(true)
    expect(view._undoConflicts).toEqual(undoConflicts)
    if (mode !== 'direct') {
      const {render} = await import('lit')
      const root = document.createElement('div')
      render(view._renderUndoDialog(), root, {host: view})
      expect(root.querySelector('[role=alert]').textContent).toContain(
        mode === 'opaque'
          ? 'Task failed with an unreadable result'
          : error.message
      )
      expect(root.textContent).toContain('Force undo')
    }
    expect(view.appState.apiGet).toHaveBeenCalledTimes(
      mode === 'opaque' ? 1 : 0
    )
  }
)

it.each([0, 403, 409])(
  'keeps the note editor open after a save failure (%s)',
  async status => {
    const {fetch} = server()
    fetch.mockImplementationOnce(async () => {
      if (!status) throw new TypeError('Network error')
      return status === 403 ? forbidden() : Response.json(staleError, {status})
    })
    const appState = state()
    const view = document.createElement('grampsjs-view-note')
    view.appState = appState
    view._data = {
      handle: 'note',
      text: {string: 'Original'},
      record_version: firstVersion,
    }
    const editor = document.createElement('grampsjs-editor')
    editor.appState = {...appState, path: {page: 'note', pageId: 'N0001'}}
    editor.data = {_class: 'StyledText', string: 'Typed note', tags: []}
    editor.initialData = {_class: 'StyledText', string: 'Original', tags: []}
    view.append(editor)
    document.body.append(view)
    await editor.updateComplete
    editor.data = {_class: 'StyledText', string: 'Typed note', tags: []}
    const closed = vi.fn()
    view.addEventListener('edit-mode:off', closed)
    await editor._handleSaveButton()
    expect(
      fetch.mock.calls.filter(([, options]) => options.method === 'PUT')
    ).toHaveLength(1)
    expect(closed).not.toHaveBeenCalled()
    expect(editor.data.string).toBe('Typed note')
    expect(getDraft('note:N0001:').data.string).toBe('Typed note')
  }
)

it('refreshes the owning page when the newest version is requested', async () => {
  const {records} = server()
  const appState = state()
  const view = document.createElement('grampsjs-view-family')
  view.appState = appState
  view.grampsId = 'F0001'
  view.active = true
  const url = '/api/families/family'
  view._data = (await appState.apiGet(url)).data
  const refresh = vi.spyOn(view, '_updateData').mockImplementation(async () => {
    view._data = (await appState.apiGet(url)).data
  })
  await appState.apiPut(url, {...view._data, child_ref_list: [{ref: 'child'}]})
  const issues = document.createElement('grampsjs-save-issues')
  issues.appState = appState
  document.body.append(issues)
  await view.updateProp(view._data, 'family', {name: 'My unsaved draft'})
  await issues.updateComplete
  expect(view._data.child_ref_list).toEqual([])
  issues.shadowRoot.querySelector('[data-action="newest"]').click()
  await vi.waitFor(() =>
    expect(view._data.child_ref_list).toEqual(records[url].child_ref_list)
  )
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(issues.shadowRoot.textContent).toContain('My unsaved draft')
})

it.each([true, false])(
  'restores the last typed draft after expiry and same-account sign-in (refresh token: %s)',
  async refresh => {
    const {auth} = state()
    const token = auth.accessToken
    const signIn = (accessToken, refreshToken) =>
      storeAuthSession({access_token: accessToken, refresh_token: refreshToken})
    if (!refresh) {
      signIn(token, null)
      auth.unpinTree()
    }
    // A previous session can predate the local-data marker.
    localStorage.removeItem('grampsjs_local_data_owner')
    const draftStore = 'grampsjs_editor_drafts'
    localStorage.setItem(
      draftStore,
      JSON.stringify({
        tree: {
          legacy: {data: {string: 'Unknown author'}, timestamp: Date.now()},
        },
      })
    )
    const base = {_class: 'StyledText', string: 'Original', tags: []}
    const editorFor = () => {
      const editor = document.createElement('grampsjs-editor')
      editor.id = 'note-text-editor'
      editor.initialData = base
      editor.appState = {auth, path: {page: 'note', pageId: 'N0001'}}
      return editor
    }
    const editor = editorFor()
    editor.data = {...base, string: 'Last typed text'}
    editor.handleChange()
    const expired = vi.fn()
    window.addEventListener('user:loggedout', expired, {once: true})
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(forbidden()))
    await expect(auth.getValidAccessToken(true, token)).rejects.toThrow()
    expect(expired.mock.calls[0][0].detail.sessionExpired).toBe(true)
    expect(getDraft('note:N0001:note-text-editor')).toBeNull()
    signIn(token, token)
    auth.unpinTree()
    const restored = editorFor()
    restored._restoreDraft()
    expect(restored.data.string).toBe('Last typed text')
    expect(restored._showDraftBanner).toBe(true)
    expect(
      JSON.parse(localStorage.getItem(draftStore)).tree
    ).not.toHaveProperty('legacy')

    const another = `fixture.${btoa(
      JSON.stringify({sub: 'another-editor', tree: 'tree'})
    )}.fixture`
    signIn(another, another)
    auth.unpinTree()
    expect(getDraft('note:N0001:note-text-editor')).toBeNull()
    saveDraft('note:N0001:note-text-editor', {string: 'Different account'})
    await auth.signout()
    signIn(token, token)
    auth.unpinTree()
    expect(getDraft('note:N0001:note-text-editor').data.string).toBe(
      'Last typed text'
    )
    await auth.signout()
    expect(localStorage.getItem(draftStore)).toBeNull()
  }
)

it('deletes an ownerless legacy draft when an editor tries to read it', () => {
  state()
  const key = 'grampsjs_editor_drafts'
  localStorage.setItem(
    key,
    JSON.stringify({
      tree: {note: {data: {string: 'Unknown author'}, timestamp: Date.now()}},
    })
  )
  expect(getDraft('note')).toBeNull()
  expect(localStorage.getItem(key)).toBeNull()
})

it('uses the opening participant version for an add after the selected record changes', async () => {
  const {writes} = server()
  const appState = state()
  const view = document.createElement('grampsjs-view-event')
  view.appState = appState
  const url = '/api/people/parent'
  const record = (await appState.apiGet(url)).data
  await appState.apiPut(url, {...record, private: true})
  expect(
    await view.changeParticipantRef({
      action: 'add',
      objectType: 'person',
      handle: 'parent',
      record,
      eventHandle: 'event',
      role: 'Witness',
    })
  ).toBe(false)
  expect(writes).toHaveLength(1)
})

it('does not read a family again after a versioned chart write', async () => {
  const {fetch} = server()
  const appState = state()
  const [loaded] = (await appState.apiGet('/api/people/?extend=families')).data
  await linkChild(appState, loaded, 'child')
  expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual([
    'GET',
    'PUT',
  ])
})

it('discards a pending undo check when the account loses and regains rights', async () => {
  const appState = state()
  let finish
  appState.apiGet = vi.fn(
    () =>
      new Promise(resolve => {
        finish = resolve
      })
  )
  const view = document.createElement('grampsjs-view-revision')
  view.appState = appState
  view.transactionId = 1
  document.body.append(view)
  await view.updateComplete
  const pending = view._handleUndoClick()
  const token = permissions =>
    `fixture.${btoa(
      JSON.stringify({
        sub: 'fixture',
        tree: 'tree',
        exp: 9999999999,
        permissions,
      })
    )}.fixture`
  appState.auth._refreshedAccessToken = token([])
  fireEvent(window, 'token:refreshed')
  appState.auth._refreshedAccessToken = token(['EditObject', 'AddObject'])
  fireEvent(window, 'token:refreshed')
  finish({
    data: {
      transaction_id: 1,
      conflicts: undoConflicts,
      conflicts_count: 1,
      total_changes: 1,
      can_undo_without_force: false,
    },
  })
  await pending
  expect(view._undoDialogOpen).toBe(false)
  expect(view._undoConflicts).toEqual([])
})

it('uses the person selected by the DNA match form after the person changes', async () => {
  const {writes} = server()
  const view = new GrampsjsViewDnaMatches()
  view.appState = state()
  const url = '/api/people/parent'
  const {data: source} = await view.appState.apiGet(url)
  await view.appState.apiPut(url, {...source, private: true})
  await view._handleSaveMatch({
    detail: {
      data: {
        source_handle: 'parent',
        target_handle: 'child',
        raw_data: ['dna'],
      },
      opening: Promise.resolve({data: source}),
    },
  })
  expect(writes[1].record_version).toBe(firstVersion)
})

it.each([false, true])(
  'links the first DNA segments note after a stale match save (segments edited: %s)',
  async edited => {
    const {posts, records, fetch} = server()
    const transport = fetch.getMockImplementation()
    const view = new GrampsjsViewDnaMatches()
    view.appState = state()
    view.dialogContent = 'open'
    const url = '/api/people/parent'
    const opening = await view.appState.apiGet(url)
    await view.appState.apiPut(url, {...opening.data, private: true})
    fetch.mockImplementation(async (endpoint, options) => {
      const response = await transport(endpoint, options)
      if (options.method === 'POST') {
        const [entry] = await response.clone().json()
        records['/api/notes/note'] = entry.new
      }
      return response
    })
    const form = document.createElement('grampsjs-form-new-match')
    const save = segments =>
      view._handleSaveMatch({
        target: form,
        detail: {
          opening: Promise.resolve(opening),
          data: {
            source_handle: 'parent',
            target_handle: 'child',
            raw_data: [segments],
          },
        },
      })
    await save('First segments')
    expect(view.dialogContent).toBe('open')
    expect(records[url].person_ref_list).toEqual([])
    const segments = edited ? 'Corrected segments' : 'First segments'
    await save(segments)
    expect(posts).toHaveLength(1)
    expect(records['/api/notes/note'].text.string).toBe(segments)
    expect(records[url].person_ref_list).toMatchObject([
      {ref: 'child', rel: 'DNA', note_list: ['note']},
    ])
    expect(records[url].private).toBe(true)
    expect(view.dialogContent).toBe('')
  }
)

it('uses the opening person version when the Y-DNA editor saves', async () => {
  const {writes} = server()
  const view = new GrampsjsViewYDna()
  view.appState = state()
  const url = '/api/people/parent'
  const {data: personAtOpen} = await view.appState.apiGet(url)
  await view.appState.apiPut(url, {...personAtOpen, private: true})
  await view._handleClickSaveYDna(
    {
      detail: {
        data: {
          person_handle: 'parent',
          raw_data: 'sample markers',
          private: false,
        },
      },
    },
    null,
    Promise.resolve({data: personAtOpen})
  )
  expect(writes[1].record_version).toBe(firstVersion)
})

it('uses the opening note version when saving edited DNA segments', async () => {
  const {writes, records} = server()
  const appState = state()
  const association = {
    _class: 'PersonRef',
    ref: 'child',
    rel: 'DNA',
    note_list: ['note'],
  }
  const url = '/api/notes/note'
  records['/api/people/parent'].person_ref_list = [association]
  records[url] = {
    _class: 'Note',
    handle: 'note',
    gramps_id: 'N0001',
    text: {_class: 'StyledText', string: 'Opening', tags: []},
  }
  const form = document.createElement('grampsjs-form-edit-match')
  form.appState = appState
  form.personHandle = 'parent'
  form.association = association
  form.original = {
    handle: 'child',
    raw_data: ['Opening'],
    note_handles: ['note'],
    person_ref_idx: 0,
  }
  form.data = {...form.original, raw_data: ['My draft']}
  form.firstUpdated()
  const {data: note} = await form._openingNotes.get('note')
  await appState.apiPut(url, {...note, private: true})
  await form._handleSaveButton()
  expect(writes[1].record_version).toBe(firstVersion)
  expect(records[url].text.string).toBe('Opening')
})
