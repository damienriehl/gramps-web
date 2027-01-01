import {afterEach, expect, test, vi} from 'vitest'
import '../../src/views/GrampsjsViewTree.js'
import {missingParentSlots} from '../../src/charts/layout/treeLayout.js'
import {
  appState,
  item,
  mount,
  reply,
  stubCompanion,
} from './companionFixtures.js'

const aster = {
  handle: 'aster-person',
  gramps_id: 'I1',
  profile: {name_given: 'Aster', name_surname: 'Finch'},
  family_list: [],
  parent_family_list: ['finch-family'],
  extended: {
    primary_parent_family: {
      handle: 'finch-family',
      father_handle: '',
      mother_handle: 'eden-person',
    },
  },
}
const eden = {
  handle: 'eden-person',
  gramps_id: 'I2',
  profile: {name_given: 'Eden', name_surname: 'Finch'},
  parent_family_list: [],
  extended: {},
}

afterEach(() => {
  document.body.replaceChildren()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('uses recorded relations even when the parent card was not fetched', () => {
  expect(missingParentSlots(aster)).toEqual([
    {
      person: aster.handle,
      role: 'father',
      family: 'finch-family',
      kind: 'parent',
    },
  ])
  expect(missingParentSlots({...aster, extended: {}})).toEqual([])
  expect(missingParentSlots({handle: aster.handle})).toEqual([])
  expect(missingParentSlots(eden).map(slot => slot.role)).toEqual([
    'father',
    'mother',
  ])
  expect(
    missingParentSlots({
      ...aster,
      extended: {
        primary_parent_family: {
          handle: 'finch-family',
          father_handle: 'ray-person',
        },
      },
    })
  ).toEqual([])
})

function openTree(overrides = {}, response = {data: [aster, eden]}) {
  return mount('grampsjs-view-tree', {
    active: true,
    appState: {
      ...appState,
      companionFeatures: {picture: true, placement: true},
      path: {page: 'tree', pageId: 'ancestor', pageId2: aster.gramps_id},
      apiGet: vi.fn(async () => response),
      ...overrides,
    },
  })
}

const chart = view => view.renderRoot.querySelector('grampsjs-tree-chart')
const buttons = view => [
  ...view.renderRoot.querySelectorAll('#family-slots button'),
]
const parentButton = view =>
  view.renderRoot.querySelector('#family-slots [data-kind="parent"]')
const dialog = view => view.renderRoot.querySelector('#tree-slot-dialog')
const form = view => dialog(view)?.querySelector('grampsjs-slot-form')
const receipt = view => view.renderRoot.querySelector('grampsjs-just-added')
const overlays = view =>
  view.renderRoot.querySelector('grampsjs-companion-overlays')
const changeDatabase = () => window.dispatchEvent(new CustomEvent('db:changed'))

async function openSlot(view, kind = 'parent') {
  const find = () =>
    view.renderRoot.querySelector(`#family-slots [data-kind="${kind}"]`)
  await vi.waitFor(() => expect(find()).toBeTruthy())
  find().click()
  await view.updateComplete
  await form(view).updateComplete
  return form(view)
}

async function fillAndSubmit(slotForm, name = 'Ray Finch') {
  const field = slotForm.renderRoot.querySelector('[name="fullName"]')
  field.value = name
  field.dispatchEvent(new Event('input', {bubbles: true, composed: true}))
  await slotForm.updateComplete
  slotForm.renderRoot.querySelector('[data-value="Family story"]').click()
  await slotForm.updateComplete
  slotForm.renderRoot.querySelector('form').requestSubmit()
}

test('hides unguarded child and empty-family parent slots on the tree', async () => {
  stubCompanion(() => reply({items: []}))
  const person = {
    ...eden,
    family_list: [],
    profile: {
      ...eden.profile,
      families: [
        {
          handle: 'couple',
          father: {handle: aster.handle, name_given: 'Aster'},
          mother: {handle: eden.handle, name_given: 'Eden'},
        },
      ],
    },
  }
  const view = openTree(
    {
      companionFeatures: {picture: true},
      path: {page: 'tree', pageId: 'ancestor', pageId2: eden.gramps_id},
    },
    {data: [person, aster]}
  )
  await vi.waitFor(() => expect(buttons(view).length).toBeGreaterThan(0))
  expect(buttons(view).map(button => button.dataset.kind)).toEqual(['marriage'])
})

test.each(['ancestor', 'descendant', 'hourglass'])(
  'opens the shared form from the %s tree using the data already loaded',
  async chart => {
    const items = vi.fn(() => reply({items: []}))
    stubCompanion(items)
    const view = openTree({
      path: {page: 'tree', pageId: chart, pageId2: aster.gramps_id},
    })
    await vi.waitFor(() => expect(parentButton(view)).toBeTruthy())
    expect(view.appState.apiGet).toHaveBeenCalledOnce()
    expect(items).toHaveBeenCalledOnce()
    expect(parentButton(view).textContent.trim()).toBe('Add Aster’s father')
    await openSlot(view)
    expect(form(view).slot).toEqual({
      kind: 'parent',
      person: aster.handle,
      role: 'father',
      family: 'finch-family',
    })
    expect(
      form(view).renderRoot.querySelector('#slot-heading').textContent
    ).toBe('New: Aster’s father')
    expect(form(view).person.profile.primary_parent_family.mother.handle).toBe(
      eden.handle
    )
    expect(view.appState.apiGet).toHaveBeenCalledOnce()
    view.appState = {...view.appState, companionFeatures: {picture: false}}
    await vi.waitFor(() => {
      expect(dialog(view)).toBeNull()
      expect(buttons(view)).toHaveLength(0)
    })
  }
)

test.each([{picture: false}, undefined])(
  'keeps the legacy editor and chart layout with features %j',
  async companionFeatures => {
    stubCompanion(() => reply({items: []}))
    const view = openTree({
      companionFeatures,
      permissions: {canEdit: true, canViewPrivate: true},
    })
    await vi.waitFor(() =>
      expect(
        view.renderRoot.querySelector('grampsjs-tree-chart-add-person')
      ).toBeTruthy()
    )
    expect(buttons(view)).toHaveLength(0)
    expect(view.renderRoot.querySelector('md-fab')).toBeTruthy()
    expect(view.renderRoot.querySelector('.tree-viewport')).toBeNull()
    expect(view.appState.apiGet.mock.calls[0][0]).toContain('profile=self&')
  }
)

test('keeps typed tree form fields when the initial account link is retried', async () => {
  stubCompanion(() => reply({items: []}))
  const view = openTree({linkedPerson: undefined})
  const slotForm = await openSlot(view)
  const field = slotForm.renderRoot.querySelector('[name="fullName"]')
  field.value = 'Ray Finch'
  field.dispatchEvent(new Event('input', {bubbles: true}))
  await slotForm.updateComplete

  view.appState = {
    ...view.appState,
    linkedPerson: {handle: aster.handle, gramps_id: aster.gramps_id},
  }
  await view.updateComplete
  expect(form(view)).toBe(slotForm)
  expect(field.value).toBe('Ray Finch')
  expect(view.appState.apiGet).toHaveBeenCalledOnce()
})

test.each([{handle: aster.handle}, null])(
  'keeps the open legacy tree form when the first account link settles to %j',
  async linkedPerson => {
    stubCompanion(() => reply({items: []}))
    const view = openTree({
      companionFeatures: {picture: false},
      permissions: {canEdit: true, canViewPrivate: true},
      linkedPerson: undefined,
    })
    await vi.waitFor(() => expect(chart(view)?.data).toContain(aster))
    const editor = () =>
      view.renderRoot.querySelector('grampsjs-tree-chart-add-person')
    const original = editor()
    original.open(aster)
    await original.updateComplete
    original.renderRoot
      .querySelector('.relation-row md-icon-button:nth-of-type(2)')
      .click()
    await original.updateComplete
    const parentForm = original.renderRoot.querySelector(
      'grampsjs-form-new-person'
    )
    expect(parentForm).toBeTruthy()
    const nameInput = () =>
      parentForm.renderRoot
        ?.querySelector('grampsjs-form-name')
        ?.renderRoot?.querySelector('#first_name')
        ?.renderRoot?.querySelector('md-filled-text-field')
    await vi.waitFor(() => expect(nameInput()).toBeTruthy())
    const name = nameInput()
    name.value = 'Orin'
    name.dispatchEvent(new Event('input', {bubbles: true, composed: true}))
    await vi.waitFor(() =>
      expect(parentForm.data.primary_name?.first_name).toBe('Orin')
    )

    view.appState = {...view.appState, linkedPerson}
    await view.updateComplete
    expect(editor() === original).toBe(true)
    expect(parentForm.isConnected).toBe(true)
    expect(nameInput().value).toBe('Orin')
    expect(view.appState.apiGet).toHaveBeenCalledOnce()

    view._enableEditMode()
    const apiGet = view.appState.apiGet
    apiGet.mockResolvedValueOnce({data: []})
    view.appState = {...view.appState, auth: {...view.appState.auth}}
    await vi.waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2))
    expect(original.isConnected).toBe(false)
    expect(view._editMode).toBe(false)
    expect(view._selectedPerson).toBeUndefined()
  }
)

test('reads only the new chart root on return after a save', async () => {
  stubCompanion(() => reply({items: []}))
  const view = openTree()
  await vi.waitFor(() => expect(parentButton(view)).toBeTruthy())
  view.active = false
  await view.updateComplete
  changeDatabase()
  const {apiGet} = view.appState
  apiGet.mockClear()
  view.appState = {
    ...view.appState,
    path: {page: 'tree', pageId: 'ancestor', pageId2: eden.gramps_id},
  }
  view.active = true
  await vi.waitFor(() => expect(chart(view)?.grampsId).toBe(eden.gramps_id))
  expect(apiGet).toHaveBeenCalledOnce()
  const rules = new URLSearchParams(apiGet.mock.lastCall[0].split('?')[1])
  expect(rules.get('rules')).toContain(eden.gramps_id)
  expect(rules.get('rules')).not.toContain(aster.gramps_id)
})

test('does not offer additions to guests or beyond the existing chart limit', async () => {
  const list = vi.fn(() => reply({items: []}))
  stubCompanion(list)
  const guest = openTree({permissions: {canViewPrivate: false}})
  const limited = openTree(
    {},
    {errorDetail: {status: 422, response: {error: {type: 'chart_too_large'}}}}
  )
  await vi.waitFor(() => {
    expect(
      guest.renderRoot.querySelector('grampsjs-tree-chart')._layout
    ).toBeTruthy()
    expect(
      limited.renderRoot.querySelector('#chart [role="alert"]').textContent
    ).toContain('too large')
  })
  expect(buttons(guest)).toHaveLength(0)
  expect(overlays(guest)).toBeNull()
  expect(list).not.toHaveBeenCalled()
  expect(buttons(limited)).toHaveLength(0)
  expect(limited.appState.apiGet).toHaveBeenCalledOnce()
})

test.each([false, true])(
  'submits the selected parent family through the shared form (applied: %s)',
  async applied => {
    const parent = item({
      kind: 'parent',
      person: {handle: aster.handle, name: 'Aster Finch'},
      parent_role: 'father',
      state: applied ? 'applied' : 'pending',
    })
    const send = vi.fn(() => reply({item: parent, applied}, 201))
    stubCompanion((url, options) => {
      if (String(url).endsWith('/items/validate')) return reply({})
      if (options.method === 'POST') return send(JSON.parse(options.body))
      return reply({items: []})
    })
    const view = openTree({
      permissions: {canViewPrivate: true, canEdit: applied},
    })
    await vi.waitFor(() => expect(parentButton(view)).toBeTruthy())
    const slotForm = await openSlot(view)
    await fillAndSubmit(slotForm)
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          kind: 'parent',
          person: aster.handle,
          family: 'finch-family',
          new_person: {name: {first_name: 'Ray', surname: 'Finch'}, gender: 1},
        })
      )
    )
    await vi.waitFor(() => expect(parentButton(view)).toBeNull())
    expect(view.appState.apiGet).toHaveBeenCalledTimes(applied ? 2 : 1)
  }
)

const parentItem = overrides =>
  item({
    kind: 'parent',
    person: {handle: aster.handle, name: 'Aster Finch'},
    parent_role: 'father',
    family: 'finch-family',
    ...overrides,
  })

const ray = {
  handle: 'ray-person',
  gramps_id: 'I3',
  profile: {handle: 'ray-person', name_given: 'Ray', name_surname: 'Finch'},
}
const asterWithFather = {
  ...aster,
  profile: {
    ...aster.profile,
    primary_parent_family: {
      handle: 'finch-family',
      father: {...ray.profile, gramps_id: ray.gramps_id},
      mother: {...eden.profile, handle: eden.handle},
    },
  },
  extended: {
    primary_parent_family: {
      ...aster.extended.primary_parent_family,
      father_handle: ray.handle,
    },
  },
}

test('clears the editor grant, aborts both reads, and skips companion reads as a Guest', async () => {
  const candidate = parentItem({
    origin: 'candidate',
    proposed: 'Editor-only candidate',
  })
  const lateItems = Promise.withResolvers()
  const lateChart = Promise.withResolvers()
  const pending = parentItem({id: 'other-pending', parent_role: 'mother'})
  let itemSignal
  const list = vi
    .fn()
    .mockImplementationOnce(() => reply({items: [candidate]}))
    .mockImplementationOnce((_url, {signal}) => {
      itemSignal = signal
      return lateItems.promise
    })
    .mockImplementation(() => reply({items: [pending]}))
  stubCompanion(list)
  const apiGet = vi
    .fn()
    .mockResolvedValueOnce({data: [aster, eden]})
    .mockImplementationOnce(() => lateChart.promise)
    .mockResolvedValue({data: [aster, eden]})
  const view = openTree({
    apiGet,
    permissions: {canViewPrivate: true, canEdit: true},
  })
  await vi.waitFor(() => expect(overlays(view).items).toEqual([candidate]))
  const oldChart = chart(view)
  const oldOverlay = overlays(view)
  view._slotSave = {
    grant: view._grant,
    grampsId: view.grampsId,
    chart: view.chart,
    item: candidate,
    body: {},
    slot: {kind: 'parent', role: 'father'},
  }
  await vi.waitFor(() => expect(receipt(view)).toBeTruthy())
  changeDatabase()
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  const chartSignal = apiGet.mock.calls[1][1].signal
  view.appState = {
    ...view.appState,
    permissions: {canEdit: false, canViewPrivate: true},
  }
  await vi.waitFor(() => expect(overlays(view).items).toEqual([pending]))
  expect(view.appState.auth).toBe(appState.auth)
  expect(chartSignal.aborted).toBe(true)
  expect(itemSignal.aborted).toBe(true)
  expect(oldChart.isConnected).toBe(false)
  expect(oldOverlay.isConnected).toBe(false)
  expect(receipt(view)).toBeNull()
  await openSlot(view)
  lateChart.resolve({data: [asterWithFather, ray]})
  lateItems.resolve(await reply({items: [candidate]}))
  await vi.waitFor(() => {
    expect(overlays(view).items).toEqual([pending])
    expect(chart(view).data).toEqual([aster, eden])
  })

  const calls = list.mock.calls.length
  view.appState = {...view.appState, permissions: {canViewPrivate: false}}
  await vi.waitFor(() => {
    expect(dialog(view)).toBeNull()
    expect(overlays(view)).toBeNull()
    expect(buttons(view)).toHaveLength(0)
  })
  expect(list).toHaveBeenCalledTimes(calls)
})

test('removes the displayed chart and selection when the server withdraws access', async () => {
  stubCompanion(() => reply({items: []}))
  const apiGet = vi
    .fn()
    .mockResolvedValueOnce({data: [aster, eden]})
    .mockResolvedValueOnce({error: 'Forbidden', errorDetail: {status: 403}})
  const view = openTree({apiGet})
  await vi.waitFor(() => expect(chart(view)?.data).toEqual([aster, eden]))
  expect(view.renderRoot.querySelector('#selected-person')).toBeTruthy()
  changeDatabase()
  await vi.waitFor(() => expect(view.error).toBe(true))
  expect(chart(view)).toBeNull()
  expect(view.renderRoot.querySelector('#selected-person')).toBeNull()
})

test('restarts selected-person reads when a verified link is removed', async () => {
  const linkedPerson = {handle: aster.handle}
  const list = vi.fn(() => reply({items: []}))
  stubCompanion(list)
  const view = openTree({linkedPerson, identity: {verified_link: true}})
  const slotForm = await openSlot(view)
  const previousOverlay = overlays(view)
  view.appState = {...view.appState, identity: {verified_link: false}}
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  expect(slotForm.isConnected).toBe(false)
  expect(previousOverlay.isConnected).toBe(false)
  expect(view.appState.apiGet).toHaveBeenCalledTimes(2)
})

test('keeps the existing admin edit mode and opens the missing partner form', async () => {
  stubCompanion(() => reply({items: []}))
  const view = openTree({permissions: {canEdit: true, canViewPrivate: true}})
  const slotForm = await openSlot(view, 'marriage')
  expect(slotForm.slot).toEqual({kind: 'marriage', person: aster.handle})
  expect(slotForm.renderRoot.querySelector('#slot-heading').textContent).toBe(
    'Partner of Aster'
  )
  expect(
    view.renderRoot.querySelector('grampsjs-tree-chart-add-person')
  ).toBeTruthy()
  view.renderRoot.querySelector('md-fab').click()
  await vi.waitFor(() => expect(chart(view).canEdit).toBe(true))
  expect(parentButton(view)).toBeTruthy()
  expect(view.appState.apiGet).toHaveBeenCalledTimes(1)
  expect(view.appState.apiGet.mock.calls[0][0]).toContain(
    'profile=self,families'
  )
})

test.each([false, true])(
  'targets the selected family without inferring placement (one parent: %s)',
  async alone => {
    const mateo = {handle: 'mateo', name_given: 'Mateo'}
    const couple = {
      handle: 'couple',
      father: alone ? null : mateo,
      mother: {handle: aster.handle},
      children: [{handle: 'iris', name_given: 'Iris'}],
    }
    const selected = {
      ...aster,
      family_list: [couple.handle],
      profile: {...aster.profile, families: [couple]},
      extended: {
        ...aster.extended,
        families: [
          {
            handle: couple.handle,
            father_handle: alone ? null : mateo.handle,
            mother_handle: aster.handle,
          },
        ],
      },
    }
    const submitted = vi.fn(() =>
      reply({
        item: item({
          kind: 'birth',
          person: {handle: aster.handle},
          state: 'applied',
        }),
        applied: true,
      })
    )
    stubCompanion((url, options) => {
      if (String(url).endsWith('/items/validate')) return reply({})
      if (options.method === 'POST') return submitted(JSON.parse(options.body))
      return reply({items: []})
    })
    const view = openTree(
      {permissions: {canEdit: true, canViewPrivate: true}},
      {data: [selected, eden]}
    )
    const slotForm = await openSlot(view, 'birth')
    expect(buttons(view).map(button => button.textContent.trim())).toEqual([
      'Add Aster’s father',
      ...(alone
        ? ['Add a partner for Aster', 'Add Aster’s child']
        : ['Add a child of Aster and Mateo']),
    ])
    expect(slotForm.slot.family).toBe(alone ? undefined : couple.handle)
    expect(slotForm.renderRoot.querySelector('#slot-heading').textContent).toBe(
      alone ? 'New child of Aster' : 'New child of Aster and Mateo'
    )
    if (alone) {
      slotForm.renderRoot
        .querySelector('[data-choice="family"][data-value="couple"]')
        .click()
      await slotForm.updateComplete
    }
    await fillAndSubmit(slotForm, 'Lucas Finch')
    await vi.waitFor(() => expect(submitted).toHaveBeenCalledOnce())
    const [body] = submitted.mock.calls[0]
    expect(body).toMatchObject({kind: 'birth', person: aster.handle})
    expect(body.family).toBe(couple.handle)
    expect(body).not.toHaveProperty('parent_alone')
  }
)

test('publishes one invalidation for an applied save after leaving the cached tree', async () => {
  const post = Promise.withResolvers()
  const send = vi.fn(() => post.promise)
  const changed = vi.fn()
  window.addEventListener('db:changed', changed)
  try {
    stubCompanion((url, options) => {
      if (String(url).endsWith('/items/validate')) return reply({})
      if (options.method === 'POST') return send()
      return reply({items: []})
    })
    const view = openTree()
    view.appState.apiGet
      .mockResolvedValueOnce({data: [aster, eden]})
      .mockResolvedValue({data: [asterWithFather, eden, ray]})
    const slotForm = await openSlot(view)
    await fillAndSubmit(slotForm)
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    view.active = false
    await view.updateComplete
    expect(slotForm.isConnected).toBe(false)
    post.resolve(
      await reply({item: parentItem({state: 'applied'}), applied: true})
    )
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce())
    expect(view.appState.apiGet).toHaveBeenCalledTimes(1)
    view.active = true
    await vi.waitFor(() => expect(chart(view).data).toContain(ray))
    expect(view.appState.apiGet).toHaveBeenCalledTimes(2)
    expect(parentButton(view)).toBeNull()
    expect(receipt(view)).toBeNull()
  } finally {
    window.removeEventListener('db:changed', changed)
  }
})

test('refreshes one person’s waiting items and frees the same parent slot after withdrawal', async () => {
  let waiting = []
  const list = vi.fn(() => reply({items: waiting}))
  stubCompanion((url, options) => {
    if (String(url).endsWith('/items/validate')) return reply({})
    if (options.method === 'POST') {
      waiting = [parentItem()]
      return reply({item: waiting[0]})
    }
    return list(url)
  })
  const view = openTree()
  const slotForm = await openSlot(view)
  await fillAndSubmit(slotForm)
  await vi.waitFor(() => {
    expect(parentButton(view)).toBeNull()
    expect(receipt(view)?.message).toBe('Waiting for one more relative')
  })
  waiting = []
  changeDatabase()
  await vi.waitFor(() => {
    expect(parentButton(view)).toBeTruthy()
    expect(receipt(view)).toBeNull()
    expect(overlays(view).items).toEqual([])
  })
  expect(list).toHaveBeenCalledTimes(2)
  expect(
    list.mock.calls.every(([url]) =>
      String(url).endsWith('/people/aster-person/items')
    )
  ).toBe(true)
  expect(view.appState.apiGet).toHaveBeenCalledTimes(2)
})

test('consumes the applied admin result and its Undo without creating a waiting receipt (AE8)', async () => {
  const focus = vi.spyOn(SVGElement.prototype, 'focus')
  const applied = parentItem({state: 'applied', actions: ['undo']})
  let people = [aster, eden]
  const post = vi.fn((url, body) => {
    if (String(url).endsWith('/reverse')) {
      people = [aster, eden]
      return reply({item: {...applied, state: 'reversed', actions: []}})
    }
    expect(body).toMatchObject({kind: 'parent', family: 'finch-family'})
    people = [asterWithFather, eden, ray]
    return reply({item: applied, applied: true, created: ray.handle}, 201)
  })
  stubCompanion((url, options) => {
    if (String(url).endsWith('/items/validate')) return reply({})
    if (options.method === 'POST')
      return post(url, options.body && JSON.parse(options.body))
    return reply({items: []})
  })
  const view = openTree({
    permissions: {canEdit: true, canViewPrivate: true},
    apiGet: vi.fn(async () => ({data: people})),
  })
  const slotForm = await openSlot(view)
  await fillAndSubmit(slotForm)
  const marked = () =>
    chart(view).renderRoot.querySelector(
      '.person-card[aria-label$="Just added"]'
    )
  await vi.waitFor(() => {
    expect(marked()?.textContent).toContain('Just added')
    expect(receipt(view)?.href).toBe('/person/I3')
    expect(focus.mock.contexts).toContain(marked())
  })
  expect(marked().querySelector('.just-added-outline')).toBeTruthy()
  expect(receipt(view).message).toBe('Ray Finch is now Aster Finch’s father.')
  expect(overlays(view).items).toEqual([])
  expect(post).toHaveBeenCalledOnce()
  const actions = receipt(view).renderRoot.querySelector(
    'grampsjs-companion-actions'
  )
  await actions.updateComplete
  const undo = [
    ...actions.renderRoot.querySelectorAll(
      'md-filled-button, md-outlined-button, md-text-button'
    ),
  ].find(button => button.textContent.trim() === 'Undo')
  expect(undo).toBeTruthy()
  undo.click()
  await actions.updateComplete
  const confirm = [
    ...actions.renderRoot.querySelectorAll(
      'md-dialog [slot="actions"] md-text-button'
    ),
  ].find(button => button.textContent.trim() === 'Undo')
  expect(confirm).toBeTruthy()
  confirm.click()
  await vi.waitFor(() => {
    expect(post).toHaveBeenCalledTimes(2)
    expect(marked()).toBeNull()
    expect(parentButton(view)).toBeTruthy()
    expect(receipt(view).href).toBeFalsy()
    expect(receipt(view).message).toBe('The change was undone.')
  })
})

test('keeps the same key on retries and assigns a new key to a newly opened slot', async () => {
  const requests = []
  stubCompanion((url, options) => {
    if (String(url).endsWith('/items/validate')) return reply({})
    if (options.method === 'POST') {
      requests.push(options)
      if (requests.length === 1) return reply({}, 503)
      return reply({item: parentItem()})
    }
    return reply({items: []})
  })
  const auth = {...appState.auth, claims: {sub: 'relative', tree: 'tree'}}
  const view = openTree({auth})
  const slotForm = await openSlot(view)
  await fillAndSubmit(slotForm)
  await vi.waitFor(() =>
    expect(slotForm._outstanding?.needsRecovery).toBe(true)
  )
  slotForm.renderRoot.querySelector('form').requestSubmit()
  await vi.waitFor(() => expect(receipt(view)).toBeTruthy())
  const key = request => request.headers['Idempotency-Key']
  expect(key(requests[0])).toBeTruthy()
  expect(key(requests[1])).toBe(key(requests[0]))
  expect(requests[1].body).toBe(requests[0].body)
  const partner = await openSlot(view, 'marriage')
  await fillAndSubmit(partner, 'Lark Finch')
  await vi.waitFor(() => expect(requests).toHaveLength(3))
  expect(key(requests[2])).not.toBe(key(requests[0]))
})

test.each([false, true])(
  'replays the exact save after navigation when the first response has arrived: %s',
  async firstResponseArrived => {
    const first = Promise.withResolvers()
    const requests = []
    const validate = vi.fn(() =>
      reply({
        namesakes: [{handle: 'ray-person', name: 'Ray Finch', role: 'parent'}],
      })
    )
    const result = () => reply({item: parentItem()}, 201)
    stubCompanion((url, options) => {
      if (String(url).endsWith('/items/validate')) return validate()
      if (options.method !== 'POST') return reply({items: []})
      requests.push(options)
      return requests.length === 1 ? first.promise : result()
    })
    const auth = {...appState.auth, claims: {sub: 'relative', tree: 'tree'}}
    const view = openTree({auth})
    const slotForm = await openSlot(view)
    await fillAndSubmit(slotForm)
    const different = () =>
      slotForm.renderRoot.querySelector('#different-person')
    await vi.waitFor(() => expect(different()).toBeTruthy())
    different().click()
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    view.active = false
    await view.updateComplete
    expect(slotForm.isConnected).toBe(false)
    if (firstResponseArrived) {
      first.resolve(await result())
      await vi.waitFor(() => expect(slotForm._busy).toBe(false))
    }
    view.active = true
    const reopened = await openSlot(view)
    await fillAndSubmit(reopened)
    await vi.waitFor(() => expect(receipt(view)).toBeTruthy())
    if (!firstResponseArrived) {
      first.resolve(await result())
      await vi.waitFor(() => expect(slotForm._busy).toBe(false))
    }
    expect(requests).toHaveLength(2)
    expect(validate).toHaveBeenCalledOnce()
    expect(requests[1].headers['Idempotency-Key']).toBe(
      requests[0].headers['Idempotency-Key']
    )
    expect(requests[1].body).toBe(requests[0].body)
  }
)
