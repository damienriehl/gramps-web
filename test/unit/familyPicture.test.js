import {isDeepStrictEqual} from 'node:util'
import {afterEach, expect, test, vi} from 'vitest'

import {addedRelative} from '../../src/components/GrampsjsFamilyPicture.js'
import '../../src/views/GrampsjsViewPerson.js'
import '../../src/views/GrampsjsViewFamily.js'
import {
  appState,
  item,
  mount,
  reply,
  stubCompanion,
} from './companionFixtures.js'

const mateo = {
  handle: 'MATEO',
  gramps_id: 'I2',
  name_given: 'Mateo',
  name_surname: 'Reed',
}
const lucas = {
  handle: 'LUCAS',
  gramps_id: 'I3',
  name_given: 'Lucas',
  name_surname: 'Ruiz',
  gender: 1,
  birth: {date: '2012'},
}
const couple = {
  handle: 'F1',
  gramps_id: 'F1',
  father: mateo,
  mother: {handle: 'NORA', gramps_id: 'I1'},
  children: [],
}
const nora = {
  handle: 'NORA',
  gramps_id: 'I1',
  gender: 0,
  alternate_names: [],
  primary_name: {first_name: 'Nora', surname_list: []},
  profile: {name_given: 'Nora', name_surname: 'Ruiz', families: [couple]},
  family_list: ['F1'],
  extended: {},
  backlinks: {},
}

const proposal = (overrides = {}) =>
  item({
    person: {handle: 'NORA', name: 'Nora Ruiz'},
    ...overrides,
  })

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function openPerson({
  permissions = appState.permissions,
  features = {picture: true, placement: true},
  load = () => nora,
  apiGet = async url => ({
    data: url.startsWith('/api/people/?') ? [load(url)] : load(url),
  }),
} = {}) {
  const view = mount('grampsjs-view-person', {
    active: true,
    grampsId: 'I1',
    appState: {
      ...appState,
      companionFeatures: features,
      permissions,
      path: {page: 'person', pageId: 'I1'},
      apiGet: vi.fn(async url =>
        url.includes('/transactions') ? {data: []} : apiGet(url)
      ),
    },
  })
  const root = () =>
    view.shadowRoot.querySelector('grampsjs-person')?.shadowRoot
  await vi.waitFor(() =>
    expect(root()?.querySelector('#section-relationships')).toBeTruthy()
  )
  return {
    view,
    root: root(),
    picture: root().querySelector('grampsjs-family-picture'),
  }
}

test.each([
  [{picture: true}, [], false],
  [{picture: true, placement: true}, [], true],
  [
    {picture: true},
    [
      proposal({
        kind: 'parent',
        parent_role: 'father',
        proposed: 'Rowan Birch',
      }),
    ],
    true,
  ],
  [
    {picture: true},
    [proposal({kind: 'parent', proposed: 'Rowan Birch'})],
    true,
  ],
])(
  'shows the Parents section only for available content (%j, %j)',
  async (features, items, visible) => {
    stubCompanion(() => reply({items}))
    const {picture} = await openPerson({features})
    await vi.waitFor(() => expect(picture.items).toEqual(items))
    const parents = picture.renderRoot.querySelector(
      'section[aria-label="Parents"]'
    )
    expect(Boolean(parents)).toBe(visible)
    if (items.length) expect(parents.textContent).toContain('Rowan Birch')
  }
)

test.each([{handle: 'MATEO'}, null])(
  'keeps the open family editor on first link settlement to %j and clears it on a tree change',
  async linkedPerson => {
    const family = {
      handle: 'F1',
      gramps_id: 'F1',
      profile: {...couple, father: {...mateo, name_given: 'Cedar'}},
      child_ref_list: [],
      extended: {},
      backlinks: {},
    }
    const reread = Promise.withResolvers()
    const readFamily = vi
      .fn()
      .mockResolvedValueOnce({data: [family]})
      .mockReturnValueOnce(reread.promise)
    const apiGet = url =>
      url.startsWith('/api/families/?')
        ? readFamily()
        : Promise.resolve({data: []})
    const auth = {
      ...appState.auth,
      claims: {sub: 'cedar-account', tree: 'cedar-tree'},
    }
    const view = mount('grampsjs-view-family', {
      active: true,
      grampsId: 'F1',
      appState: {
        ...appState,
        auth,
        apiGet,
        path: {page: 'family', pageId: 'F1'},
        permissions: {canViewPrivate: true, canEdit: true},
        companionFeatures: {picture: true},
      },
    })
    const titles = []
    view.addEventListener('page-title:changed', event =>
      titles.push(event.detail.title)
    )
    const profile = () => view.renderRoot.querySelector('grampsjs-family')
    await vi.waitFor(() => expect(titles.at(-1)).toContain('Cedar'))
    view._activateEditMode()
    await view.updateComplete
    const editor = profile()
    expect(editor.edit).toBe(true)

    view.appState = {...view.appState, linkedPerson}
    await view.updateComplete
    expect(readFamily).toHaveBeenCalledOnce()
    expect(profile()).toBe(editor)
    expect(editor.edit).toBe(true)

    auth.claims.tree = 'birch-tree'
    view.appState = {...view.appState}
    await view.updateComplete
    expect(readFamily).toHaveBeenCalledTimes(2)
    expect(editor.isConnected).toBe(false)
    expect(titles.at(-1)).toBe('')
    const publicFamily = {...family, profile: {}}
    reread.resolve({data: [publicFamily]})
    await vi.waitFor(() => expect(profile()?.data.profile).toEqual({}))
    expect(profile().edit).toBe(false)
  }
)

test.each([undefined, false, 'true'])(
  'hides unsafe placement actions without the server guarantee (%s)',
  async placement => {
    const pending = proposal({kind: 'birth', family: 'F1', proposed: 'Lark'})
    stubCompanion(() => reply({items: [pending]}))
    const {picture} = await openPerson({
      features: {picture: true, several: true, placement},
    })
    const root = picture.shadowRoot
    await vi.waitFor(() => expect(root.textContent).toContain('Lark'))
    expect(
      root.querySelector('[aria-label="Add a child of Nora and Mateo"]')
    ).toBeNull()
    expect(
      root.querySelector('[aria-label^="Add several children"]')
    ).toBeNull()
    expect(root.querySelector('[aria-label="Add Nora’s mother"]')).toBeNull()
    expect(
      root.querySelector('[aria-label="Add a partner for Nora"]')
    ).toBeTruthy()
    root.querySelector('[aria-label="Add Nora’s child"]').click()
    await picture.updateComplete
    const form = root.querySelector('grampsjs-slot-form')
    await form.updateComplete
    expect(form.renderRoot.querySelector('[data-value="F1"]')).toBeNull()
    expect(
      form.renderRoot.querySelector('[data-value="new-parent"]')
    ).toBeTruthy()
  }
)

test.each([
  [true, true],
  [false, false],
  [false, undefined],
])(
  'renders named slots with editing %s and sibling adding %s',
  async (canEdit, siblings) => {
    stubCompanion(() => reply({items: []}))
    const {picture, root, view} = await openPerson({
      permissions: {canViewPrivate: true, canEdit},
      features: {
        picture: true,
        placement: true,
        ...(siblings !== undefined && {siblings}),
      },
    })
    await picture.updateComplete
    expect(view._reportedTitle.title).toBe('Nora Ruiz')
    expect(root.querySelector('grampsjs-relationships')).toBeNull()
    expect(Boolean(root.querySelector('grampsjs-companion-suggest'))).toBe(
      !canEdit
    )
    expect(view.shadowRoot.querySelector('md-fab')).toBeNull()
    const more = picture.shadowRoot.querySelector('#person-more-details')
    expect(Boolean(more)).toBe(canEdit)
    const familyEditor = picture.shadowRoot.querySelector(
      'md-text-button[href="/family/F1/edit"]'
    )
    expect(Boolean(familyEditor)).toBe(canEdit)
    const slots = [...picture.shadowRoot.querySelectorAll('.slot')]
    expect(slots.map(slot => slot.getAttribute('aria-label'))).toEqual([
      'Add Nora’s mother',
      'Add Nora’s father',
      'Add a child of Nora and Mateo',
      'Add a partner for Nora',
      'Add Nora’s child',
      ...(siblings ? ['Add a brother or sister for Nora'] : []),
      'Birth date',
    ])
    expect(slots.every(slot => slot.textContent.trim().length > 1)).toBe(true)
    picture.shadowRoot.querySelector('#add-someone').click()
    await picture.updateComplete
    const siblingChoices = picture.shadowRoot.querySelectorAll(
      '.choices [aria-label="Add a brother or sister"]'
    )
    expect(siblingChoices).toHaveLength(siblings ? 1 : 0)
    if (more) {
      more.click()
      await view.updateComplete
      expect(view.edit).toBe(true)
    }
  }
)

test.each([{}, {date: '1984'}, {place: 'Pine Grove'}])(
  'offers a first birth date only for an empty birth profile (%j)',
  async birth => {
    stubCompanion(() => reply({items: []}))
    const {picture} = await openPerson({
      load: () => ({...nora, profile: {...nora.profile, birth}}),
    })
    const root = picture.shadowRoot
    expect(root.textContent).not.toContain('Fix something')
    const birthDate = root.querySelector('[aria-label="Birth date"]')
    if (Object.keys(birth).length) {
      expect(birthDate).toBeNull()
      return
    }
    birthDate.click()
    await picture.updateComplete
    expect(formIn(picture).slot).toMatchObject({
      kind: 'correction',
      field: 'birth.date',
      firstBirth: true,
    })
  }
)

test.each([false, undefined])(
  'hides waiting sibling additions with siblings %s',
  async siblings => {
    stubCompanion(() =>
      reply({
        items: [proposal({kind: 'sibling', proposed: 'Clara Ruiz'})],
      })
    )
    const {picture} = await openPerson({features: {picture: true, siblings}})
    await vi.waitFor(() => expect(picture.items).toHaveLength(1))
    expect(picture.renderRoot.textContent).not.toContain('Clara Ruiz')
  }
)

test('keeps the live photo form mounted when the first linked person arrives', async () => {
  stubCompanion(() => reply({items: []}))
  const {root, view} = await openPerson({features: {}})
  const photos = root.querySelector('grampsjs-add-photos')
  const profile = Promise.withResolvers()
  view.appState.apiGet.mockReturnValueOnce(profile.promise)
  view.appState = {...view.appState, linkedPerson: {handle: 'MATEO'}}
  await view.updateComplete
  expect(photos.isConnected).toBe(true)
  expect(root.querySelector('grampsjs-add-photos')).toBe(photos)
  profile.resolve({data: [nora]})
  await vi.waitFor(() => expect(view.loading).toBe(false))
})

test('does not match a new relative by name when the saved handle is absent', () => {
  const refreshed = {
    ...nora,
    profile: {...nora.profile, families: [{...couple, children: [lucas]}]},
  }
  const saved = {
    item: {},
    result: {created: 'OTHER-LUCAS'},
    slot: {kind: 'birth', person: 'NORA'},
    body: {new_person: {name: {first_name: 'Lucas', surname: 'Ruiz'}}},
  }
  expect(addedRelative(refreshed, nora, saved)).toBeUndefined()
})

test.each([
  [{picture: false}, appState.permissions],
  [{}, appState.permissions],
  [{picture: true}, {canViewPrivate: false, canEdit: false}],
])(
  'keeps the current relationships list for the switch off or a Guest',
  async (features, permissions) => {
    stubCompanion(() => reply({items: []}))
    const {picture, root} = await openPerson({features, permissions})
    expect(picture).toBeNull()
    expect(root.querySelector('grampsjs-relationships')).toBeTruthy()
    expect(Boolean(root.querySelector('grampsjs-companion-suggest'))).toBe(
      permissions.canViewPrivate
    )
  }
)

test('uses the legacy family reads to show cropped, lazy portraits on visible cards', async () => {
  const iona = {handle: 'IONA', gramps_id: 'I4', name_given: 'Iona'}
  const lark = {handle: 'LARK', gramps_id: 'I5', name_given: 'Lark'}
  const ash = {handle: 'ASH', gramps_id: 'I6', name_given: 'Ash'}
  const parentFamily = {
    handle: 'PARENTS',
    gramps_id: 'F2',
    mother: iona,
    children: [nora, lark, {}],
  }
  const halfFamily = {handle: 'HALF', gramps_id: 'F3', children: [ash]}
  const emptyFamily = {handle: 'EMPTY', gramps_id: 'F4', children: [{}]}
  const person = {
    ...nora,
    profile: {
      ...nora.profile,
      primary_parent_family: parentFamily,
      families: [{...couple, children: [lucas]}, emptyFamily],
    },
  }
  const withPhoto = (relative, ref, properties = {}) => ({
    handle: relative.handle,
    media_list: [{ref, ...properties}],
  })
  const reads = {
    'F1&extend=father_handle,mother_handle': {
      father: withPhoto(mateo, 'partner-photo', {rect: [10, 20, 70, 80]}),
      mother: withPhoto(nora, 'subject-photo'),
    },
    'F1&extend=child_ref_list': {children: [withPhoto(lucas, 'child-photo')]},
    'F2&extend=father_handle,mother_handle': {
      father: withPhoto({handle: 'OMITTED'}, 'omitted-photo'),
      mother: withPhoto(iona, 'parent-photo'),
    },
    'F2&extend=child_ref_list': {children: [withPhoto(lark, 'sibling-photo')]},
    'F3&extend=child_ref_list': {
      children: [withPhoto(ash, 'half-sibling-photo')],
    },
  }
  const prefix = '/api/families/?gramps_id='
  const apiGet = vi.fn(async url => ({
    data: [{extended: reads[url.slice(prefix.length)]}],
  }))
  const picture = mount('grampsjs-family-picture', {
    appState: {...appState, companionFeatures: {picture: true}, apiGet},
    person,
  })
  const thumbnail = id =>
    picture.shadowRoot
      .querySelector(`[href="/person/${id}"] grampsjs-img`)
      ?.shadowRoot.querySelector('img')
  await vi.waitFor(() => expect(thumbnail('I2')).toBeTruthy())
  picture.halfSiblingFamilies = [halfFamily]
  await vi.waitFor(() => expect(thumbnail('I6')).toBeTruthy())
  for (const [id, path] of [
    ['I2', 'partner-photo/cropped/10/20/70/80'],
    ['I3', 'child-photo'],
    ['I4', 'parent-photo'],
    ['I5', 'sibling-photo'],
    ['I6', 'half-sibling-photo'],
  ]) {
    const image = thumbnail(id)
    expect(image?.getAttribute('src')).toContain(
      `/api/media/${path}/thumbnail/40?`
    )
    expect(image.getAttribute('src')).toContain('square=true')
    expect(image.getAttribute('alt')).toBe('')
    expect(image.loading).toBe('lazy')
    expect(image.classList.contains('round')).toBe(true)
    expect(
      image.getRootNode().host.closest('[aria-hidden="true"]')
    ).toBeTruthy()
  }
  expect(
    picture.shadowRoot.querySelectorAll('.card grampsjs-img')
  ).toHaveLength(5)
  expect(
    picture.shadowRoot.querySelector('[href="/person/I3"]').textContent
  ).toContain('2012')
  expect(apiGet.mock.calls.map(([url]) => url).sort()).toEqual(
    Object.keys(reads)
      .map(key => prefix + key)
      .sort()
  )
})

test('hides unavailable portraits and never applies a reply from a previous reader', async () => {
  const response = Promise.withResolvers()
  const initial = {
    ...appState,
    companionFeatures: {picture: true},
    apiGet: vi.fn(() => response.promise),
  }
  const picture = mount('grampsjs-family-picture', {
    appState: initial,
    person: nora,
  })
  const card = () => picture.shadowRoot.querySelector('[href="/person/I2"]')
  const avatar = () => card().querySelector('[aria-hidden="true"]')
  await picture.updateComplete
  expect(initial.apiGet).toHaveBeenCalledOnce()
  expect(avatar().querySelector('grampsjs-icon')).toBeTruthy()

  const apiGet = vi.fn(async () => ({
    data: [
      {
        extended: {
          father: {
            handle: mateo.handle,
            media_list: [
              {ref: 'removed-by-handle'},
              {ref: 'removed-by-checksum'},
            ],
            extended: {
              media: [{}, {checksum: 'removed-copy', mime: 'image/png'}],
            },
          },
        },
      },
    ],
  }))
  picture.appState = {
    ...initial,
    auth: {...initial.auth, claims: {sub: 'new-reader'}},
    hiddenPhotos: {handles: ['removed-by-handle'], checksums: ['removed-copy']},
    apiGet,
  }
  await picture.updateComplete
  response.resolve({
    data: [
      {
        extended: {
          father: {
            handle: mateo.handle,
            media_list: [{ref: 'previous-readers-photo'}],
          },
        },
      },
    ],
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(apiGet).toHaveBeenCalledOnce()
  expect(avatar().querySelector('grampsjs-img')).toBeNull()
  expect(avatar().querySelector('grampsjs-icon')).toBeTruthy()
  expect(card().textContent).toContain('Mateo Reed')

  picture.appState = {
    ...picture.appState,
    hiddenPhotos: {handles: [], checksums: []},
    photoStatus: 'pending',
  }
  await picture.updateComplete
  expect(avatar().querySelector('grampsjs-img')).toBeNull()
  picture.appState = {...picture.appState, photoStatus: 'ready'}
  await vi.waitFor(() =>
    expect(avatar().querySelector('grampsjs-img')).toBeTruthy()
  )
  expect(apiGet).toHaveBeenCalledOnce()
  picture.appState = {
    ...picture.appState,
    permissions: {canViewPrivate: false},
    apiGet: vi.fn(),
  }
  await picture.updateComplete
  expect(picture.appState.apiGet).not.toHaveBeenCalled()
  expect(avatar().querySelector('grampsjs-img')).toBeNull()
})

test.each([
  ['Birth', 'Adopted', 'Adoptive parents'],
  ['Stepchild', 'Birth', 'Stepparents'],
  ['Foster', 'Foster', 'Foster parents'],
  ['Unknown', 'Birth', 'Other parents'],
])(
  'groups parent families using %s and %s child links',
  async (mrel, frel, heading) => {
    const birth = {
      handle: 'BIRTH',
      mother: {handle: 'IONA', name_given: 'Iona'},
    }
    const other = {
      handle: 'OTHER',
      father: {handle: 'FELIX', name_given: 'Felix'},
    }
    const send = vi.fn((url, options) => {
      if (options.method !== 'POST') return reply({items: []})
      if (url.endsWith('/items/validate')) return reply({})
      return reply(
        {item: proposal({kind: 'parent', parent_role: 'mother'})},
        201
      )
    })
    stubCompanion(send)
    const {picture} = await openPerson({
      load: () => ({
        ...nora,
        profile: {
          ...nora.profile,
          primary_parent_family: birth,
          other_parent_families: [other],
        },
        extended: {
          parent_families: [
            {
              handle: other.handle,
              child_ref_list: [
                {ref: lucas.handle, frel: 'Birth', mrel: 'Birth'},
                {ref: nora.handle, frel, mrel},
              ],
            },
            {handle: birth.handle},
          ],
        },
      }),
    })
    await picture.updateComplete
    const parents = picture.shadowRoot.querySelector(
      'section[aria-label=Parents]'
    )
    const groups = parents.querySelectorAll('[role=group]')
    expect(groups).toHaveLength(2)
    const [primary, secondary] = groups
    expect(primary.textContent).toContain('Iona')
    expect(primary.textContent).toContain('Add Nora’s father')
    expect(primary.textContent).not.toContain('Felix')
    expect(secondary.querySelector('h5').textContent).toBe(heading)
    expect(secondary.textContent).toContain('Felix')
    expect(secondary.textContent).not.toContain('Iona')
    secondary.querySelector('[aria-label="Add Nora’s mother"]').click()
    await picture.updateComplete
    const form = formIn(picture)
    await enterName(form, 'Tess Ruiz')
    await submitSlot(form)
    await vi.waitFor(() => {
      const posts = send.mock.calls.filter(
        ([, options]) => options.method === 'POST'
      )
      expect(posts.map(([url]) => url.split('/').at(-1))).toEqual([
        'validate',
        'items',
      ])
      for (const [, options] of posts)
        expect(JSON.parse(options.body)).toMatchObject({
          kind: 'parent',
          family: other.handle,
          new_person: {name: {first_name: 'Tess', surname: 'Ruiz'}, gender: 0},
        })
    })
  }
)

test('shows a waiting parent in the picture and keeps a name correction by its fact', async () => {
  stubCompanion(() =>
    reply({
      items: [
        proposal({
          kind: 'parent',
          field: 'parent',
          parent_role: 'mother',
          proposed: 'Iona Hart',
        }),
        proposal({id: 'fix', field: 'name', proposed: 'Nora Rose'}),
        proposal({
          id: 'child',
          kind: 'birth',
          field: 'children',
          family: 'F2',
          proposed: 'Wren Reed',
          state: 'validated-needs-review',
        }),
        proposal({
          id: 'child-without-family',
          kind: 'birth',
          field: 'children',
          proposed: 'Robin Reed',
        }),
      ],
    })
  )
  const second = {
    handle: 'F2',
    father: {handle: 'ASH', gramps_id: 'I4', name_given: 'Ash'},
    children: [],
  }
  const {picture, root} = await openPerson({
    load: () => ({
      ...nora,
      profile: {...nora.profile, families: [couple, second]},
    }),
  })
  const group = title =>
    picture.shadowRoot.querySelector(`.couple[aria-label="${title}"]`)
  await vi.waitFor(() => {
    const parents = picture.shadowRoot.querySelector(
      'section[aria-label=Parents]'
    )
    expect(parents.querySelector('.pending').textContent).toContain('Iona Hart')
    expect(parents.querySelector('.pending').textContent).toContain(
      'Waiting for one more relative'
    )
    expect(parents.querySelector('[aria-label="Add Nora’s mother"]')).toBeNull()
    const inline = root.querySelector(
      'grampsjs-companion-overlays[data-fact=name]'
    )
    expect(inline.items.map(entry => entry.id)).toEqual(['fix'])
    expect(group('Nora and Mateo').textContent).not.toContain('Wren Reed')
    expect(
      group('Nora and Ash').querySelector('.pending').textContent
    ).toContain('Waiting for an admin')
    expect(group('Nora and Ash').textContent).not.toContain('Robin Reed')
    const generic = picture.shadowRoot.querySelector(
      'section[aria-label="Partners and children"] > .group'
    )
    expect(generic.querySelector('.pending').textContent).toContain(
      'Robin Reed'
    )
    expect(generic.textContent).not.toContain('Wren Reed')
  })
  expect(
    picture.shadowRoot.querySelectorAll(
      'section[aria-label="Partners and children"] .couple'
    )
  ).toHaveLength(2)
})

test('drops editor items, receipts, and in-flight reads on a same-session downgrade', async () => {
  const adminItems = Promise.withResolvers()
  const memberItems = Promise.withResolvers()
  const editorRelationships = Promise.withResolvers()
  const candidate = proposal({
    origin: 'candidate',
    kind: 'parent',
    parent_role: 'father',
    proposed: 'Editor-only candidate',
  })
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({items: [candidate]}))
    .mockImplementationOnce(() => adminItems.promise)
    .mockImplementationOnce(() => memberItems.promise)
  stubCompanion((url, options) =>
    url.endsWith('/NORA/items') ? fetch(url, options) : reply({}, 404)
  )
  const mother = {handle: 'IONA', name_given: 'Iona'}
  const person = {
    ...nora,
    profile: {
      ...nora.profile,
      primary_parent_family: {handle: 'PARENTS', mother},
    },
  }
  let editor = true
  const {view, picture} = await openPerson({
    permissions: {canEdit: true, canViewPrivate: true},
    apiGet: async url => {
      if (url.startsWith('/api/people/?'))
        return {data: [structuredClone(person)]}
      return editor
        ? editorRelationships.promise
        : {data: {profile: {families: []}}}
    },
  })
  await vi.waitFor(() =>
    expect(picture.shadowRoot.textContent).toContain('Editor-only candidate')
  )
  const slot = {kind: 'parent', person: 'NORA', role: 'father'}
  picture.dispatchEvent(
    new CustomEvent('companion:picture-saved', {
      bubbles: true,
      composed: true,
      detail: {
        result: {item: candidate, applied: false},
        body: {kind: 'parent'},
        slot,
      },
    })
  )
  await vi.waitFor(() => expect(receiptIn(picture)).toBeTruthy())
  const oldItems = view._companionItems._load()
  const oldRelationships = view._halfSiblingRequest
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  editor = false
  view.appState = {
    ...view.appState,
    permissions: {canEdit: false, canViewPrivate: true},
  }
  const currentPicture = () =>
    view.shadowRoot
      .querySelector('grampsjs-person')
      ?.shadowRoot.querySelector('grampsjs-family-picture')
  await vi.waitFor(() => {
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(picture.isConnected).toBe(false)
    expect(currentPicture().shadowRoot.textContent).not.toContain(
      'Editor-only candidate'
    )
    expect(receiptIn(currentPicture())).toBeUndefined()
  })
  const visible = {
    ...candidate,
    id: 'visible',
    origin: 'relative',
    proposed: 'Visible relative',
  }
  memberItems.resolve(await reply({items: [visible]}))
  await vi.waitFor(() =>
    expect(currentPicture().shadowRoot.textContent).toContain(
      'Visible relative'
    )
  )
  adminItems.resolve(await reply({items: [candidate]}))
  editorRelationships.resolve({
    data: {profile: {families: [{handle: 'OTHER', mother, children: [lucas]}]}},
  })
  await Promise.all([oldItems, oldRelationships])
  await vi.waitFor(() => {
    expect(currentPicture().shadowRoot.textContent).toContain(
      'Visible relative'
    )
    expect(currentPicture().shadowRoot.textContent).not.toContain(
      'Editor-only candidate'
    )
    expect(
      currentPicture().shadowRoot.querySelector('[href="/person/I3"]')
    ).toBeNull()
  })
})

test('can start a family on a page without any recorded relatives', async () => {
  stubCompanion(() => reply({items: []}))
  const {picture} = await openPerson({
    load: () => ({
      ...nora,
      family_list: [],
      profile: {...nora.profile, families: []},
    }),
  })
  await picture.updateComplete
  expect(
    picture.shadowRoot.querySelector('[aria-label="Add Nora’s mother"]')
  ).toBeTruthy()
  expect(
    picture.shadowRoot.querySelector('[aria-label="Add Nora’s child"]')
  ).toBeTruthy()
})

const formIn = picture =>
  [...picture.shadowRoot.querySelectorAll('grampsjs-slot-form')].find(
    form => !form.suspended
  )

async function enterName(form, value) {
  await form.updateComplete
  const name = form.shadowRoot.querySelector('[name=fullName]')
  name.value = value
  name.dispatchEvent(new Event('input', {bubbles: true, composed: true}))
  await form.updateComplete
}

async function submitSlot(form) {
  form.shadowRoot.querySelector('[data-value="I was there"]').click()
  await form.updateComplete
  form.shadowRoot
    .querySelector('form')
    .dispatchEvent(new Event('submit', {cancelable: true}))
}

async function saveChild(picture) {
  picture.shadowRoot
    .querySelector('[aria-label="Add a child of Nora and Mateo"]')
    .click()
  await picture.updateComplete
  const form = formIn(picture)
  await enterName(form, 'Lucas Ruiz')
  await submitSlot(form)
}

function stubChild(
  applied,
  {
    afterReverse,
    receiptFamily = true,
    action = 'undo',
    readItems = () => reply({items: []}),
    reverseResponse = reversed => reply({item: reversed}),
    refusal,
  } = {}
) {
  const saved = proposal({
    kind: 'birth',
    field: 'children',
    proposed: 'Lucas Ruiz',
    family: 'F1',
    state: applied ? 'applied' : 'pending',
    actions: applied ? [action] : [],
  })
  let inTree = false
  const draft = {
    kind: 'birth',
    person: 'NORA',
    source: 'I was there.',
    value: {},
    family: 'F1',
    expected_placement: ['MATEO', 'NORA'],
    field: 'children',
    new_person: {name: {first_name: 'Lucas', surname: 'Ruiz'}},
    ask_namesakes: true,
  }
  const fetch = vi.fn((url, options) => {
    if (url.endsWith('/items/validate'))
      return isDeepStrictEqual(JSON.parse(options.body), draft)
        ? reply({})
        : reply({error: 'invalid_payload'}, 422)
    if (url.endsWith('/reverse')) {
      if (refusal !== 'changed') inTree = false
      afterReverse?.()
      const item = {
        ...saved,
        state: inTree ? saved.state : 'reversed',
        actions: [],
      }
      return refusal
        ? reply(
            {
              error: 'conflict',
              message: 'A later change must be undone first.',
              item,
            },
            409
          )
        : reverseResponse(item)
    }
    if (url.endsWith('/NORA/items')) return readItems()
    if (url.endsWith('/items')) {
      if (!isDeepStrictEqual(JSON.parse(options.body), draft))
        return reply({error: 'invalid_payload'}, 422)
      inTree = applied
      const receipt = {...saved}
      if (!receiptFamily) delete receipt.family
      return reply(
        {item: receipt, applied, ...(inTree && {created: lucas.handle})},
        201
      )
    }
    return reply({}, 404)
  })
  stubCompanion(fetch)
  return {
    fetch,
    load: () =>
      inTree
        ? {
            ...nora,
            profile: {
              ...nora.profile,
              families: [{...couple, children: [lucas]}],
            },
          }
        : nora,
  }
}

async function undoReceipt(receipt, action = 'undo') {
  const actions = receipt.querySelector('grampsjs-companion-actions')
  await actions.updateComplete
  actions.shadowRoot.querySelector(`[data-action=${action}]`).click()
  await actions.updateComplete
  const confirm = [
    ...actions.shadowRoot.querySelectorAll('md-dialog md-text-button'),
  ].find(button => button.textContent.includes('Undo'))
  expect(confirm).toBeTruthy()
  confirm.click()
}

test('refreshes and focuses a named save status, adds a badge, and undo refreshes the picture again', async () => {
  const {picture} = await openPerson(stubChild(true))
  await saveChild(picture)
  const root = picture.shadowRoot
  const saved = () => root.querySelector('grampsjs-just-added')?.shadowRoot
  await vi.waitFor(() => {
    const card = root.querySelector('.highlight')
    expect(card.querySelector('.just-added').textContent.trim()).toBe(
      'Just added'
    )
    expect(card.textContent).toContain('Son, born 2012')
    expect(saved().activeElement?.textContent).toContain(
      'Lucas is now Nora and Mateo’s son.'
    )
  })
  expect(saved().querySelector('[href="/person/I3"]').textContent).toContain(
    'Open Lucas’s page'
  )
  await undoReceipt(saved())
  await vi.waitFor(() => {
    expect(root.querySelector('.highlight')).toBeNull()
    expect(root.querySelector('[href="/person/I3"]')).toBeNull()
    expect(saved().activeElement?.textContent).toContain(
      'The change was undone.'
    )
  })
})

test('refreshes an open person timeline after adding a child', async () => {
  const {load} = stubChild(true)
  const olderEvent = {handle: 'earlier-birth', type: 'Birth'}
  const newEvent = {handle: 'lucas-birth', type: 'Birth'}
  const {view, picture} = await openPerson({
    apiGet: async url => {
      const person = load()
      if (url.includes('/timeline'))
        return {data: person === nora ? [olderEvent] : [olderEvent, newEvent]}
      return {data: url.startsWith('/api/people/?') ? [person] : person}
    },
  })
  const profile = view.renderRoot.querySelector('grampsjs-person')
  profile.dispatchEvent(
    new Event('person:timeline-needed', {bubbles: true, composed: true})
  )
  await vi.waitFor(() => expect(profile.timelineData).toEqual([olderEvent]))
  await saveChild(picture)
  await vi.waitFor(() =>
    expect(profile.timelineData).toEqual([olderEvent, newEvent])
  )
})

test('refreshes the reopened profile when its detached child save finishes', async () => {
  const response = Promise.withResolvers()
  const send = vi.fn(() => response.promise)
  stubCompanion((url, options) => {
    if (url.endsWith('/items/validate')) return reply({})
    if (options.method === 'POST') return send()
    return reply({items: []})
  })
  let person = nora
  const {view, picture} = await openPerson({load: () => person})
  await saveChild(picture)
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())

  view.active = false
  view.grampsId = ''
  await view.updateComplete
  expect(picture.isConnected).toBe(false)
  view.grampsId = nora.gramps_id
  view.active = true
  const reopened = () =>
    view.renderRoot
      .querySelector('grampsjs-person')
      ?.renderRoot?.querySelector('grampsjs-family-picture')
  await vi.waitFor(() => expect(reopened()).toBeTruthy())
  expect(reopened().renderRoot.querySelector('[href="/person/I3"]')).toBeNull()

  person = {
    ...nora,
    profile: {...nora.profile, families: [{...couple, children: [lucas]}]},
  }
  response.resolve(
    await reply({
      item: proposal({kind: 'birth', state: 'applied'}),
      applied: true,
    })
  )
  await vi.waitFor(() =>
    expect(
      reopened().renderRoot.querySelector('[href="/person/I3"]')
    ).toBeTruthy()
  )
})

test('refreshes a family record opened while its child addition is still saving', async () => {
  const response = Promise.withResolvers()
  const send = vi.fn(() => response.promise)
  stubCompanion((url, options) => {
    if (url.endsWith('/items/validate')) return reply({})
    if (options.method === 'POST') return send()
    return reply({items: []})
  })
  const {view, picture} = await openPerson()
  await saveChild(picture)
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  view.active = false
  await view.updateComplete
  expect(picture.isConnected).toBe(false)

  let data = {
    handle: 'F1',
    gramps_id: 'F1',
    profile: couple,
    child_ref_list: [],
    backlinks: {},
    extended: {},
  }
  const family = mount('grampsjs-view-family', {
    active: true,
    grampsId: data.gramps_id,
    appState: {
      ...view.appState,
      path: {page: 'family', pageId: data.gramps_id},
      apiGet: vi.fn(async () => ({data: [data]})),
    },
  })
  const children = () =>
    family.renderRoot.querySelector('grampsjs-family')?.data.profile.children
  await vi.waitFor(() => expect(children()).toEqual([]))
  data = {
    ...data,
    profile: {...couple, children: [lucas]},
    child_ref_list: [{ref: lucas.handle}],
  }
  response.resolve(
    await reply({
      item: proposal({kind: 'birth', state: 'applied'}),
      applied: true,
    })
  )
  await vi.waitFor(() => expect(children()).toEqual([lucas]))
})

test.each([
  ['birth', 'Add a child of Nora and Mateo'],
  ['partner', 'Add a partner for Nora'],
  ['parent', 'Add Nora’s father'],
])(
  'invalidates other pages when a %s save finishes after navigation',
  async (kind, label) => {
    const sent = Promise.withResolvers()
    const response = Promise.withResolvers()
    stubCompanion((url, options) => {
      if (url.endsWith('/items/validate')) return reply({})
      if (options.method === 'POST') {
        sent.resolve(options)
        return response.promise
      }
      return reply({items: []})
    })
    const changed = vi.fn()
    window.addEventListener('db:changed', changed)
    try {
      const {view, picture} = await openPerson()
      picture.shadowRoot.querySelector(`[aria-label="${label}"]`).click()
      await picture.updateComplete
      const form = formIn(picture)
      await enterName(form, 'Lucas Ruiz')
      await submitSlot(form)
      const {signal, body} = await sent.promise
      expect(JSON.parse(body).kind).toBe(kind)
      view.active = false
      await view.updateComplete
      expect(picture.isConnected).toBe(false)
      expect(signal?.aborted ?? false).toBe(false)
      response.resolve(
        await reply({item: proposal({kind, state: 'applied'}), applied: true})
      )
      await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce())
    } finally {
      window.removeEventListener('db:changed', changed)
    }
  }
)

test('offers Undo for an editor receipt that grants only reverse', async () => {
  const fixture = stubChild(true, {action: 'reverse'})
  const {picture} = await openPerson({
    ...fixture,
    permissions: {canEdit: true, canViewPrivate: true},
  })
  await saveChild(picture)
  await vi.waitFor(() => {
    expect(picture.shadowRoot.querySelector('.highlight')).toBeTruthy()
    const actions = receiptIn(picture).querySelector(
      'grampsjs-companion-actions'
    )
    expect(
      actions.shadowRoot.querySelector('[data-action=reverse]').textContent
    ).toContain('Undo')
  })
  await undoReceipt(receiptIn(picture), 'reverse')
  await vi.waitFor(() => {
    expect(picture.shadowRoot.querySelector('[href="/person/I3"]')).toBeNull()
    expect(receiptIn(picture).textContent).toContain('The change was undone.')
  })
  expect(
    fixture.fetch.mock.calls.filter(([url]) => url.endsWith('/reverse'))
  ).toHaveLength(1)
})

test('keeps the same Undo mounted when the save finishes before Undo returns', async () => {
  const profileGate = Promise.withResolvers()
  const undoGate = Promise.withResolvers()
  let writingUndo = false
  const fixture = stubChild(true, {
    afterReverse: () => {
      writingUndo = true
    },
    reverseResponse: async reversed => {
      await undoGate.promise
      return reply({item: reversed})
    },
  })
  let profileReads = 0
  const {picture} = await openPerson({
    apiGet: async url => {
      if (!url.startsWith('/api/people/?')) return {data: []}
      const person = fixture.load()
      if (++profileReads === 2) await profileGate.promise
      return {data: [person]}
    },
  })
  await saveChild(picture)
  await vi.waitFor(() =>
    expect(receiptIn(picture)?.textContent).toContain(
      'Refreshing the family picture'
    )
  )
  const receipt = receiptIn(picture)
  const actions = receipt.querySelector('grampsjs-companion-actions')
  await undoReceipt(receipt)
  await vi.waitFor(() => expect(writingUndo).toBe(true))
  profileGate.resolve()
  await vi.waitFor(() =>
    expect(picture.shadowRoot.querySelector('.highlight')).toBeTruthy()
  )
  expect(receiptIn(picture)).toBe(receipt)
  expect(actions.isConnected).toBe(true)
  undoGate.resolve()
  await vi.waitFor(() => {
    expect(picture.shadowRoot.querySelector('[href="/person/I3"]')).toBeNull()
    expect(receipt.textContent).toContain('The change was undone.')
  })
})

test.each([
  ['already reversed', 'Someone already undid this.'],
  ['changed', 'A later change must be undone first.'],
])('explains a refused Undo when %s', async (refusal, message) => {
  const fixture = stubChild(true, {refusal})
  const {picture, view} = await openPerson(fixture)
  await saveChild(picture)
  await vi.waitFor(() =>
    expect(picture.shadowRoot.querySelector('.highlight')).toBeTruthy()
  )
  const reads = () =>
    view.appState.apiGet.mock.calls.filter(([url]) =>
      url.startsWith('/api/people/?')
    ).length
  const before = reads()
  await undoReceipt(receiptIn(picture))
  await vi.waitFor(() => {
    expect(
      receiptIn(picture).querySelector('[role=alert]')?.textContent
    ).toContain(message)
    expect(
      receiptIn(picture).querySelector('grampsjs-companion-actions')
    ).toBeNull()
    const reversed = refusal === 'already reversed'
    expect(
      Boolean(picture.shadowRoot.querySelector('[href="/person/I3"]'))
    ).toBe(!reversed)
    expect(reads()).toBe(before + Number(reversed))
  })
})

test.each(['older', 'missing'])(
  'a fast save restarts the initial list with a %s saved item',
  async listed => {
    const initial = Promise.withResolvers()
    const other = proposal({
      id: 'another',
      kind: 'sibling',
      proposed: 'Clara Ruiz',
    })
    const stale = proposal({
      revision: 2,
      kind: 'birth',
      proposed: 'Old version',
      family: 'F1',
    })
    const readItems = vi
      .fn()
      .mockImplementationOnce(() => initial.promise)
      .mockImplementation(() =>
        reply({items: listed === 'older' ? [other, stale] : [other]})
      )
    const fixture = stubChild(false, {readItems})
    const {picture} = await openPerson({
      ...fixture,
      features: {picture: true, placement: true, siblings: true},
    })
    await vi.waitFor(() => expect(readItems).toHaveBeenCalledTimes(1))
    await saveChild(picture)
    const pictureText = () => picture.shadowRoot.textContent
    await vi.waitFor(() => {
      expect(pictureText()).toContain('Clara Ruiz')
      expect(pictureText()).toContain('Lucas Ruiz')
      expect(pictureText()).not.toContain('Old version')
    })
    initial.resolve(await reply({items: [other, stale]}))
    await picture.updateComplete
    expect(readItems).toHaveBeenCalledTimes(2)
    expect(pictureText()).toContain('Lucas Ruiz')
  }
)

test.each(['profile', 'relationships'])(
  'keeps a named save receipt and retries only the failed %s read',
  async failedRead => {
    const fixture = stubChild(true)
    const mother = {handle: 'IONA', name_given: 'Iona'}
    const parentFamily = {handle: 'PARENTS', mother}
    const savedRead = Promise.withResolvers()
    const profile = () => {
      const record = fixture.load()
      return {
        ...record,
        profile: {...record.profile, primary_parent_family: parentFamily},
      }
    }
    const load = vi.fn(async url => {
      const isProfile = url.startsWith('/api/people/?')
      const data = isProfile
        ? [profile()]
        : {profile: {families: [parentFamily]}}
      if (
        fixture.load() !== nora &&
        (isProfile ? 'profile' : 'relationships') === failedRead
      )
        return savedRead.promise.then(error => (error ? {error} : {data}))
      return {data}
    })
    const {picture} = await openPerson({apiGet: load})
    await saveChild(picture)
    await vi.waitFor(() => {
      expect(receiptIn(picture)?.activeElement?.textContent).toContain('Lucas')
      expect(receiptIn(picture).textContent).toContain(
        'Refreshing the family picture'
      )
    })
    savedRead.resolve('Unavailable')
    await vi.waitFor(() => {
      expect(receiptIn(picture).textContent).toContain('Lucas')
      expect(receiptIn(picture).textContent).toContain(
        'Could not refresh the family picture.'
      )
      expect(
        picture.shadowRoot.querySelector('.picture').hasAttribute('inert')
      ).toBe(true)
    })
    const readsBeforeRetry = load.mock.calls.length
    load.mockImplementation(async url => ({
      data: url.startsWith('/api/people/?')
        ? [profile()]
        : {profile: {families: [parentFamily]}},
    }))
    receiptIn(picture).querySelector('md-outlined-button').click()
    await vi.waitFor(() => {
      expect(
        picture.shadowRoot.querySelector('.highlight').textContent
      ).toContain('Lucas')
      expect(receiptIn(picture).textContent).toContain(
        'Lucas is now Nora and Mateo’s son.'
      )
    })
    const retry = load.mock.calls.slice(readsBeforeRetry).map(([url]) => url)
    expect(retry.filter(url => url.startsWith('/api/people/?'))).toHaveLength(
      failedRead === 'profile' ? 1 : 0
    )
    expect(
      retry.filter(url => url.startsWith('/api/people/IONA?'))
    ).toHaveLength(1)
    expect(
      fixture.fetch.mock.calls.filter(([url]) => url.endsWith('/api/items'))
    ).toHaveLength(1)
  }
)

test('names a linked partner in the receipt when the profile reread fails', async () => {
  let linked = false
  const partner = {
    handle: 'ASH',
    profile: {name_given: 'Ash', name_surname: 'Reed'},
  }
  stubCompanion((url, options) => {
    if (url.endsWith('/NORA/items')) return reply({items: []})
    if (
      !url.endsWith('/api/items') ||
      JSON.parse(options.body).value !== partner.handle
    )
      return reply({error: 'invalid_payload'}, 422)
    linked = true
    return reply(
      {
        applied: true,
        item: proposal({
          kind: 'marriage',
          field: 'spouse',
          state: 'applied',
          proposed_name: null,
          proposed: 'Ash Reed',
        }),
      },
      201
    )
  })
  const {picture} = await openPerson({
    apiGet: async () => (linked ? {error: 'Unavailable'} : {data: [nora]}),
  })
  picture.shadowRoot
    .querySelector('[aria-label="Add a partner for Nora"]')
    .click()
  await picture.updateComplete
  const form = formIn(picture)
  await form.updateComplete
  const root = form.shadowRoot
  root.querySelector('[data-value=existing]').click()
  await form.updateComplete
  root.querySelector('[data-picker=person]').dispatchEvent(
    new CustomEvent('select-object:changed', {
      detail: {objects: [{handle: partner.handle, object: partner}]},
    })
  )
  await submitSlot(form)
  await vi.waitFor(() => {
    expect(receiptIn(picture).textContent).toContain(
      'Ash Reed is now Nora’s partner.'
    )
    expect(receiptIn(picture).textContent).toContain(
      'Could not refresh the family picture.'
    )
  })
})

test('Add another opens the same family, and the badge lasts only for the visit', async () => {
  const {view, picture} = await openPerson(stubChild(true))
  await saveChild(picture)
  await vi.waitFor(() =>
    expect(picture.shadowRoot.querySelector('.highlight')).toBeTruthy()
  )
  const current = picture
  const feedback = current.shadowRoot.querySelector('grampsjs-just-added')
  const another = [
    ...feedback.shadowRoot.querySelectorAll('md-outlined-button'),
  ].find(button => button.textContent.includes('Add another'))
  another.click()
  await current.updateComplete
  expect(
    current.shadowRoot.querySelector('grampsjs-slot-form').slot.family
  ).toBe('F1')
  view.active = false
  await view.updateComplete
  view.active = true
  await view.updateComplete
  const nextVisit = view.shadowRoot
    .querySelector('grampsjs-person')
    .shadowRoot.querySelector('grampsjs-family-picture')
  await nextVisit.updateComplete
  expect(nextVisit.shadowRoot.querySelector('.highlight')).toBeNull()
})

test.each([true, false])(
  'places a pending child in the submitted couple and announces the wait (family in receipt: %s)',
  async receiptFamily => {
    const {picture} = await openPerson(stubChild(false, {receiptFamily}))
    await saveChild(picture)
    await vi.waitFor(() => {
      expect(
        picture.shadowRoot.querySelector('.couple .pending')?.textContent
      ).toContain('Lucas Ruiz')
      const status = picture.shadowRoot.querySelector('grampsjs-just-added')
        ?.shadowRoot.activeElement
      expect(status?.textContent).toContain('Waiting for one more relative')
      expect(picture.shadowRoot.querySelector('.just-added')).toBeNull()
    })
  }
)

test.each([
  ['mother', 'Same mother'],
  ['father', 'Same father'],
])('labels the half sibling who shares a %s', async (role, label) => {
  stubCompanion(() => reply({items: []}))
  const mother = {handle: 'IONA', name_given: 'Iona'}
  const father = {handle: 'MIRO', name_given: 'Miro'}
  const parentFamily = {
    handle: 'PARENTS',
    mother,
    father,
    children: [nora, lucas],
  }
  const halfSibling = {
    handle: 'ASH',
    gramps_id: 'I4',
    name_given: 'Ash',
    name_surname: 'Hart',
  }
  const load = url => {
    if (url.startsWith(`/api/people/${parentFamily[role].handle}?`))
      return {
        profile: {
          families: [
            parentFamily,
            {
              handle: 'OTHER_FAMILY',
              [role]: parentFamily[role],
              children: [halfSibling],
            },
            {
              handle: 'HIDDEN_PARENT',
              children: [
                {...halfSibling, handle: 'UNRELATED', gramps_id: 'I5'},
              ],
            },
          ],
        },
      }
    return {
      ...nora,
      profile: {...nora.profile, primary_parent_family: parentFamily},
    }
  }
  const {picture} = await openPerson({load})
  const card = id =>
    picture.shadowRoot.querySelector(
      `section[aria-label="Brothers and sisters"] [href="/person/${id}"]`
    )
  await vi.waitFor(() => {
    expect(card('I4')?.textContent).toContain('Ash Hart')
    expect(card('I4').querySelector('small')?.textContent).toBe(label)
  })
  expect(card('I3').querySelector('small')).toBeNull()
  expect(card('I5')).toBeNull()
})

const receiptIn = picture =>
  picture.shadowRoot.querySelector('grampsjs-just-added')?.shadowRoot

test.each(['failure', 'superseded'])(
  'offers a read-only Undo retry after a %s profile refresh',
  async type => {
    const first = Promise.withResolvers()
    const second = Promise.withResolvers()
    const duringReverse = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    let reversed = false
    const fixture = stubChild(true, {
      afterReverse: () => {
        reversed = true
      },
    })
    const {view, picture} = await openPerson({
      apiGet: async url =>
        reversed
          ? duringReverse()
          : {
              data: url.startsWith('/api/people/?')
                ? [fixture.load()]
                : fixture.load(),
            },
    })
    await saveChild(picture)
    await vi.waitFor(() => expect(receiptIn(picture)).toBeTruthy())
    await undoReceipt(receiptIn(picture))
    await vi.waitFor(() => {
      expect(duringReverse).toHaveBeenCalledOnce()
      expect(receiptIn(picture).textContent).toContain(
        'Refreshing the family picture'
      )
      expect(receiptIn(picture).textContent).not.toContain(
        'The change was undone.'
      )
    })
    if (type === 'superseded') {
      const latest = view._updateData(false)
      await vi.waitFor(() => expect(duringReverse).toHaveBeenCalledTimes(2))
      first.resolve({data: [nora]})
      second.resolve({error: 'Unavailable'})
      await latest
    } else {
      first.resolve({error: 'Unavailable'})
      duringReverse.mockReset()
    }
    await vi.waitFor(() => {
      expect(receiptIn(picture).textContent).toContain(
        'Could not refresh the family picture.'
      )
      expect(receiptIn(picture).textContent).not.toContain(
        'The change was undone.'
      )
      expect(
        picture.shadowRoot.querySelector('a[href="/person/I3"]')
      ).toBeTruthy()
    })
    duringReverse.mockResolvedValue({data: [nora]})
    receiptIn(picture).querySelector('md-outlined-button').click()
    await vi.waitFor(() => {
      expect(receiptIn(picture).activeElement?.textContent).toContain(
        'The change was undone.'
      )
      expect(
        picture.shadowRoot.querySelector('a[href="/person/I3"]')
      ).toBeNull()
    })
    expect(
      fixture.fetch.mock.calls.filter(([url]) => url.endsWith('/reverse'))
    ).toHaveLength(1)
  }
)

test('waits for new half-sibling data and clears stale cards even if that read fails', async () => {
  const mother = {handle: 'IONA', name_given: 'Iona'}
  const parentFamily = {handle: 'PARENTS', mother, children: [nora]}
  const halfFamily = {handle: 'OTHER_FAMILY', mother, children: [lucas]}
  const profile = () => ({
    ...nora,
    profile: {...nora.profile, primary_parent_family: parentFamily},
  })
  let reversed = false
  const halfRead = Promise.withResolvers()
  let afterReverse = halfRead.promise
  stubCompanion(url =>
    url.endsWith('/reverse')
      ? reply({item: proposal({kind: 'sibling', state: 'reversed'})})
      : reply({items: []})
  )
  const {view, picture} = await openPerson({
    features: {picture: true, siblings: true},
    apiGet: async url =>
      url.startsWith('/api/people/?')
        ? {data: [profile()]}
        : reversed
        ? afterReverse
        : {data: {profile: {families: [parentFamily, halfFamily]}}},
  })
  await vi.waitFor(() =>
    expect(
      picture.shadowRoot.querySelector('a[href="/person/I3"]')
    ).toBeTruthy()
  )
  const item = proposal({kind: 'sibling', state: 'applied', actions: ['undo']})
  view._companionSaved = {
    applied: true,
    item,
    result: {item},
    body: {},
    relative: lucas,
    slot: {kind: 'sibling', person: 'NORA'},
  }
  await vi.waitFor(() => expect(receiptIn(picture)).toBeTruthy())
  reversed = true
  await undoReceipt(receiptIn(picture))
  await vi.waitFor(() => {
    expect(receiptIn(picture).textContent).toContain(
      'Refreshing the family picture'
    )
    expect(picture.shadowRoot.querySelector('a[href="/person/I3"]')).toBeNull()
  })
  halfRead.resolve({error: 'Unavailable'})
  await vi.waitFor(() => {
    expect(receiptIn(picture).textContent).toContain('Try again')
    expect(receiptIn(picture).textContent).not.toContain(
      'The change was undone.'
    )
  })
  afterReverse = Promise.resolve({data: {profile: {families: [parentFamily]}}})
  receiptIn(picture).querySelector('md-outlined-button').click()
  await vi.waitFor(() =>
    expect(receiptIn(picture).textContent).toContain('The change was undone.')
  )
})

test('clears the old half-sibling branch when a new profile removes its parent', async () => {
  const mother = {handle: 'IONA', name_given: 'Iona'}
  const father = {handle: 'MIRO', name_given: 'Miro'}
  const otherChild = {
    ...lucas,
    handle: 'CLARA',
    gramps_id: 'I4',
    name_given: 'Clara',
  }
  let removed = false
  const fatherRead = Promise.withResolvers()
  stubCompanion(() => reply({items: []}))
  const {view, picture} = await openPerson({
    apiGet: async url => {
      if (url.startsWith('/api/people/?'))
        return {
          data: [
            {
              ...nora,
              profile: {
                ...nora.profile,
                primary_parent_family: removed
                  ? {handle: 'NEW', father}
                  : {handle: 'PARENTS', mother, father},
              },
            },
          ],
        }
      if (url.includes('/IONA?'))
        return {
          data: {
            profile: {families: [{handle: 'HALF', mother, children: [lucas]}]},
          },
        }
      if (removed) return fatherRead.promise
      return {data: {profile: {families: []}}}
    },
  })
  const card = id => picture.shadowRoot.querySelector(`a[href="/person/${id}"]`)
  await vi.waitFor(() => expect(card('I3')).toBeTruthy())
  removed = true
  await view._updateData(false)
  await vi.waitFor(() => {
    expect(picture.shadowRoot.textContent).not.toContain('Iona')
    expect(card('I3')).toBeNull()
  })
  fatherRead.resolve({
    data: {
      profile: {families: [{handle: 'OTHER', father, children: [otherChild]}]},
    },
  })
  await vi.waitFor(() => expect(card('I4')).toBeTruthy())
  expect(card('I3')).toBeNull()
})

test.each([
  'applied',
  'applied-while-resuming',
  'waiting',
  'waiting-then-visible',
  'waiting-then-rejected',
  'waiting-then-approved-in-page',
])(
  'keeps the sibling draft after the missing-parent save (%s)',
  async scenario => {
    const instant = scenario.startsWith('applied')
    const mother = {handle: 'IONA', name_given: 'Iona'}
    const father = {
      handle: 'MIRO',
      gramps_id: 'I4',
      name_given: 'Miro',
      name_surname: 'Ruiz',
    }
    const family = {handle: 'PARENTS', mother}
    const updated = {...family, father}
    const siblingDraft = {
      kind: 'sibling',
      person: 'NORA',
      targets: {person: 'NORA'},
      proposed: {
        sibling: {
          name: {first_name: 'Clara', surname: 'Ruiz'},
          shared: 'father',
        },
      },
      source: 'I was there.',
    }
    const parentItem = proposal({
      kind: 'parent',
      field: 'parent',
      parent_role: 'father',
      state: instant ? 'applied' : 'validated-needs-review',
      actions: instant ? ['undo'] : [],
    })
    let applied = false
    let parentPending = false
    let rejected = false
    const profileGate = Promise.withResolvers()
    const waitingList = Promise.withResolvers()
    const send = vi.fn((url, options) => {
      if (url.endsWith('/NORA/items')) {
        if (scenario === 'waiting-then-rejected' && !rejected)
          return waitingList.promise
        return reply({
          items: parentPending && !applied && !rejected ? [parentItem] : [],
        })
      }
      if (url.endsWith('/items/validate')) return reply({})
      if (!url.endsWith('/items')) return reply({}, 404)
      const body = JSON.parse(options.body)
      if (body.kind === 'sibling') {
        if (isDeepStrictEqual(body, siblingDraft) && !applied)
          return reply({error: 'shared_parent_missing', role: 'father'}, 422)
        const expected = structuredClone(siblingDraft)
        if (!applied) expected.proposed.sibling.shared = 'mother'
        return isDeepStrictEqual(body, expected)
          ? reply({item: proposal({kind: 'sibling'})}, 201)
          : reply({error: 'invalid_payload'}, 422)
      }
      if (
        body.kind !== 'parent' ||
        body.new_person?.name?.first_name !== 'Miro'
      )
        return reply({error: 'invalid_payload'}, 422)
      applied = instant
      parentPending = !instant
      return reply(
        instant
          ? {item: parentItem, applied, created: father.handle}
          : {item: parentItem, admin_review: true},
        201
      )
    })
    stubCompanion(send)
    const load = url =>
      url.startsWith('/api/people/?')
        ? {
            ...nora,
            profile: {
              ...nora.profile,
              primary_parent_family: applied ? updated : family,
            },
          }
        : {profile: {families: [applied ? updated : family]}}
    const {picture, view} = await openPerson({
      permissions: {canEdit: true, canViewPrivate: true},
      features: {picture: true, siblings: true},
      apiGet: async url => {
        const isProfile = url.startsWith('/api/people/?')
        if (isProfile && applied && scenario === 'applied-while-resuming')
          await profileGate.promise
        return {data: isProfile ? [load(url)] : load(url)}
      },
    })
    const root = picture.shadowRoot
    root
      .querySelector('[aria-label="Add a brother or sister for Nora"]')
      .click()
    await picture.updateComplete
    const sibling = formIn(picture)
    await enterName(sibling, 'Clara Ruiz')
    sibling.shadowRoot.querySelector('[data-value=father]').click()
    await sibling.updateComplete
    await submitSlot(sibling)
    await vi.waitFor(() =>
      expect(sibling.shadowRoot.querySelector('#missing-parent')).toBeTruthy()
    )
    sibling.shadowRoot
      .querySelector('#missing-parent md-outlined-button')
      .click()
    await picture.updateComplete
    const parent = formIn(picture)
    await enterName(parent, 'Miro Ruiz')
    await submitSlot(parent)
    await vi.waitFor(() => {
      const receipt = root.querySelector('grampsjs-just-added')
      expect(receipt?.closest('[inert]')).toBeNull()
      const message = instant
        ? scenario === 'applied'
          ? 'Miro is now Nora’s father.'
          : 'Refreshing the family picture'
        : 'Waiting for an admin'
      expect(receipt?.shadowRoot.activeElement?.textContent).toContain(message)
      if (scenario === 'applied') {
        expect(
          receipt.shadowRoot.querySelector('[href="/person/I4"]')
        ).toBeTruthy()
        expect(
          receipt.shadowRoot.querySelector('grampsjs-companion-actions')
        ).toBeTruthy()
      }
      expect(root.querySelector('.picture').hasAttribute('inert')).toBe(true)
      expect(sibling.suspended).toBe(true)
    })
    root.querySelector('#resume-sibling').click()
    await vi.waitFor(() => {
      expect(sibling.suspended).toBe(false)
      expect(sibling.shadowRoot.activeElement?.id).toBe('slot-heading')
      expect(sibling.shadowRoot.querySelector('[name=fullName]').value).toBe(
        'Clara Ruiz'
      )
    })
    if (scenario === 'applied-while-resuming') {
      expect(receiptIn(picture).textContent).toContain('Miro')
      profileGate.resolve()
      await vi.waitFor(() => {
        expect(receiptIn(picture).textContent).toContain(
          'Miro is now Nora’s father.'
        )
        expect(sibling.shadowRoot.activeElement?.id).toBe('slot-heading')
      })
    }
    if (!instant) {
      const root = sibling.shadowRoot
      expect(root.querySelector('#missing-parent').textContent).toContain(
        'Waiting for Nora’s father to be checked'
      )
      expect(root.querySelector('#missing-parent').textContent).not.toContain(
        'Add Nora’s father first'
      )
      expect(root.querySelector('md-filled-button[type=submit]').disabled).toBe(
        true
      )
      await submitSlot(sibling)
      const writes = () =>
        send.mock.calls.filter(([url]) => url.endsWith('/api/items'))
      expect(writes()).toHaveLength(2)
      if (scenario === 'waiting-then-visible') {
        applied = true
        const hidden = vi
          .spyOn(document, 'visibilityState', 'get')
          .mockReturnValue('hidden')
        try {
          const reads = () =>
            send.mock.calls.filter(([url]) => url.endsWith('/NORA/items'))
              .length
          const before = reads()
          document.dispatchEvent(new Event('visibilitychange'))
          await view.updateComplete
          expect(reads()).toBe(before)
          hidden.mockReturnValue('visible')
          document.dispatchEvent(new Event('visibilitychange'))
        } finally {
          hidden.mockRestore()
        }
      } else if (scenario === 'waiting-then-rejected') {
        await vi.waitFor(() =>
          expect(
            send.mock.calls.filter(([url]) => url.endsWith('/NORA/items'))
          ).toHaveLength(2)
        )
        rejected = true
        const checkAgain = root.querySelector(
          '#missing-parent md-outlined-button'
        )
        expect(checkAgain?.textContent).toContain('Check again')
        checkAgain.focus()
        checkAgain.click()
        await vi.waitFor(() => {
          expect(receiptIn(picture)).toBeUndefined()
          expect(
            root.querySelector('#missing-parent')?.textContent ?? ''
          ).not.toContain('Waiting for Nora’s father')
          expect(root.querySelector('[name=fullName]').value).toBe('Clara Ruiz')
          expect(root.activeElement?.id).toBe('slot-heading')
        })
        waitingList.resolve(await reply({items: [parentItem]}))
        root.querySelector('[data-value=mother]').click()
      } else if (scenario === 'waiting-then-approved-in-page') {
        applied = true
        picture.dispatchEvent(
          new CustomEvent('companion:item-updated', {
            bubbles: true,
            composed: true,
            detail: {item: {...parentItem, state: 'validated'}},
          })
        )
      } else root.querySelector('[data-value=mother]').click()
      await vi.waitFor(() =>
        expect(
          root.querySelector('md-filled-button[type=submit]').disabled
        ).toBe(false)
      )
      if (applied)
        expect(receiptIn(picture)?.textContent ?? '').not.toContain(
          'Waiting for an admin'
        )
      await submitSlot(sibling)
      await vi.waitFor(() => expect(formIn(picture)).toBeUndefined())
      expect(writes()).toHaveLength(3)
      expect(
        writes().filter(
          ([, options]) => JSON.parse(options.body).kind === 'parent'
        )
      ).toHaveLength(1)
    }
  }
)

test.each([true, false])(
  'asks one gap after a save and honors a skip (%s)',
  async gaps => {
    let skipped = false
    const fetch = vi.fn((url, options) => {
      if (url.endsWith('/gap/skip')) {
        expect(options.method).toBe('POST')
        expect(JSON.parse(options.body)).toEqual({
          person: 'NORA',
          fact: 'birth_year',
        })
        skipped = true
        return new Response(null, {status: 204})
      }
      return reply({
        gap: skipped
          ? null
          : {
              person: 'NORA',
              fact: 'birth_year',
              label: 'What year was Nora born?',
            },
      })
    })
    stubCompanion(fetch)
    const saved = {
      item: proposal({id: 'saved-child', kind: 'birth', state: 'applied'}),
      slot: {kind: 'birth', person: 'NORA'},
      applied: true,
    }
    const receipt = mount('grampsjs-just-added', {
      appState: {...appState, companionFeatures: {picture: true, gaps}},
      saved,
      offerGap: true,
    })
    await receipt.updateComplete
    if (!gaps) {
      expect(fetch).not.toHaveBeenCalled()
      expect(receipt.shadowRoot.querySelector('#gap-question')).toBeNull()
      return
    }
    await vi.waitFor(() =>
      expect(
        receipt.shadowRoot.querySelector('#gap-question')?.textContent
      ).toContain('What year was Nora born?')
    )
    receipt.shadowRoot.querySelector('#skip-gap').click()
    await vi.waitFor(() =>
      expect(receipt.shadowRoot.querySelector('#gap-question')).toBeNull()
    )
    receipt.saved = {...saved, item: {...saved.item, id: 'another-child'}}
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    expect(receipt.shadowRoot.querySelector('#gap-question')).toBeNull()
  }
)

test('opens the offered relative’s preset place form and stays quiet for a waiting parent', async () => {
  const fetch = vi.fn(() =>
    reply({
      gap: {
        person: 'MATEO',
        fact: 'birth_place',
        label: 'Where was Mateo born?',
      },
    })
  )
  stubCompanion(fetch)
  const picture = mount('grampsjs-family-picture', {
    appState: {
      ...appState,
      companionFeatures: {picture: true, gaps: true},
      apiGet: vi.fn(async () => ({
        data: {
          handle: 'MATEO',
          profile: mateo,
          primary_name: {
            first_name: 'Mateo',
            surname_list: [{surname: 'Reed'}],
          },
        },
      })),
    },
    person: nora,
    items: [proposal({kind: 'parent', parent_role: 'father'})],
    saved: {
      item: proposal({id: 'saved-for-gap', kind: 'birth', state: 'applied'}),
      body: {family: 'F1'},
      slot: {kind: 'birth', person: 'NORA', family: 'F1'},
      applied: true,
    },
  })
  await picture.updateComplete
  expect(fetch).not.toHaveBeenCalled()
  picture.items = []
  const receipt = picture.shadowRoot.querySelector('grampsjs-just-added')
  await vi.waitFor(() =>
    expect(receipt.shadowRoot.querySelector('#gap-question')).toBeTruthy()
  )
  receipt.shadowRoot.querySelector('#gap-question md-outlined-button').click()
  await vi.waitFor(() => {
    const slot = picture.shadowRoot.querySelector('grampsjs-slot-form')
    expect(slot?.shadowRoot?.querySelector('h3')?.textContent).toContain(
      'Fix where Mateo was born'
    )
    expect(slot?.slot).toMatchObject({person: 'MATEO', field: 'birth.place'})
  })
  expect(fetch.mock.calls[0][0]).toBe('/companion/api/people/NORA/gap')
})

test.each(['parent', 'death', 'changed offer', 'retry'])(
  'keeps a gap form closed when eligibility changes (%s)',
  async scenario => {
    const offered = {person: 'MATEO', fact: 'birth_place', label: 'Where?'}
    let gap = offered
    const fetch = vi.fn(() => reply({gap}))
    stubCompanion(fetch)
    const read = Promise.withResolvers()
    const readRelative = vi.fn(() => read.promise)
    const picture = mount('grampsjs-family-picture', {
      appState: {
        ...appState,
        companionFeatures: {picture: true, gaps: true},
        apiGet: url =>
          url.startsWith('/api/people/MATEO?') ? readRelative() : {data: []},
      },
      person: nora,
      saved: {
        item: proposal({id: 'saved-for-gap', kind: 'birth', state: 'applied'}),
        body: {family: 'F1'},
        slot: {kind: 'birth', person: 'NORA', family: 'F1'},
        applied: true,
      },
    })
    const receipt = () =>
      picture.shadowRoot.querySelector('grampsjs-just-added')?.shadowRoot
    await vi.waitFor(() =>
      expect(receipt()?.querySelector('#gap-question')).toBeTruthy()
    )
    receipt().querySelector('#gap-question md-outlined-button').click()
    await vi.waitFor(() => expect(readRelative).toHaveBeenCalledOnce())
    if (scenario === 'retry') {
      read.resolve({error: 'Unavailable'})
      await vi.waitFor(() =>
        expect(picture.shadowRoot.querySelector('[role="alert"]')).toBeTruthy()
      )
    }
    if (scenario === 'changed offer') gap = {...offered, fact: 'birth_year'}
    else {
      picture.items = [
        proposal(
          scenario === 'death'
            ? {kind: 'death', state: 'applied', awaiting_confirmation: true}
            : {kind: 'parent', parent_role: 'father'}
        ),
      ]
    }
    await picture.updateComplete
    if (scenario === 'retry') {
      expect(picture.shadowRoot.querySelector('[role="alert"]')).toBeNull()
      expect(readRelative).toHaveBeenCalledOnce()
    } else {
      read.resolve({data: {handle: 'MATEO', profile: mateo}})
      if (scenario === 'changed offer')
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    }
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(picture.shadowRoot.querySelector('grampsjs-slot-form')).toBeNull()
  }
)

test('keeps both batch child receipts and their own Undo actions after Done', async () => {
  const wren = {...lucas, name_given: 'Wren', handle: 'WREN', gramps_id: 'I4'}
  const children = new Map()
  const byId = new Map()
  const fetch = vi.fn((url, options) => {
    if (url.endsWith('/items/validate')) return reply({})
    if (url.endsWith('/reverse')) {
      const id = url.split('/').at(-2)
      children.delete(id)
      return reply({item: {...byId.get(id), state: 'reversed', actions: []}})
    }
    if (url === '/companion/api/items') {
      const body = JSON.parse(options.body)
      const child = body.new_person.name.first_name === 'Lucas' ? lucas : wren
      const item = proposal({
        id: child.handle,
        kind: 'birth',
        state: 'applied',
        actions: ['undo'],
      })
      children.set(item.id, child)
      byId.set(item.id, item)
      return reply({item, applied: true, created: child.handle}, 201)
    }
    return reply({items: []})
  })
  stubCompanion(fetch)
  const {picture} = await openPerson({
    features: {picture: true, placement: true, several: true},
    load: () => ({
      ...nora,
      profile: {
        ...nora.profile,
        families: [{...couple, children: [...children.values()]}],
      },
    }),
  })
  const root = picture.shadowRoot
  root
    .querySelector('[aria-label="Add several children of Nora and Mateo"]')
    .click()
  await picture.updateComplete
  const batch = root.querySelector('grampsjs-several-children')
  await batch.updateComplete
  batch.shadowRoot.querySelector('#add-row').click()
  await batch.updateComplete
  const rows = [...batch.shadowRoot.querySelectorAll('grampsjs-slot-form')]
  for (const [index, row] of rows.entries()) {
    await row.updateComplete
    const field = row.shadowRoot.querySelector('[name="fullName"]')
    field.value = index ? 'Wren Ruiz' : 'Lucas Ruiz'
    field.dispatchEvent(new Event('input', {bubbles: true, composed: true}))
  }
  batch.shadowRoot.querySelector('[data-source="I was there"]').click()
  await batch.updateComplete
  batch.shadowRoot.querySelector('#save-children').click()
  await vi.waitFor(() =>
    expect(rows[1].shadowRoot.textContent).toContain('Wren Ruiz was added.')
  )
  const done = [...batch.shadowRoot.querySelectorAll('md-text-button')].find(
    button => button.textContent.trim() === 'Done'
  )
  await vi.waitFor(() => expect(done.disabled).toBe(false))
  done.click()
  const receipts = () => [...root.querySelectorAll('grampsjs-just-added')]
  await vi.waitFor(() => {
    expect(receipts()).toHaveLength(2)
    for (const child of [lucas, wren]) {
      expect(
        root.querySelector(`.card[href="/person/${child.gramps_id}"]`)
          ?.textContent
      ).toContain('Just added')
      expect(
        receipts().find(receipt => receipt.name === child.name_given)
          ?.shadowRoot.textContent
      ).toContain(`${child.name_given} is now Nora and Mateo’s son.`)
    }
  })
  await undoReceipt(receipts()[0].shadowRoot)
  await vi.waitFor(() => {
    expect(root.querySelector('.card[href="/person/I3"]')).toBeNull()
    expect(
      root.querySelector('.card[href="/person/I4"]')?.textContent
    ).toContain('Just added')
  })
  await undoReceipt(receipts()[1].shadowRoot)
  await vi.waitFor(() =>
    expect(root.querySelector('.card[href="/person/I4"]')).toBeNull()
  )
})

test('keeps the gap request off for a guest even with both switches enabled', async () => {
  const fetch = vi.fn()
  stubCompanion(fetch)
  const receipt = mount('grampsjs-just-added', {
    appState: {
      ...appState,
      permissions: {canViewPrivate: false},
      companionFeatures: {picture: true, gaps: true},
    },
    saved: {
      item: proposal({kind: 'birth', state: 'applied'}),
      slot: {kind: 'birth', person: 'NORA'},
      applied: true,
    },
    offerGap: true,
  })
  await receipt.updateComplete
  expect(fetch).not.toHaveBeenCalled()
  expect(receipt.shadowRoot.querySelector('#gap-question')).toBeNull()
})

test('gives the two parents different spoken actions in the full family editor', async () => {
  const family = mount('grampsjs-family', {
    appState: {
      ...appState,
      companionFeatures: {picture: true},
      permissions: {canEdit: true, canViewPrivate: true},
    },
    data: {
      gramps_id: 'F1',
      profile: {
        father: {...mateo, sex: 'M'},
        mother: {...nora.profile, sex: 'F'},
      },
    },
    edit: true,
  })
  await family.updateComplete
  expect(
    [
      ...family.shadowRoot.querySelectorAll(
        '.parent-actions.picture-editor md-icon-button'
      ),
    ].map(button => button.getAttribute('aria-label'))
  ).toEqual([
    'Remove (Father)',
    'Select an existing person (Father)',
    'Add a new person (Father)',
    'Remove (Mother)',
    'Select an existing person (Mother)',
    'Add a new person (Mother)',
  ])
})
