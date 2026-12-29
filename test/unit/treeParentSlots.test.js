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
      companionFeatures: {picture: true},
      path: {page: 'tree', pageId: 'ancestor', pageId2: aster.gramps_id},
      apiGet: vi.fn(async () => response),
      ...overrides,
    },
  })
}

const buttons = view => [
  ...(view.renderRoot
    .querySelector('grampsjs-tree-chart')
    ?.renderRoot.querySelectorAll('.parent-slot-card button') ?? []),
]
const dialog = view => view.renderRoot.querySelector('#parent-slot-dialog')
const form = view => dialog(view)?.querySelector('grampsjs-slot-form')

test.each(['ancestor', 'descendant', 'hourglass'])(
  'opens the shared form from the %s tree using the data already loaded',
  async chart => {
    const items = vi.fn(() => reply({items: []}))
    stubCompanion(items)
    const view = openTree({
      path: {page: 'tree', pageId: chart, pageId2: aster.gramps_id},
    })
    await vi.waitFor(() => expect(buttons(view)).toHaveLength(1))
    expect(view.appState.apiGet).toHaveBeenCalledOnce()
    expect(items).toHaveBeenCalledOnce()
    expect(buttons(view)[0].getAttribute('aria-label')).toBe(
      'Add Aster’s father'
    )
    buttons(view)[0].click()
    await view.updateComplete
    await form(view).updateComplete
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

test('keeps the legacy editor when the picture switch is off', async () => {
  stubCompanion(() => reply({items: []}))
  const view = openTree({
    companionFeatures: {picture: false},
    permissions: {canEdit: true, canViewPrivate: true},
  })
  await vi.waitFor(() =>
    expect(
      view.renderRoot.querySelector('grampsjs-tree-chart-add-person')
    ).toBeTruthy()
  )
  expect(buttons(view)).toHaveLength(0)
  expect(view.renderRoot.querySelector('md-fab')).toBeTruthy()
})

test('does not offer additions to guests or beyond the existing chart limit', async () => {
  stubCompanion(() => reply({items: []}))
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
    await vi.waitFor(() => expect(buttons(view)).toHaveLength(1))
    buttons(view)[0].click()
    await view.updateComplete
    const slotForm = form(view)
    await slotForm.updateComplete
    const field = slotForm.renderRoot.querySelector('[name="fullName"]')
    field.value = 'Ray Finch'
    field.dispatchEvent(new Event('input', {bubbles: true, composed: true}))
    await slotForm.updateComplete
    slotForm.renderRoot.querySelector('[data-value="Family story"]').click()
    await slotForm.updateComplete
    slotForm.renderRoot
      .querySelector('form')
      .dispatchEvent(new Event('submit', {cancelable: true}))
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
    await vi.waitFor(() => expect(buttons(view)).toHaveLength(0))
    expect(view.appState.apiGet).toHaveBeenCalledTimes(applied ? 2 : 1)
  }
)
