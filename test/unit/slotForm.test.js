import {isDeepStrictEqual} from 'node:util'
import {afterEach, expect, test, vi} from 'vitest'

import '../../src/components/GrampsjsSlotForm.js'
import '../../src/components/GrampsjsSeveralChildren.js'
import {
  appState,
  item,
  mount,
  reply,
  stubCompanion,
} from './companionFixtures.js'

const person = {
  handle: 'NORA',
  gender: 0,
  profile: {
    name_given: 'Nora',
    name_surname: 'Ruiz',
    families: [
      {
        handle: 'COUPLE',
        father: {handle: 'MATEO', name_given: 'Mateo'},
        mother: {handle: 'NORA', name_given: 'Nora'},
      },
    ],
  },
}

const pictureState = {
  ...appState,
  companionFeatures: {picture: true, placement: true},
}

afterEach(() => {
  document.body.replaceChildren()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})

async function open(kind, props = {}) {
  const form = mount('grampsjs-slot-form', {
    appState:
      kind === 'sibling'
        ? {
            ...pictureState,
            companionFeatures: {
              ...pictureState.companionFeatures,
              siblings: true,
            },
          }
        : pictureState,
    person,
    slot: {kind, person: person.handle, ...props.slot},
    ...props,
  })
  await form.updateComplete
  return form
}

const query = (form, selector) => form.shadowRoot.querySelector(selector)

async function type(form, name, value) {
  const field = query(form, `[name="${name}"]`)
  field.value = value
  field.dispatchEvent(new Event('input', {bubbles: true, composed: true}))
  await form.updateComplete
}

async function click(form, selector) {
  query(form, selector).click()
  await form.updateComplete
}

const choose = (form, name, value) =>
  click(form, `[data-choice="${name}"][data-value="${value}"]`)

const submit = form =>
  query(form, 'form').dispatchEvent(new Event('submit', {cancelable: true}))

function mockSave(handler = () => reply({item: item()}, 201), outcome) {
  const validate = vi.fn(() => reply({}))
  const send = vi.fn(handler)
  stubCompanion((url, options) => {
    if (String(url).endsWith('/items/validate'))
      return validate(JSON.parse(options.body))
    if (String(url).endsWith('/items'))
      return send(JSON.parse(options.body), options)
    return reply({}, 404)
  }, outcome)
  return {validate, send}
}

test('keeps the parents shown when opening a child slot through validation and submission', async () => {
  const {validate, send} = mockSave()
  const form = await open('birth', {
    slot: {
      kind: 'birth',
      family: 'COUPLE',
      childFamily: {
        handle: 'COUPLE',
        father: {handle: 'MATEO', name_given: 'Mateo'},
        mother: {handle: 'NORA', name_given: 'Nora'},
      },
    },
  })
  form.person = {
    ...person,
    profile: {
      ...person.profile,
      families: [
        {
          handle: 'COUPLE',
          father: {handle: 'ELIAS', name_given: 'Elias'},
          mother: {handle: 'NORA', name_given: 'Nora'},
        },
      ],
    },
  }
  await form.updateComplete
  expect(query(form, '#slot-heading').textContent).toContain('Nora and Mateo')
  await type(form, 'fullName', 'Lark Reed')
  await choose(form, 'source', 'Other')
  submit(form)
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  expect(validate.mock.calls[0][0]).toMatchObject({
    family: 'COUPLE',
    expected_placement: ['MATEO', 'NORA'],
  })
  expect(send.mock.calls[0][0]).toEqual(validate.mock.calls[0][0])
})

test('states that no parent family was selected through validation and submission', async () => {
  const {validate, send} = mockSave()
  const form = await open('parent', {
    slot: {kind: 'parent', role: 'father'},
  })
  await type(form, 'fullName', 'Lark Reed')
  await choose(form, 'source', 'Other')
  submit(form)
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  expect(validate.mock.calls[0][0]).toMatchObject({
    kind: 'parent',
    expected_placement: null,
  })
  expect(send.mock.calls[0][0]).toEqual(validate.mock.calls[0][0])
})

test('asks the user to reopen a stale child slot and does not post it', async () => {
  const {validate, send} = mockSave()
  validate.mockImplementation(() => reply({error: 'placement_changed'}, 409))
  const form = await open('birth', {
    slot: {kind: 'birth', family: 'COUPLE'},
  })
  await type(form, 'fullName', 'Lark Reed')
  await choose(form, 'source', 'Other')
  submit(form)
  await vi.waitFor(() =>
    expect(query(form, '#suggestion-error')?.textContent).toContain(
      'Reopen the form to check the family.'
    )
  )
  expect(send).not.toHaveBeenCalled()
})

test('saves the couple’s child with its family and reuses the name and source fields', async () => {
  const outcome = vi.fn(() => ({outcome: 'votes', checks: [{code: 'sample'}]}))
  const {validate, send} = mockSave(undefined, outcome)
  const form = await open('birth', {
    slot: {kind: 'birth', person: 'NORA', family: 'COUPLE'},
  })
  expect(query(form, 'h3').textContent).toContain('New child of Nora and Mateo')
  expect(query(form, '[data-choice="family"]')).toBeNull()
  await type(form, 'fullName', 'Mary Ann Van Dyke')
  expect(form.shadowRoot.textContent).toContain(
    'First name: Mary Ann · Last name: Van Dyke'
  )
  await click(form, 'md-text-button')
  await type(form, 'given', 'Mary')
  await type(form, 'surname', 'Ann Van Dyke')
  await type(form, 'date', '2012')
  expect(query(form, '#date-reading').textContent).toContain(
    'We read this as: 2012.'
  )
  await choose(form, 'source', 'A document')
  await type(form, 'sourceNote', 'I read the birth notice.')
  submit(form)
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  const payload = {
    kind: 'birth',
    person: 'NORA',
    family: 'COUPLE',
    expected_placement: ['MATEO', 'NORA'],
    field: 'children',
    value: {date: '2012'},
    new_person: {name: {first_name: 'Mary', surname: 'Ann Van Dyke'}},
    source: 'I know from a document. I read the birth notice.',
    ask_namesakes: true,
  }
  expect(validate).toHaveBeenCalledWith(payload)
  expect(send).toHaveBeenCalledWith(
    payload,
    expect.objectContaining({
      headers: expect.objectContaining({'Idempotency-Key': expect.any(String)}),
    })
  )
  expect(validate.mock.invocationCallOrder[0]).toBeLessThan(
    send.mock.invocationCallOrder[0]
  )
  expect(outcome).toHaveBeenCalledWith(
    expect.objectContaining({family: 'COUPLE'})
  )
})

test.each([undefined, 'SINGLE'])(
  'sends the existing one-parent family from child slot %s',
  async family => {
    const {send} = mockSave()
    const form = await open('birth', {
      slot: {kind: 'birth', family, person: 'NORA'},
      person: {
        ...person,
        profile: {
          ...person.profile,
          families: [
            ...person.profile.families,
            {handle: 'SINGLE', mother: {handle: 'NORA'}},
          ],
        },
      },
    })
    await type(form, 'fullName', 'Lucas Ruiz')
    expect(query(form, '[data-value="one-parent"]')).toBeNull()
    if (!family) await choose(form, 'family', 'SINGLE')
    await choose(form, 'source', 'I was there')
    submit(form)
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    const [[payload]] = send.mock.calls
    expect(payload).toMatchObject({
      person: 'NORA',
      family: 'SINGLE',
      source: 'I was there.',
    })
    expect(payload).not.toHaveProperty('parent_alone')
    expect(payload).not.toHaveProperty('other_parent')
  }
)

test('names a child’s other parent with the same full-name read-back', async () => {
  const {send} = mockSave()
  const form = await open('birth')
  await type(form, 'fullName', 'Lucas Ruiz')
  await choose(form, 'family', 'new-parent')
  await type(form, 'otherFullName', 'Mateo de la Cruz')
  await choose(form, 'source', 'A photo')
  submit(form)
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  expect(send.mock.calls[0][0]).toMatchObject({
    other_parent: {
      name: {first_name: 'Mateo', surname: 'de la Cruz'},
      gender: 1,
    },
    source: 'I know from a photo.',
  })
})

test('starts a death with a named check and confirms a living death only on Yes', async () => {
  const {send} = mockSave(body =>
    body.confirm_living_death
      ? reply(
          {item: item({kind: 'death', state: 'applied'}), applied: true},
          201
        )
      : reply({error: 'confirm_living_death'}, 409)
  )
  const form = await open('death', {
    appState: {
      ...pictureState,
      permissions: {canEdit: true, canViewPrivate: true},
    },
  })
  expect(query(form, 'form')).toBeNull()
  expect(query(form, 'h3').textContent).toContain('Has Nora Ruiz died?')
  await click(form, 'md-filled-button')
  await choose(form, 'source', 'Family story')
  submit(form)
  await vi.waitFor(() =>
    expect(query(form, 'h3').textContent).toContain(
      'Are you sure Nora Ruiz has died?'
    )
  )
  await click(form, 'md-text-button')
  expect(query(form, 'form')).toBeTruthy()
  expect(send).toHaveBeenCalledOnce()
  submit(form)
  await vi.waitFor(() =>
    expect(query(form, 'h3').textContent).toContain('Are you sure')
  )
  await click(form, 'md-filled-button')
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3))
  expect(send.mock.calls[0][0]).not.toHaveProperty('confirm_living_death')
  expect(send.mock.calls[2][0]).toEqual({
    ...send.mock.calls[0][0],
    confirm_living_death: true,
  })
})

test('fills the correction form with the current names', async () => {
  mockSave()
  const nameForm = await open('correction', {
    slot: {kind: 'correction', field: 'name'},
  })
  expect(query(nameForm, '[name="firstName"]').value).toBe('Nora')
  expect(query(nameForm, '[name="surname"]').value).toBe('Ruiz')
})

test('submits only a changed given name and keeps the suffix separate', async () => {
  const subject = {
    ...person,
    profile: {
      ...person.profile,
      name_given: 'John',
      name_surname: 'Moss',
      name_suffix: 'Jr.',
    },
  }
  const {send} = mockSave()
  const form = await open('correction', {person: subject})
  expect(query(form, '[name=surname]').value).toBe('Moss')
  expect(form.shadowRoot.textContent).toContain('John Moss Jr.')
  await choose(form, 'source', 'Other')
  submit(form)
  await vi.waitFor(() =>
    expect(query(form, '#suggestion-error').textContent).toContain(
      'Change the given name or surname.'
    )
  )
  expect(send).not.toHaveBeenCalled()
  await type(form, 'firstName', 'Jonathan')
  await submitAndExpectSaved(form, {
    kind: 'correction',
    person: 'NORA',
    source: 'I know another way.',
    field: 'name',
    value: {first_name: 'Jonathan'},
  })
  expect(send).toHaveBeenCalledOnce()
})

test.each([true, false])(
  'shows the selected child placement in the heading and context (couple slot: %s)',
  async fromCouple => {
    const {send} = mockSave()
    const form = await open('birth', {
      slot: {
        kind: 'birth',
        person: 'NORA',
        ...(fromCouple && {family: 'COUPLE'}),
      },
    })
    expect(query(form, 'h3').textContent.trim()).toBe(
      fromCouple ? 'New child of Nora and Mateo' : 'New child of Nora'
    )
    expect(query(form, '.connection').textContent.includes('Mateo')).toBe(
      fromCouple
    )
    if (!fromCouple) await choose(form, 'family', 'COUPLE')
    expect(query(form, 'h3').textContent.trim()).toBe(
      'New child of Nora and Mateo'
    )
    expect(query(form, '.connection').textContent.includes('Mateo')).toBe(true)
    await type(form, 'fullName', 'Lucas Ruiz')
    await choose(form, 'source', 'Other')
    submit(form)
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    const [[body]] = send.mock.calls
    expect(body.family).toBe('COUPLE')
    expect(body).not.toHaveProperty('parent_alone')
  }
)

test('previews and saves a first birth date with the release 1 marker', async () => {
  const draft = {
    kind: 'correction',
    person: 'NORA',
    field: 'birth.date',
    first_birth: true,
    value: 'May 3, 1912',
  }
  const expected = {...draft, source: 'I know another way.'}
  const outcome = vi.fn(() => ({outcome: 'votes', admin_review: true}))
  mockSave(
    body => acceptOnly(body, {...expected, ask_namesakes: true}),
    outcome
  )
  const form = await open('correction', {
    slot: {kind: 'correction', field: 'birth.date', firstBirth: true},
    appState: {
      ...pictureState,
      permissions: {canEdit: true, canViewPrivate: true},
    },
  })
  await type(form, 'date', draft.value)
  await vi.waitFor(() => expect(outcome).toHaveBeenCalledWith(draft))
  expect(query(form, '[type="submit"]').textContent).toContain(
    'Send suggestion'
  )
  await submitAndExpectSaved(form, expected)
})

test.each([
  ['birth.date', 'May 3, 1912'],
  ['birth.place', 'PINE_GROVE'],
])(
  'accepts %s as an ordinary correction when the person has no birth',
  async (field, value) => {
    expect(person.profile.birth).toBeUndefined()
    const expected = {
      kind: 'correction',
      person: 'NORA',
      field,
      value,
      source: 'I know another way.',
    }
    mockSave(body => acceptOnly(body, {...expected, ask_namesakes: true}))
    const form = await open('correction', {slot: {kind: 'correction', field}})
    if (field === 'birth.date') {
      expect(query(form, '[name=date]').label).toBe('Birthday')
      await type(form, 'date', value)
    } else {
      await pickObject(form, 'place', {
        handle: value,
        object: {title: 'Pine Grove'},
      })
    }
    await submitAndExpectSaved(form, expected)
  }
)

function acceptOnly(body, expected) {
  return isDeepStrictEqual(body, expected)
    ? reply({item: item({kind: body.kind})}, 201)
    : reply({error: 'invalid_payload'}, 422)
}

async function pickObject(form, type, object) {
  query(form, `[data-picker="${type}"]`).dispatchEvent(
    new CustomEvent('select-object:changed', {detail: {objects: [object]}})
  )
  await form.updateComplete
}

async function submitAndExpectSaved(form, expected, source = 'Other') {
  const saved = vi.fn()
  form.addEventListener('companion:slot-saved', saved)
  await choose(form, 'source', source)
  submit(form)
  await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(saved.mock.calls[0][0].detail.body).toEqual(expected)
}

test.each(['match', 'picker'])(
  'saves an existing partner from the %s as a scalar and hides the birth fields',
  async via => {
    const expected = {
      kind: 'partner',
      person: 'NORA',
      field: 'partner',
      value: 'ASH',
      source: 'I know another way.',
    }
    const {send} = mockSave(body =>
      acceptOnly(body, {...expected, ask_namesakes: true})
    )
    const match = {
      handle: 'ASH',
      profile: {name_given: 'Ash', name_surname: 'Wren'},
    }
    const search = vi.fn(async () => ({data: [{object: match}]}))
    const form = await open('marriage', {
      appState: {...pictureState, apiGet: search},
    })
    expect(query(form, '[data-value="new"]').getAttribute('aria-pressed')).toBe(
      'true'
    )
    await type(form, 'date', '2012')
    await pickObject(form, 'place', {
      handle: 'PINE_GROVE',
      object: {title: 'Pine Grove'},
    })
    if (via === 'match') {
      await type(form, 'fullName', 'Ash Wren')
      await vi.waitFor(() =>
        expect(query(form, 'fieldset')?.textContent).toContain('Ash Wren')
      )
      await click(form, 'fieldset button')
    } else {
      await choose(form, 'spouseMode', 'existing')
      submit(form)
      await vi.waitFor(() =>
        expect(query(form, '#suggestion-error').textContent.trim()).toBe(
          'Choose a partner'
        )
      )
      expect(send).not.toHaveBeenCalled()
      await pickObject(form, 'person', {handle: match.handle, object: match})
    }
    expect(query(form, '[name=date]')).toBeNull()
    expect(query(form, '[data-picker=place]')).toBeNull()
    await submitAndExpectSaved(form, expected)
  }
)

test('saves a new partner and their birth date through the partner contract', async () => {
  const expected = {
    kind: 'partner',
    person: 'NORA',
    field: 'partner',
    value: {date: '1984'},
    new_person: {name: {first_name: 'Aster', surname: 'Finch'}},
    source: 'I know another way.',
  }
  mockSave(body => acceptOnly(body, {...expected, ask_namesakes: true}))
  const form = await open('marriage')
  await type(form, 'fullName', 'Aster Finch')
  await type(form, 'date', '1984')
  await submitAndExpectSaved(form, expected)
})

test('still asks about a namesake before sending a parent', async () => {
  stubCompanion(url =>
    String(url).endsWith('/items/validate')
      ? reply({
          namesakes: [{handle: 'OTHER', name: 'Iona Hart', role: 'parent'}],
        })
      : reply({}, 404)
  )
  const form = await open('parent', {slot: {kind: 'parent', role: 'mother'}})
  await type(form, 'fullName', 'Iona Hart')
  await choose(form, 'source', 'A document')
  submit(form)
  await vi.waitFor(() =>
    expect(query(form, '#namesake-question')?.textContent).toContain(
      'Is this the same person?'
    )
  )
})

test.each(['current', 'changed-on-page', 'changed-on-server'])(
  'keeps the pictured parent family through validation and submission (%s)',
  async scenario => {
    const {validate, send} = mockSave()
    if (scenario === 'changed-on-server')
      validate.mockImplementation(() =>
        reply(
          {
            error: 'invalid_input',
            field: 'value',
            message:
              "The selected family must be the person's main parent family",
          },
          422
        )
      )
    const subject = {
      ...person,
      profile: {...person.profile, primary_parent_family: {handle: 'PARENTS'}},
    }
    const form = await open('parent', {
      person: subject,
      slot: {kind: 'parent', person: 'NORA', family: 'PARENTS', role: 'father'},
    })
    await type(form, 'fullName', 'Miro Ruiz')
    await choose(form, 'source', 'Other')
    if (scenario === 'changed-on-page') {
      form.person = {
        ...subject,
        profile: {...subject.profile, primary_parent_family: {handle: 'NEW'}},
      }
      await form.updateComplete
    }
    submit(form)
    if (scenario !== 'current') {
      await vi.waitFor(() =>
        expect(query(form, '#suggestion-error').textContent).toContain(
          'Reopen this parent slot'
        )
      )
      expect(send).not.toHaveBeenCalled()
    } else {
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
      expect(send.mock.calls[0][0]).toEqual(validate.mock.calls[0][0])
      expect(send.mock.calls[0][0].family).toBe('PARENTS')
    }
    if (scenario === 'changed-on-page') expect(validate).not.toHaveBeenCalled()
    else expect(validate.mock.calls[0][0].family).toBe('PARENTS')
  }
)

const withParent = {
  ...person,
  profile: {
    ...person.profile,
    primary_parent_family: {mother: {handle: 'IONA', name_given: 'Iona'}},
  },
}

const siblingDraft = (shared, birth) => ({
  kind: 'sibling',
  person: 'NORA',
  targets: {person: 'NORA'},
  proposed: {
    sibling: {
      name: {first_name: 'Clara', surname: 'Ruiz'},
      shared,
      ...(birth && {birth: {date: birth}}),
    },
  },
  source: 'I know from a family story.',
})

function mockSibling(
  expected,
  save = () => reply({item: item({kind: 'sibling'})}, 201)
) {
  const outcome = vi.fn()
  vi.stubGlobal('fetch', (url, options) => {
    const body = JSON.parse(options.body)
    if (!isDeepStrictEqual(body, expected))
      return reply({error: 'invalid_payload'}, 422)
    if (String(url).endsWith('/items/outcome')) {
      outcome(body)
      return reply({outcome: 'applied'})
    }
    if (String(url).endsWith('/items')) return save()
    return reply({}, 404)
  })
  return outcome
}

test.each([
  ['both', 'May 3, 1912', 'May 3, 1912'],
  ['mother', '', undefined],
  ['father', 'early spring', {text: 'early spring', as_written: true}],
  ['unsure', '', undefined],
])(
  'uses the same sibling contract for outcome and save (%s)',
  async (shared, date, birth) => {
    const expected = siblingDraft(shared, birth)
    const outcome = mockSibling(expected)
    const form = await open('sibling', {person: withParent})
    await type(form, 'fullName', 'Clara Ruiz')
    await choose(form, 'source', 'Family story')
    submit(form)
    await vi.waitFor(() =>
      expect(query(form, '#suggestion-error').textContent).toContain(
        'Choose which parents they share.'
      )
    )
    await choose(form, 'shared', shared)
    if (date) await type(form, 'date', date)
    if (typeof birth === 'object') {
      submit(form)
      await vi.waitFor(() => expect(query(form, '#as-written')).toBeTruthy())
      await click(form, '#as-written')
    }
    await vi.waitFor(() => {
      expect(outcome).toHaveBeenCalledWith(expected)
      expect(form._outcome).toBe('applied')
    })
    await submitAndExpectSaved(form, expected, 'Family story')
  }
)

test('sends unsure without asking when no parent is recorded', async () => {
  const expected = siblingDraft('unsure')
  mockSibling(expected)
  const form = await open('sibling')
  expect(query(form, '[data-choice=shared]')).toBeNull()
  await type(form, 'fullName', 'Clara Ruiz')
  await submitAndExpectSaved(form, expected, 'Family story')
})

test('offers the missing parent’s slot and keeps the sibling draft', async () => {
  mockSibling(siblingDraft('father'), () =>
    reply({error: 'shared_parent_missing', role: 'father'}, 422)
  )
  const form = await open('sibling', {person: withParent})
  const openParent = vi.fn()
  form.addEventListener('companion:parent-needed', openParent)
  await type(form, 'fullName', 'Clara Ruiz')
  await choose(form, 'shared', 'father')
  await choose(form, 'source', 'Family story')
  submit(form)
  await vi.waitFor(() =>
    expect(query(form, '#missing-parent')?.textContent).toContain(
      'Add Nora’s father first'
    )
  )
  await click(form, '#missing-parent md-outlined-button')
  expect(openParent).toHaveBeenCalledWith(
    expect.objectContaining({detail: {role: 'father'}})
  )
  expect(query(form, '[name=fullName]').value).toBe('Clara Ruiz')
  expect(
    query(form, '[data-value="father"]').getAttribute('aria-pressed')
  ).toBe('true')
})

test.each([16, 32])(
  'uses a wrap-capable 44px button with the complete partner name at %ipx text',
  async fontSize => {
    mockSave()
    const longName = 'Alexandria-Wilhelmina-Eleonora-Marianna-Martina-Philomena'
    const form = await open('birth', {
      person: {
        ...person,
        profile: {
          ...person.profile,
          families: [
            {
              handle: 'COUPLE',
              father: {
                handle: 'MATEO',
                name_given: longName,
                name_surname: 'de la Cruz Ruiz',
              },
            },
          ],
        },
      },
    })
    form.style.inlineSize = '390px'
    form.style.fontSize = `${fontSize}px`
    const choice = query(form, 'button[data-choice=family][data-value=COUPLE]')
    expect(choice.textContent.trim()).toBe(`${longName} de la Cruz Ruiz`)
    const style = getComputedStyle(choice)
    expect(style.minBlockSize).toBe('44px')
    expect(style.maxInlineSize).toBe('100%')
    expect(style.whiteSpace).toBe('normal')
    expect(style.overflowWrap).toBe('anywhere')
    choice.click()
    await form.updateComplete
    expect(choice.getAttribute('aria-pressed')).toBe('true')
  }
)

const batchState = {
  ...pictureState,
  auth: {...pictureState.auth, claims: {sub: 'nora', tree: 'synthetic'}},
  companionFeatures: {...pictureState.companionFeatures, several: true},
}

async function openBatch(names, state = batchState) {
  const batch = mount('grampsjs-several-children', {
    appState: state,
    person,
    slot: {kind: 'birth', person: 'NORA', family: 'COUPLE'},
  })
  await batch.updateComplete
  for (let index = 1; index < names.length; index++) {
    await click(batch, '#add-row')
  }
  const rows = [...batch.shadowRoot.querySelectorAll('grampsjs-slot-form')]
  await Promise.all(rows.map(row => row.updateComplete))
  for (const [index, name] of names.entries()) {
    await type(rows[index], 'fullName', name)
    await type(rows[index], 'date', String(2012 + index))
  }
  await click(batch, '[data-source="Family story"]')
  return {batch, rows}
}

test('saves several children in one family and retries only the failed row', async () => {
  const names = ['Lark Reed', 'Finch Reed', 'Wren Reed']
  const writes = []
  const lastRow = Promise.withResolvers()
  const {validate, send} = mockSave((body, options) => {
    const name = body.new_person.name.first_name
    const key = options.headers['Idempotency-Key']
    writes.push({name, key, family: body.family})
    if (
      name === 'Wren' &&
      writes.filter(write => write.name === name).length === 1
    )
      return lastRow.promise
    return reply({item: item({id: name, state: 'applied'}), applied: true}, 201)
  })
  validate.mockImplementation(body =>
    reply(
      body.new_person.name.first_name === 'Finch'
        ? {namesakes: [{handle: 'FINCH', name: 'Finch Reed', role: 'child'}]}
        : {}
    )
  )
  const {batch, rows} = await openBatch(names)
  await click(batch, '#save-children')
  await vi.waitFor(() =>
    expect(writes.map(write => write.name)).toEqual(['Lark', 'Wren'])
  )
  expect(query(batch, '.rows').hasAttribute('inert')).toBe(true)
  expect(query(rows[1], '#namesake-question')).toBeTruthy()
  lastRow.resolve(await reply({}, 503))
  await vi.waitFor(() => {
    expect(batch.shadowRoot.querySelector('#save-children').disabled).toBe(
      false
    )
    expect(query(rows[1], '#namesake-question').textContent).toContain(
      'Is this the same person?'
    )
    expect(query(rows[2], '#edit-draft').textContent).toContain(
      'Check if it was saved'
    )
  })
  expect(batch.shadowRoot.activeElement).toBe(rows[1])
  expect(rows[1].shadowRoot.activeElement.id).toBe('namesake-question')
  expect(query(rows[1], '#namesake-question').getAttribute('aria-label')).toBe(
    'Child 2'
  )
  expect(writes.map(write => write.name)).toEqual(['Lark', 'Wren'])
  await click(rows[1], '#leave-child-out')
  await click(rows[2], '#edit-draft')
  await vi.waitFor(() =>
    expect(rows[2].shadowRoot.textContent).toContain('Wren Reed was added.')
  )
  expect(rows[1].shadowRoot.textContent).toContain('Finch Reed was skipped.')
  expect(writes.map(write => write.name)).toEqual(['Lark', 'Wren', 'Wren'])
  expect(writes.every(write => write.family === 'COUPLE')).toBe(true)
  expect(writes[0].key).not.toBe(writes[1].key)
  expect(writes[1].key).toBe(writes[2].key)
  expect(send).toHaveBeenCalledTimes(3)
  batch.appState = pictureState
  await batch.updateComplete
  expect(batch.shadowRoot.querySelector('grampsjs-slot-form')).toBeNull()
})

test('recovers a committed row on reopening, before another namesake check', async () => {
  const committed = new Map()
  const bodyByKey = new Map()
  const {validate, send} = mockSave((body, options) => {
    const key = options.headers['Idempotency-Key']
    if (committed.has(key)) {
      expect(body).toEqual(bodyByKey.get(key))
      return reply({item: committed.get(key), applied: true}, 201)
    }
    const saved = item({id: String(committed.size + 1), state: 'applied'})
    bodyByKey.set(key, body)
    committed.set(key, saved)
    if (committed.size === 1) return Promise.reject(new TypeError('Lost reply'))
    return reply({item: saved, applied: true}, 201)
  })
  validate.mockImplementation(() =>
    reply({namesakes: [{handle: 'LARK', name: 'Lark Reed', role: 'child'}]})
  )
  const first = await openBatch(['Lark Reed'])
  await click(first.batch, '#save-children')
  const row = first.rows[0]
  await vi.waitFor(() => expect(query(row, '#namesake-question')).toBeTruthy())
  query(row, '#different-person').click()
  await vi.waitFor(() =>
    expect(query(row, '#edit-draft').textContent).toContain(
      'Check if it was saved'
    )
  )
  expect(sessionStorage.length).toBe(1)
  first.batch.remove()

  const reopened = await openBatch(['Lark Reed'])
  await click(reopened.batch, '#save-children')
  await vi.waitFor(() =>
    expect(reopened.rows[0].shadowRoot.textContent).toContain(
      'Lark Reed was added.'
    )
  )
  expect(validate).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledTimes(2)
  expect(committed.size).toBe(1)
})

test('gives identical drafts in separate rows separate keys', async () => {
  const {send} = mockSave(() => reply({item: item({state: 'applied'})}, 201))
  const {batch, rows} = await openBatch(['Lark Reed', 'Lark Reed'])
  await type(rows[1], 'date', '2012')
  await click(batch, '#save-children')
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  expect(send.mock.calls[0][0]).toEqual(send.mock.calls[1][0])
  expect(send.mock.calls[0][1].headers['Idempotency-Key']).not.toBe(
    send.mock.calls[1][1].headers['Idempotency-Key']
  )
})

test.each([
  'several',
  'picture',
  'placement',
  'permission',
  'session',
  'slot',
  'disconnect',
])('cancels a pending row validation on loss of %s', async reason => {
  const deferred = Promise.withResolvers()
  const fetchValidation = vi.fn(() => deferred.promise)
  const send = vi.fn(() => reply({item: item()}, 201))
  stubCompanion((url, options) =>
    url.endsWith('/items/validate') ? fetchValidation(options) : send()
  )
  const {batch} = await openBatch(['Lark Reed'])
  await click(batch, '#save-children')
  await vi.waitFor(() => expect(fetchValidation).toHaveBeenCalledOnce())
  if (reason === 'disconnect') batch.remove()
  else if (reason === 'permission') {
    batch.appState = {...batchState, permissions: {canViewPrivate: false}}
  } else if (reason === 'session') {
    batch.appState = {...batchState, auth: {...batchState.auth, session: {}}}
  } else if (reason === 'slot') {
    batch.slot = {...batch.slot, family: 'OTHER'}
  } else {
    batch.appState = {
      ...batchState,
      companionFeatures: {...batchState.companionFeatures, [reason]: false},
    }
  }
  await batch.updateComplete
  if (reason === 'placement') expect(query(batch, '#save-children')).toBeNull()
  deferred.resolve(await reply({}))
  await vi.waitFor(() =>
    expect(fetchValidation.mock.calls[0][0].signal?.aborted).toBe(true)
  )
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(send).not.toHaveBeenCalled()
})

test.each([
  ['birth', undefined, 'Lucas Daniel died May 3, 2012', '', true],
  ['birth', undefined, 'Lucas Daniel married May 3, 2012', '', true],
  ['birth', undefined, 'Lucas Daniel was born May 3, 2012', '2012', true],
  ['correction', 'birth.date', 'Lucas Daniel died May 3, 2012', '', false],
  ['correction', 'death.date', 'Lucas Daniel was born May 3, 2012', '', false],
  ['correction', 'death.date', 'May 3, 2012', 'May 3, 2012', false],
])(
  'dictation for %s %s reads %s as %s',
  async (kind, field, text, date, batch) => {
    mockSave()
    const form = await open(kind, {
      appState: {
        ...batchState,
        companionFeatures: {...batchState.companionFeatures, speaking: true},
      },
      slot: {kind, person: 'NORA', field},
      ...(batch && {batchRow: 1}),
    })
    const microphone = query(form, 'grampsjs-dictation')
    microphone.dispatchEvent(new CustomEvent('companion:dictation-start'))
    microphone.dispatchEvent(
      new CustomEvent('companion:dictated', {detail: {text}})
    )
    await form.updateComplete
    expect(query(form, '[name="date"]').value).toBe(date)
  }
)

test.each([true, false])(
  'checks a typed birthday without blocking save (%s)',
  async checks => {
    const message = 'The child’s birth is dated after the mother’s death.'
    const fix = 'Check the child’s birth date and the mother’s death date.'
    const outcome = vi.fn(() => ({
      outcome: 'applied',
      checks: [
        {code: 'birth_after_mothers_death', status: 'warning', message, fix},
        {code: 'unknown', status: 'information', message: 'Missing date'},
      ],
    }))
    const {send} = mockSave(undefined, outcome)
    const form = await open('birth', {
      appState: {
        ...pictureState,
        companionFeatures: {...pictureState.companionFeatures, checks},
      },
      slot: {kind: 'birth', person: 'NORA', family: 'COUPLE'},
    })
    await type(form, 'fullName', 'Lark Reed')
    await type(form, 'date', '1953')
    await choose(form, 'source', 'Family story')
    if (checks) {
      await vi.waitFor(() =>
        expect(query(form, '#gentle-checks')?.textContent).toContain(message)
      )
      expect(query(form, '#gentle-checks').textContent).toContain(fix)
      expect(query(form, '#gentle-checks').textContent).not.toContain(
        'Missing date'
      )
      expect(outcome).toHaveBeenCalledWith(
        expect.objectContaining({value: '1953', family: 'COUPLE'})
      )
      expect(
        query(form, 'md-filled-button[type="submit"]').textContent
      ).toContain('Save as written')
    } else {
      expect(query(form, '#gentle-checks')).toBeNull()
      expect(
        outcome.mock.calls.every(([draft]) => !Object.hasOwn(draft, 'value'))
      ).toBe(true)
    }
    submit(form)
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(send.mock.calls[0][0].value).toEqual({date: '1953'})
  }
)

test('uses the shared parent slot for an admin and reports an instant save', async () => {
  const applied = item({kind: 'parent', state: 'applied', actions: ['undo']})
  const {send} = mockSave(
    () => reply({item: applied, applied: true}, 201),
    () => ({outcome: 'applied'})
  )
  const form = await open('parent', {
    appState: {
      ...pictureState,
      permissions: {canEdit: true, canViewPrivate: true},
    },
    slot: {kind: 'parent', person: 'NORA', role: 'mother'},
  })
  await type(form, 'fullName', 'Lark Reed')
  await choose(form, 'source', 'Family story')
  const saved = vi.fn()
  form.addEventListener('companion:slot-saved', saved)
  await vi.waitFor(() =>
    expect(query(form, '[type="submit"]').textContent).toContain(
      'Save to the tree'
    )
  )
  submit(form)
  await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(send.mock.calls[0][0]).toMatchObject({
    kind: 'parent',
    person: 'NORA',
    new_person: {name: {first_name: 'Lark', surname: 'Reed'}},
  })
  expect(saved.mock.calls[0][0].detail.result).toEqual({
    item: applied,
    applied: true,
  })
})
