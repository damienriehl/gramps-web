import {afterEach, describe, expect, it, vi} from 'vitest'

import {GrampsJs} from '../../src/GrampsJs.js'
import '../../src/components/GrampsjsCompanionSuggest.js'
import '../../src/components/GrampsjsCompanionPhotoReport.js'
import '../../src/components/GrampsjsCompanionOverlays.js'
import '../../src/components/GrampsjsGallery.js'
import '../../src/components/GrampsjsObjectPickerDialog.js'
import '../../src/views/GrampsjsViewMySuggestions.js'
import '../../src/views/GrampsjsViewReview.js'
import {
  appState,
  item,
  mount,
  reply,
  stubCompanion,
} from './companionFixtures.js'

afterEach(() => {
  document.body.replaceChildren()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})

const person = (overrides = {}) => ({
  handle: 'P1',
  gramps_id: 'I1',
  gender: 0,
  profile: {name_given: 'Aster', name_surname: 'Finch', families: []},
  ...overrides,
})

const couple = {
  handle: 'F1',
  gramps_id: 'F0001',
  mother: {handle: 'P1', name_given: 'Aster', name_surname: 'Finch'},
  father: {handle: 'P2', name_given: 'Marcus', name_surname: 'Testerman'},
}

async function openForm(kind, target = person(), outcome = undefined) {
  const posts = []
  const requests = []
  stubCompanion((url, options) => {
    requests.push([url, options.body])
    posts.push([url, JSON.parse(options.body)])
    if (url.endsWith('/validate'))
      return reply({source: 'ready', admin_review: false})
    return reply({item: item({mine: true}), applied: false}, 201)
  }, outcome)
  const auth = {
    ...appState.auth,
    claims: {sub: 'reed', tree: 'family'},
    session: {},
  }
  const form = mount('grampsjs-companion-suggest', {
    person: target,
    appState: {...appState, auth, companionFeatures: {placement: true}},
  })
  await form.updateComplete
  const root = form.renderRoot
  root.querySelector('#suggest').click()
  await form.updateComplete
  root.querySelector(`[data-kind=${kind}]`).click()
  await form.updateComplete
  const type = async (name, value) => {
    const field = root.querySelector(`[name=${name}]`)
    field.value = value
    field.dispatchEvent(new Event('input', {bubbles: true}))
    field.dispatchEvent(new Event('change', {bubbles: true}))
    await form.updateComplete
  }
  const choose = async (name, value) => {
    root.querySelector(`[data-choice="${name}"][data-value="${value}"]`).click()
    await form.updateComplete
  }
  const send = async () => {
    root.querySelector('form').requestSubmit()
    await form.updateComplete
  }
  const text = selector =>
    root.querySelector(selector)?.textContent.replace(/\s+/g, ' ').trim()
  return {form, root, posts, requests, type, choose, send, text}
}

it.each([{}, {picture: false}])(
  'keeps the legacy existing-partner date and place request with features %j',
  async companionFeatures => {
    const {form, root, requests, type, send} = await openForm('marriage')
    form.appState = {...form.appState, companionFeatures}
    await form.updateComplete
    expect(root.querySelector('[name=date]').value).toBe('')
    for (const [kind, handle, label] of [
      ['person', 'P2', 'Marcus Testerman'],
      ['place', 'VENUE', 'Town Hall'],
    ]) {
      root.querySelector(`[data-picker=${kind}]`).dispatchEvent(
        new CustomEvent('select-object:changed', {
          detail: {objects: [{handle, label}]},
        })
      )
      await form.updateComplete
    }
    await type('date', '2012')
    await type('source', 'Marriage register')
    await send()
    await vi.waitFor(() =>
      expect(requests).toEqual([
        [
          '/companion/api/items',
          JSON.stringify({
            kind: 'marriage',
            person: 'P1',
            source: 'Marriage register',
            value: {date: '2012', place: 'VENUE', spouse: 'P2'},
            field: 'spouse',
            ask_namesakes: true,
          }),
        ],
      ])
    )
  }
)

it('keeps a raw percent in an in-app ID and decodes the other parts', () => {
  const app = {
    _disableEditMode: vi.fn(),
    _closeDrawer: vi.fn(),
    _updateAppState: vi.fn(),
  }
  GrampsJs.prototype._loadPage.call(app, '/person/50%/I%2F20')
  expect(app._updateAppState).toHaveBeenCalledWith({
    path: {page: 'person', pageId: '50%', pageId2: 'I/20'},
  })
})

describe('recovering a submission', () => {
  it('shows recovery only after the first send fails', async () => {
    const {form, root, type, send, text} = await openForm('birth')
    const firstPost = Promise.withResolvers()
    const replay = Promise.withResolvers()
    const post = vi
      .fn()
      .mockReturnValueOnce(firstPost.promise)
      .mockReturnValueOnce(replay.promise)
    stubCompanion(post)

    await type('given', 'Pia')
    await type('source', 'Family register')
    await send()
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(text('form')).not.toContain('Check if it was saved')
    expect(root.querySelector('[type=submit]').disabled).toBe(true)

    firstPost.reject(new TypeError('offline'))
    await vi.waitFor(() =>
      expect(text('form md-filled-button')).toBe('Check if it was saved')
    )
    root.querySelector('form md-filled-button').click()
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    await form.updateComplete
    expect(text('form md-filled-button')).toBe('Check if it was saved')
    expect(root.querySelector('form md-filled-button').disabled).toBe(true)

    replay.resolve(await reply({item: item(), applied: true}, 201))
    await vi.waitFor(() =>
      expect(text('#suggestion-confirmation')).toBeTruthy()
    )
  })

  async function submit(...statuses) {
    const view = await openForm('birth')
    const {auth} = view.form.appState
    const posts = []
    stubCompanion((url, {body, headers}) => {
      posts.push({
        body,
        key: headers['Idempotency-Key'],
        token: headers.Authorization,
      })
      const status = statuses.shift()
      return status
        ? reply({error: 'refused'}, status)
        : reply({item: item(), applied: true}, 201)
    })
    const typeChild = async () => {
      await view.type('given', 'Pia')
      await view.type('source', 'Family register')
      await view.send()
    }
    await typeChild()
    await vi.waitFor(() => expect(view.text('#suggestion-error')).toBeTruthy())
    return {...view, auth, posts, typeChild}
  }

  it.each([false, true])(
    'checks with renewed credentials (new auth object: %s)',
    async replace => {
      const {form, auth, root, posts, text} = await submit(500)
      const renewed = replace ? {...auth} : auth
      renewed.session = {}
      renewed.getValidAccessToken = async () => 'renewed'
      form.appState = {...appState, auth: renewed}
      await form.updateComplete
      root.querySelector('form md-filled-button').click()
      await vi.waitFor(() =>
        expect(text('#suggestion-confirmation')).toBeTruthy()
      )
      expect(posts[1]).toEqual({...posts[0], token: 'Bearer renewed'})
    }
  )

  it.each(['sub', 'tree'])(
    'discards the draft when %s changes',
    async claim => {
      const {form, auth, root, posts} = await submit(500)
      auth.session = {}
      auth.claims = {...auth.claims, [claim]: 'different'}
      root.querySelector('form md-filled-button').click()
      await form.updateComplete
      expect(posts).toHaveLength(1)
      expect(form._outstanding).toBeNull()
      expect(root.querySelector('form')).toBeNull()
      root.querySelector('#suggest').click()
      await form.updateComplete
      expect(root.querySelector('[name=given]').value).toBe('')
      expect(root.querySelector('[name=source]').value).toBe('')
    }
  )

  it.each([401, 403, 408, 429])(
    'keeps the request after a replay returns %i',
    async status => {
      const {root, posts, text, send} = await submit(
        500,
        status,
        ...(status === 401 ? [401] : [])
      )
      await send()
      await vi.waitFor(() => expect(text('#suggestion-error')).toBeTruthy())
      expect(text('form md-filled-button')).toBe('Check if it was saved')
      expect(root.querySelector('.draft').hasAttribute('inert')).toBe(true)
      await send()
      await vi.waitFor(() =>
        expect(text('#suggestion-confirmation')).toBeTruthy()
      )
      expect(posts.at(-1)).toEqual(posts[0])
    }
  )

  it.each([401, 403, 429])(
    'frees the form after an initial %i',
    async status => {
      const {root, posts, send, text} = await submit(
        status,
        ...(status === 401 ? [401] : [])
      )
      expect(root.querySelector('[type=submit]')).toBeTruthy()
      await send()
      await vi.waitFor(() =>
        expect(text('#suggestion-confirmation')).toBeTruthy()
      )
      expect(posts.at(-1).key).not.toBe(posts[0].key)
    }
  )

  it('cancels after an initial 408 and reuses the key when typed again', async () => {
    const {form, root, posts, typeChild, text} = await submit(408)
    expect(text('form md-filled-button')).toBe('Check if it was saved')
    expect(root.querySelectorAll('form md-filled-button')).toHaveLength(1)
    expect(text('form md-text-button')).toBe('Cancel')
    root.querySelector('form md-text-button').click()
    await form.updateComplete
    expect(root.querySelector('form')).toBeNull()
    expect(form._outstanding).toBeNull()
    root.querySelector('#suggest').click()
    await form.updateComplete
    expect(root.querySelector('[name=given]').value).toBe('')
    await typeChild()
    await vi.waitFor(() =>
      expect(text('#suggestion-confirmation')).toBeTruthy()
    )
    expect(posts[1]).toEqual(posts[0])
  })
})

describe('adding a child', () => {
  it.each([undefined, {picture: false}])(
    'keeps the legacy parent and existing-family choices with features %j',
    async companionFeatures => {
      const {form, root} = await openForm(
        'correction',
        person({profile: {families: [couple]}})
      )
      form.appState = {...form.appState, companionFeatures}
      await form.updateComplete
      expect(root.querySelector('[data-kind="parent"]').label).toBe(
        'Add a parent'
      )
      root.querySelector('[data-kind="birth"]').click()
      await form.updateComplete
      expect(root.querySelector('[data-value="F1"]')).toBeTruthy()
      expect(root.querySelector('[data-value="new-parent"]')).toBeTruthy()
    }
  )

  it('offers only new arrangements with the picture enabled and no server placement guard', async () => {
    const {form, root} = await openForm(
      'correction',
      person({profile: {families: [couple]}})
    )
    form.appState = {...form.appState, companionFeatures: {picture: true}}
    await form.updateComplete
    expect(root.querySelector('[data-kind="parent"]')).toBeNull()
    root.querySelector('[data-kind="birth"]').click()
    await form.updateComplete
    expect(root.querySelector('[data-value="F1"]')).toBeNull()
    expect(root.querySelector('[data-value="new-parent"]')).toBeTruthy()
  })

  it('previews and submits adoption in the selected family', async () => {
    const drafts = []
    const {root, type, send, posts} = await openForm(
      'birth',
      person({profile: {families: [couple]}}),
      draft => {
        drafts.push(draft)
        return {outcome: 'votes', needed: 1}
      }
    )
    await type('given', 'Pia')
    await type('source', 'Family record')
    const adopted = root.querySelector('[name=adopted]')
    adopted.checked = true
    adopted.dispatchEvent(new Event('change', {bubbles: true}))
    await vi.waitFor(() =>
      expect(drafts.at(-1)).toMatchObject({kind: 'adoption', family: 'F1'})
    )
    await send()
    await vi.waitFor(() => expect(posts).toHaveLength(2))
    expect(posts.map(([url]) => url)).toEqual([
      '/companion/api/items/validate',
      '/companion/api/items',
    ])
    expect(posts[0][1]).toMatchObject({kind: 'adoption', family: 'F1'})
    expect(posts[1][1]).toEqual(posts[0][1])
  })

  it('checks the selected family for matches before sending a child', async () => {
    const drafts = []
    const {type, choose, text} = await openForm(
      'birth',
      person({profile: {families: [couple]}}),
      draft => {
        drafts.push(draft)
        return {
          outcome: 'votes',
          needed: 1,
          admin_review: draft.family === 'F1',
        }
      }
    )
    await type('given', 'Pia')
    await type('surname', 'Testerman')
    await vi.waitFor(() =>
      expect(drafts.at(-1)).toEqual({
        kind: 'birth',
        person: 'P1',
        family: 'F1',
        name: {first_name: 'Pia', surname: 'Testerman'},
      })
    )
    await vi.waitFor(() =>
      expect(text('#outcome')).toContain('An admin will review this')
    )
    await choose('family', 'one-parent')
    await vi.waitFor(() => expect(drafts.at(-1)).not.toHaveProperty('family'))
  })

  it('offers a child on a page without any family', async () => {
    const {root, posts, type, send} = await openForm('birth')
    expect(root.querySelector('[data-kind=birth]').label).toBe('Add a child')
    expect(
      [...root.querySelectorAll('[data-choice=family]')].map(chip => chip.label)
    ).toEqual(['One parent only', 'Add other parent'])
    await type('given', 'Wren')
    await type('surname', 'Finch')
    await type('source', 'I am her aunt')
    await send()
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0][1]).toEqual({
      ask_namesakes: true,
      kind: 'birth',
      person: 'P1',
      field: 'children',
      value: {},
      new_person: {name: {first_name: 'Wren', surname: 'Finch'}},
      source: 'I am her aunt',
    })
  })

  it('adds the other parent and offers the father’s surname for the child', async () => {
    const {root, posts, type, choose, send, text} = await openForm('birth')
    await choose('family', 'new-parent')
    expect(root.querySelector('[data-other-role=father]').selected).toBe(true)
    await type('given', 'Wren')
    await type('source', 'I am her aunt')
    await send()
    expect(text('#suggestion-error')).toBe('Enter the other parent’s name.')
    await type('otherGiven', 'Marcus')
    await type('otherSurname', 'Testerman')
    expect(root.querySelector('[name=surname]').value).toBe('Testerman')
    await type('surname', 'Finch-Testerman')
    await type('otherSurname', 'Testermann')
    expect(root.querySelector('[name=surname]').value).toBe('Finch-Testerman')
    await send()
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0][1]).toMatchObject({
      new_person: {name: {first_name: 'Wren', surname: 'Finch-Testerman'}},
      other_parent: {
        name: {first_name: 'Marcus', surname: 'Testermann'},
        gender: 1,
      },
    })
    expect(posts[0][1]).not.toHaveProperty('family')
  })

  it('prefills the surname of the father in the chosen family', async () => {
    const {root, posts, type, choose, send} = await openForm(
      'birth',
      person({profile: {families: [couple]}})
    )
    const choices = [...root.querySelectorAll('[data-choice=family]')]
    expect(choices.map(chip => chip.label)).toEqual([
      'Marcus Testerman',
      'One parent only',
      'Add other parent',
    ])
    expect(root.querySelector('[name=surname]').value).toBe('Testerman')
    await choose('family', 'one-parent')
    expect(root.querySelector('[name=surname]').value).toBe('')
    await choose('family', 'F1')
    await type('given', 'Wren')
    await type('source', 'Birth record')
    await send()
    await vi.waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[0][0]).toBe('/companion/api/items/validate')
    expect(posts[1][0]).toBe('/companion/api/items')
    expect(posts[1][1]).toEqual(posts[0][1])
    expect(posts[1][1]).toMatchObject({
      family: 'F1',
      new_person: {name: {first_name: 'Wren', surname: 'Testerman'}},
    })
  })
})

describe('asking about namesakes', () => {
  const robin = {
    handle: 'r1',
    gramps_id: 'I20',
    name: 'Robin Reed',
    birth_year: 1990,
    death_year: null,
    role: 'child',
    can_use: false,
  }
  const other = {
    ...robin,
    handle: 'p1',
    gramps_id: 'I30',
    name: 'Ina Moss',
    birth_year: 1940,
    role: 'other_parent',
    can_use: true,
  }
  const second = {...robin, handle: 'r2', gramps_id: 'I21', birth_year: 1992}
  const question = namesakes =>
    reply({code: 'namesake_question', namesakes}, 409)

  async function ask(
    respond,
    withParent = false,
    validate = false,
    overrides = {}
  ) {
    const target = person({
      profile: {
        name_given: 'Rowan',
        name_surname: 'Reed',
        families: validate ? [couple] : [],
      },
      ...overrides,
    })
    const form = await openForm('birth', target)
    const posts = []
    stubCompanion((url, options) => {
      posts.push([
        url,
        JSON.parse(options.body),
        options.headers['Idempotency-Key'],
      ])
      return respond(posts.length)
    })
    if (withParent) {
      await form.choose('family', 'new-parent')
      await form.type('otherGiven', 'Ina')
      await form.type('otherSurname', 'Moss')
    }
    await form.type('given', 'Robin')
    await form.type('surname', 'Reed')
    await form.type('date', '1990')
    await form.type('source', 'Family register')
    await form.send()
    await vi.waitFor(() =>
      expect(form.root.activeElement?.id).toBe('namesake-question')
    )
    expect(posts[0][1].ask_namesakes).toBe(true)
    return {...form, posts}
  }

  it('asks on validation before posting and opens the record without sending', async () => {
    const {root, text, posts, send} = await ask(
      () => reply({admin_review: true, would_apply: false, namesakes: [robin]}),
      false,
      true
    )
    expect(posts[0][0]).toBe('/companion/api/items/validate')
    expect(text('#namesake-question')).toContain('Is this the same person?')
    expect(text('#namesake-question')).toContain(
      'Rowan Reed already has a child named Robin Reed, born 1990.'
    )
    expect(root.activeElement.getAttribute('role')).toBe('status')
    expect(root.querySelector('[type=submit]')).toBeNull()
    const link = root.querySelector('#same-person')
    expect(link.getAttribute('href')).toBe('/person/I20')
    expect(link.textContent.trim()).toBe('Yes, open their page')
    await send()
    expect(posts).toHaveLength(1)
  })

  it('needs a fresh activation for the parent question', async () => {
    const {root, form, posts} = await ask(
      () => question([robin, {...other, can_use: false}]),
      true
    )
    const first = root.querySelector('#different-person')
    first.click()
    first.click()
    await form.updateComplete
    const second = root.querySelector('#different-person')
    second.dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 2}))
    const repeated = new KeyboardEvent('keydown', {
      key: 'Enter',
      repeat: true,
      bubbles: true,
      cancelable: true,
    })
    second.dispatchEvent(repeated)
    expect(repeated.defaultPrevented).toBe(true)
    expect(second).not.toBe(first)
    expect(posts).toHaveLength(1)
    second.click()
    second.click()
    await vi.waitFor(() => expect(posts).toHaveLength(2))
  })

  it.each(['offline', 'server'])(
    'recovers an uncertain %s answer before allowing edits',
    async failure => {
      const answer = Promise.withResolvers()
      const {root, posts, text, send} = await ask(n => {
        if (n === 1) return question([robin])
        if (n === 2) return answer.promise
        return reply({item: item(), applied: true}, 201)
      })
      root.querySelector('#different-person').click()
      await vi.waitFor(() => expect(posts).toHaveLength(2))
      expect(text('form')).not.toContain('Check if it was saved')
      expect(text('#namesake-question')).toContain('Is this the same person?')
      for (const id of ['same-person', 'different-person', 'edit-draft']) {
        expect(root.querySelector(`#${id}`).disabled).toBe(true)
      }
      if (failure === 'offline') answer.reject(new TypeError('offline'))
      else answer.resolve(await reply({error: 'lost'}, 503))
      await vi.waitFor(() => expect(text('#suggestion-error')).toBeTruthy())
      root.querySelector('#edit-draft').click()
      await send()
      await vi.waitFor(() =>
        expect(text('#suggestion-confirmation')).toContain('updated')
      )
      expect(posts).toHaveLength(3)
      expect(posts[2]).toEqual(posts[1])
    }
  )

  it('allows cancellation after an uncertain namesake answer', async () => {
    const {root, form, text, posts} = await ask(n =>
      n === 1 ? question([robin]) : reply({error: 'lost'}, 500)
    )
    root.querySelector('#different-person').click()
    await vi.waitFor(() => expect(text('#suggestion-error')).toBeTruthy())
    expect(text('form md-filled-button')).toBe('Check if it was saved')
    expect(text('form md-text-button')).toBe('Cancel')
    root.querySelector('form md-text-button').click()
    await form.updateComplete
    expect(root.querySelector('form')).toBeNull()
    expect(posts).toHaveLength(2)
  })

  it('releases the key after a clear refusal of the replay', async () => {
    const {root, posts, text, send} = await ask(n => {
      if (n === 1) return question([robin])
      if (n === 2) return reply({error: 'lost'}, 500)
      if (n === 3) return reply({error: 'invalid_input'}, 422)
      return reply({item: item(), applied: true}, 201)
    })
    root.querySelector('#different-person').click()
    await vi.waitFor(() => expect(text('#suggestion-error')).toBeTruthy())
    root.querySelector('#edit-draft').click()
    await vi.waitFor(() =>
      expect(root.querySelector('[type=submit]')).toBeTruthy()
    )
    await send()
    await vi.waitFor(() => expect(posts).toHaveLength(4))
    expect(posts[2]).toEqual(posts[1])
    expect(posts[3][2]).not.toBe(posts[1][2])
  })

  it.each([robin, {...other, can_use: false}])(
    'searches by name without a Gramps ID for $role',
    async person => {
      const {root, posts} = await ask(
        () => question([{...person, gramps_id: null}]),
        person.role === 'other_parent'
      )
      const nav = vi.fn()
      const search = vi.fn()
      window.addEventListener('nav', nav, {once: true})
      window.addEventListener('search:query', search, {once: true})
      root.querySelector('#same-person').click()
      expect(nav.mock.calls[0][0].detail.path).toBe('search')
      expect(search.mock.calls[0][0].detail.query).toBe(person.name)
      expect(posts).toHaveLength(1)
    }
  )

  it('distinguishes matching names and years by ID and preserves literal text', async () => {
    const name = '<b>$&</b> %s'
    const {root, text} = await ask(
      () =>
        question([
          {...robin, name},
          {...second, name, birth_year: 1990},
        ]),
      false,
      false,
      {name: ' ', profile: {families: []}}
    )
    expect(text('#namesake-question')).toContain(
      'Unknown already has 2 children named ' + name
    )
    expect(root.querySelector('b')).toBeNull()
    const labels = [...root.querySelectorAll('input[type=radio]')].map(
      input => input.labels[0].textContent
    )
    expect(labels[0]).toContain('ID I20')
    expect(labels[1]).toContain('ID I21')
  })

  it('shows known parents in the choice and an ID for the other child', async () => {
    const {root} = await ask(
      () => question([robin, {...second, birth_year: robin.birth_year}]),
      false,
      false,
      {profile: {families: [{...couple, children: [{handle: robin.handle}]}]}}
    )
    const labels = [...root.querySelectorAll('input[type=radio]')].map(
      input => input.labels[0].textContent
    )
    expect(labels[0]).toContain('Child of Marcus Testerman and Aster Finch')
    expect(labels[1]).toContain('ID I21')
  })

  it('encodes a slash in the link to the selected person', async () => {
    const {root} = await ask(() => question([{...robin, gramps_id: 'I/20'}]))
    expect(root.querySelector('#same-person').getAttribute('href')).toBe(
      '/person/I%2F20'
    )
  })

  it('uses a known spouse to distinguish two parents', async () => {
    const {root} = await ask(
      () => question([other, {...other, handle: 'p2', gramps_id: 'I31'}]),
      true,
      false,
      {
        profile: {
          families: [
            {...couple, mother: {...couple.mother, handle: other.handle}},
          ],
        },
      }
    )
    const labels = [...root.querySelectorAll('input[type=radio]')].map(
      input => input.labels[0].textContent
    )
    expect(labels[0]).toContain('Marcus Testerman')
    expect(labels[1]).toContain('ID I31')
  })

  it('requires a choice to open a page and lets the relative return to the unchanged draft', async () => {
    const {root, text, posts, form} = await ask(() => question([robin, second]))
    expect(text('#namesake-question')).toContain(
      'Rowan Reed already has 2 children named Robin Reed.'
    )
    const choices = root.querySelectorAll('input[type=radio]')
    expect(choices).toHaveLength(2)
    expect(root.querySelector('input:checked')).toBeNull()
    expect(root.querySelector('#same-person').disabled).toBe(true)
    choices[1].click()
    await form.updateComplete
    expect(root.querySelector('#same-person').getAttribute('href')).toBe(
      '/person/I21'
    )
    root.querySelector('#edit-draft').click()
    await form.updateComplete
    expect(root.querySelector('[name=given]').value).toBe('Robin')
    expect(root.querySelector('[name=date]').value).toBe('1990')
    expect(root.querySelector('[name=source]').value).toBe('Family register')
    expect(root.querySelector('[type=submit]')).toBeTruthy()
    expect(posts).toHaveLength(1)
  })

  it.each([true, false])(
    'answers both questions in one submission, using the other parent %s',
    async use => {
      const {root, text, posts, form} = await ask(
        n =>
          n === 1
            ? question([other, robin, second])
            : reply({item: item(), applied: false}, 201),
        true
      )
      expect(text('#different-person')).toBe('No, somebody else')
      root.querySelector('#different-person').click()
      await form.updateComplete
      expect(posts).toHaveLength(1)
      expect(text('#namesake-question')).toContain(
        'Is this the same Ina Moss, born 1940?'
      )
      expect(text('#same-person')).toBe('Yes, use this record')
      root.querySelector(use ? '#same-person' : '#different-person').click()
      await vi.waitFor(() =>
        expect(text('#suggestion-confirmation')).toContain('Thank you')
      )
      expect(posts).toHaveLength(2)
      expect(posts[1][1]).toEqual({
        ...posts[0][1],
        different_person: [
          ...(!use ? [{handle: 'p1', role: 'other_parent'}] : []),
          {handle: 'r1', role: 'child'},
          {handle: 'r2', role: 'child'},
        ],
        ...(use && {use_other_parent: 'p1'}),
      })
      expect(posts[1][2]).toBe(posts[0][2])
    }
  )

  it('discards stale answers and asks again with the fresh list', async () => {
    const {root, text, posts} = await ask(n =>
      n === 1 ? question([robin]) : question([second])
    )
    root.querySelector('#different-person').click()
    await vi.waitFor(() =>
      expect(text('#namesake-question')).toContain(
        'Somebody changed this family just now. Please look again.'
      )
    )
    expect(text('#namesake-question')).toContain('born 1992')
    expect(root.querySelector('#same-person').getAttribute('href')).toBe(
      '/person/I21'
    )
    expect(posts).toHaveLength(2)
  })

  it('uses a single eligible other parent without marking that person as different', async () => {
    const {root, text, posts} = await ask(
      n =>
        n === 1 ? question([other]) : reply({item: item(), applied: true}, 201),
      true
    )
    root.querySelector('#same-person').click()
    await vi.waitFor(() =>
      expect(text('#suggestion-confirmation')).toContain('updated')
    )
    expect(posts[1][1]).toEqual({...posts[0][1], use_other_parent: 'p1'})
  })

  it('opens an ineligible other parent without sending a request to use that record', async () => {
    const {root, posts} = await ask(
      () => question([{...other, can_use: false}]),
      true
    )
    const link = root.querySelector('#same-person')
    expect(link.getAttribute('href')).toBe('/person/I30')
    expect(link.textContent.trim()).toBe('Yes, open their page')
    expect(posts).toHaveLength(1)
  })

  it('asks for a fresh send when the last match disappears', async () => {
    const {root, text, posts, send} = await ask(n => {
      if (n === 1) return question([robin])
      if (n === 2) return question([])
      return reply({item: item(), applied: false}, 201)
    })
    root.querySelector('#different-person').click()
    await vi.waitFor(() =>
      expect(text('#suggestion-error')).toBe(
        'Somebody changed this family just now. Please look again.'
      )
    )
    expect(posts).toHaveLength(2)
    await send()
    await vi.waitFor(() => expect(posts).toHaveLength(3))
    expect(posts[2][1]).toEqual(posts[0][1])
  })
})

describe('typed dates', () => {
  it('shows the meaning before sending', async () => {
    const {type, text} = await openForm('death')
    expect(text('#date-reading')).toBeUndefined()
    await type('date', 'June 14 2019')
    expect(text('#date-reading')).toBe('We read this as: June 14, 2019.')
    await type('date', '6/7/2019')
    expect(text('#date-reading')).toBe(
      'We read this as: June 7, 2019. The month comes first. If that is wrong, write the month as a word.'
    )
  })

  it('refuses a date that does not exist and offers no way around it', async () => {
    const {root, posts, type, send, text} = await openForm('death')
    await type('source', 'Obituary')
    await type('date', 'June 31, 2019')
    await send()
    expect(text('#suggestion-error')).toBe(
      'This date does not exist. Check the day, the month and the year.'
    )
    expect(root.querySelector('#as-written')).toBeNull()
    expect(posts).toHaveLength(0)
  })

  it('keeps unreadable words only after Save as written', async () => {
    const {form, root, posts, type, send, text} = await openForm('death')
    await type('source', 'Aunt Ruth told me')
    await type('date', 'the winter after the war')
    await send()
    expect(posts).toHaveLength(0)
    expect(text('#suggestion-error')).toContain('We cannot read this date.')
    root.querySelector('#as-written').click()
    await form.updateComplete
    expect(text('#date-reading')).toContain('We keep your words.')
    await send()
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0][1].value).toEqual({
      date: {text: 'the winter after the war', as_written: true},
    })
  })
})

describe('what happens next', () => {
  it.each([
    [
      {outcome: 'applied', needed: 1},
      'This is added right away.',
      'Save to the tree',
    ],
    [
      {outcome: 'votes', needed: 1},
      'One other relative needs to agree, or an admin accepts it.',
      'Send suggestion',
    ],
    [
      {outcome: 'votes', needed: 2},
      '2 other relatives need to agree, or an admin accepts it.',
      'Send suggestion',
    ],
  ])('says before sending what %o means', async (answer, sentence, button) => {
    const drafts = []
    const {text} = await openForm('death', person(), draft => {
      drafts.push(draft)
      return answer
    })
    await vi.waitFor(() => expect(text('#outcome')).toBe(sentence))
    expect(text('md-filled-button[type=submit]')).toBe(button)
    expect(drafts.at(-1)).toEqual({kind: 'death', person: 'P1'})
  })

  it('asks again when the chosen place is not listed', async () => {
    const {form, root, posts, type, send, text} = await openForm(
      'death',
      person(),
      () => ({outcome: 'applied', needed: 1})
    )
    const picker = root.querySelector('[data-picker=place]')
    expect(picker.allowText).toBe(true)
    picker.dispatchEvent(
      new CustomEvent('select-object:changed', {
        detail: {objects: [{text: 'Quillby Township'}]},
      })
    )
    await form.updateComplete
    expect(root.textContent).toContain(
      '“Quillby Township” (not in the place list)'
    )
    await vi.waitFor(() =>
      expect(text('#outcome')).toBe(
        'This is added right away. An admin will check the place.'
      )
    )
    await type('source', 'Obituary')
    await send()
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0][1].value).toEqual({place: {text: 'Quillby Township'}})
  })
})

it('offers the typed words in a picker that accepts text', async () => {
  const state = {...appState, apiGet: vi.fn(async () => ({data: []}))}
  const picker = mount('grampsjs-object-picker-dialog', {
    appState: state,
    objectType: 'place',
  })
  picker.open('Quillby Township')
  await picker.updateComplete
  expect(picker.renderRoot.querySelector('#use-text')).toBeNull()
  picker.allowText = true
  await picker.updateComplete
  const selected = vi.fn()
  picker.addEventListener('select-object:selected', selected)
  const button = picker.renderRoot.querySelector('#use-text')
  expect(button.textContent.trim()).toBe('Use “Quillby Township” as written')
  button.click()
  expect(selected.mock.calls[0][0].detail).toEqual({text: 'Quillby Township'})
})

describe('photo reports', () => {
  const photos = [
    {handle: 'M1', gramps_id: 'O1', desc: 'Picnic', mime: 'image/jpeg'},
    {handle: 'M2', gramps_id: 'O2', desc: 'Wedding', mime: 'image/jpeg'},
  ]

  it('sends the chosen photo, the problem and the words', async () => {
    const posts = []
    stubCompanion((url, options) => {
      posts.push([url, JSON.parse(options.body)])
      return reply({item: {}}, 201)
    })
    const report = mount('grampsjs-companion-photo-report', {
      media: photos,
      person: 'P1',
    })
    await report.updateComplete
    const root = report.renderRoot
    const alert = () => root.querySelector('[role=alert]')?.textContent.trim()
    root.querySelector('#report-photo').click()
    await report.updateComplete
    const send = async () => {
      root.querySelector('form').requestSubmit()
      await report.updateComplete
    }
    await send()
    expect(alert()).toBe('Choose the photo.')
    root.querySelector('button[value=M2]').click()
    await report.updateComplete
    await send()
    expect(alert()).toBe('Choose what is wrong.')
    root.querySelector('[data-problem=wrong_person]').click()
    await report.updateComplete
    root.querySelector('[name=note]').value = ' This is her sister. '
    await send()
    await vi.waitFor(() =>
      expect(root.querySelector('#report-sent')?.textContent).toContain(
        'An admin will look at it.'
      )
    )
    expect(posts).toEqual([
      [
        '/companion/api/content-reports',
        {
          media: 'M2',
          person: 'P1',
          problem: 'wrong_person',
          note: 'This is her sister.',
        },
      ],
    ])
  })

  it('appears in a person’s gallery for Members only', async () => {
    const gallery = mount('grampsjs-gallery', {
      appState: {...appState, apiGet: vi.fn(async () => ({data: {}}))},
      media: photos,
      mediaRef: [{}, {}],
      linkedTo: 'people',
      linkedHandle: 'P1',
    })
    await gallery.updateComplete
    const report = () =>
      gallery.renderRoot.querySelector('grampsjs-companion-photo-report')
    await report().updateComplete
    expect(report().renderRoot.querySelector('#report-photo')).toBeTruthy()
    report().appState = {...appState, permissions: {canViewPrivate: false}}
    await report().updateComplete
    expect(report().renderRoot.querySelector('#report-photo')).toBeNull()
    gallery.linkedTo = 'places'
    await gallery.updateComplete
    expect(report()).toBeNull()
  })

  const photoReport = overrides => ({
    ...item({
      id: 'content-7',
      kind: 'photo_report',
      field: 'photo',
      current: '',
      proposed: 'Wrong person · This is her sister.',
      person: {handle: 'P1', gramps_id: 'I1', name: 'Aster Finch', years: ''},
      agreements: {count: 0, needed: 0, names: [], mine: false},
    }),
    type: 'content_report',
    content_report: {
      kind: 'photo',
      problem: 'wrong_person',
      note: 'This is her sister.',
      media: {
        handle: 'M1',
        gramps_id: 'O1',
        title: 'Picnic',
        mime: 'image/jpeg',
        checksum: '',
      },
    },
    ...overrides,
  })

  it('shows a reviewer the picture and closes the report with an answer', async () => {
    let open = true
    const posts = []
    stubCompanion((url, options) => {
      if (url.endsWith('/me')) return reply({role: 3})
      if (options.method === 'POST') {
        posts.push([url, JSON.parse(options.body)])
        open = false
        return reply({item: photoReport({state: 'done', actions: []})})
      }
      return reply({
        items: open ? [photoReport({actions: ['done']})] : [],
        counts: {relatives: 1, candidates: 0, parked: 0, finished: 0},
      })
    })
    const view = mount('grampsjs-view-review', {
      active: true,
      appState: {...appState, permissions: {canEdit: true}},
    })
    await vi.waitFor(() =>
      expect(view.renderRoot.querySelector('.queue-row')).toBeTruthy()
    )
    const row = view.renderRoot.querySelector('.queue-row')
    expect(row.textContent).toContain(
      'What should change in the photo of Aster Finch?'
    )
    expect(row.textContent).not.toContain('agreements')
    row.click()
    const panel = () =>
      view.renderRoot.querySelector('grampsjs-companion-content-report')
        ?.renderRoot
    await vi.waitFor(() => expect(panel()?.querySelector('form')).toBeTruthy())
    expect(panel().querySelector('grampsjs-img').handle).toBe('M1')
    expect(panel().querySelector('a[href="/media/O1"]')).toBeTruthy()
    expect(panel().querySelector('a[href="/person/I1"]')).toBeTruthy()
    panel().querySelector('[name=answer]').value = 'Fixed, thank you.'
    panel().querySelector('form').requestSubmit()
    await vi.waitFor(() =>
      expect(view.renderRoot.querySelector('.queue-row')).toBeNull()
    )
    expect(posts).toEqual([
      [
        '/companion/api/content-reports/content-7/done',
        {answer: 'Fixed, thank you.'},
      ],
    ])
  })

  it('lists own reports and withdraws one', async () => {
    stubCompanion((url, options) =>
      options.method === 'POST'
        ? reply({
            item: photoReport({state: 'withdrawn', actions: [], mine: true}),
          })
        : reply({items: [], reports: [photoReport({actions: ['withdraw']})]})
    )
    const view = mount('grampsjs-view-my-suggestions', {active: true})
    const root = view.renderRoot
    await vi.waitFor(() =>
      expect(root.querySelector('[data-withdraw]')).toBeTruthy()
    )
    expect(root.textContent).toContain('Waiting for an admin')
    root.querySelector('[data-withdraw]').click()
    await vi.waitFor(() => expect(root.textContent).toContain('Withdrawn'))
    expect(root.querySelector('[data-withdraw]')).toBeNull()
  })
})

it('undoes an own change from My suggestions after the same confirmation', async () => {
  const applied = item({state: 'applied', mine: true, actions: ['undo']})
  const posts = []
  stubCompanion((url, options) => {
    if (options.method !== 'POST') return reply({items: [applied]})
    posts.push(url)
    return reply({item: {...applied, state: 'reversed', actions: []}})
  })
  const view = mount('grampsjs-view-my-suggestions', {active: true})
  const actions = () =>
    view.renderRoot.querySelector('grampsjs-companion-actions')?.renderRoot
  await vi.waitFor(() =>
    expect(actions()?.querySelector('[data-action=undo]')).toBeTruthy()
  )
  actions().querySelector('[data-action=undo]').click()
  await vi.waitFor(() =>
    expect(actions().querySelector('md-dialog')?.textContent).toContain(
      'Undo this change to Aster Finch?'
    )
  )
  expect(posts).toEqual([])
  actions().querySelector('.form-actions md-text-button:last-child').click()
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain('Reversed')
  )
  expect(posts).toEqual(['/companion/api/items/synthetic/reverse'])
})

it('asks the reviewer to split a one-field name before Accept', async () => {
  const posts = []
  stubCompanion((url, options) => {
    posts.push(JSON.parse(options.body))
    return reply({item: item({state: 'validated', revision: 4})})
  })
  const actions = mount('grampsjs-companion-actions', {
    item: item({
      kind: 'marriage',
      actions: ['accept'],
      name_split: {first_name: 'Marcus Lee', surname: 'Testerman'},
    }),
  })
  await actions.updateComplete
  const root = actions.renderRoot
  root.querySelector('[data-action=accept]').click()
  await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
  expect(posts).toEqual([])
  expect(root.querySelector('[name=given]').value).toBe('Marcus Lee')
  root.querySelector('[name=given]').value = 'Marcus'
  root.querySelector('[name=surname]').value = 'Lee Testerman'
  root.querySelector('form').requestSubmit()
  await vi.waitFor(() =>
    expect(posts).toEqual([
      {name: {first_name: 'Marcus', surname: 'Lee Testerman'}, revision: 3},
    ])
  )
})

it('explains an item whose one agreement came before one was enough', async () => {
  const actions = mount('grampsjs-companion-overlays', {
    items: [
      item({
        state: 'tentative',
        actions: ['agree', 'take_back'],
        agreements: {count: 1, needed: 1, names: ['lark'], mine: true},
      }),
    ],
  })
  await actions.updateComplete
  expect(actions.renderRoot.textContent).toContain(
    'A relative agreed earlier. One more Agree puts it in the tree.'
  )
})

describe('a name correction', () => {
  it('names what changes and offers a married name instead', async () => {
    const {root, type, send, posts} = await openForm(
      'correction',
      person({
        profile: {
          name_given: 'Aster',
          name_surname: 'Finch',
          name: 'Finch, Aster',
          families: [couple],
        },
      })
    )
    expect(root.textContent).toContain(
      'You are changing this name: Aster Finch.'
    )
    await type('surname', 'Fincher')
    expect(root.querySelector('#married')).toBeNull()
    await type('surname', 'testerman')
    expect(root.querySelector('#married').textContent).toContain(
      'Add it as a married name, so the birth name stays.'
    )
    root.querySelector('#as-married').click()
    await new Promise(resolve => setTimeout(resolve))
    expect(root.querySelector('[name=surname]').value).toBe('testerman')
    expect(root.querySelector('[name=firstName]')).toBeNull()
    await type('source', 'The wedding invitation')
    await send()
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts.at(-1)[1]).toMatchObject({
      kind: 'correction',
      field: 'married_name',
      value: {surname: 'testerman'},
    })
  })

  it('never puts the name of another person into the name of this one', async () => {
    const {form, root, type} = await openForm('birth')
    const open = async kind => {
      root.querySelector(`[data-kind=${kind}]`).click()
      await form.updateComplete
    }
    const value = name => root.querySelector(`[name=${name}]`).value
    await type('given', 'Pia')
    await type('surname', 'Holm')
    await type('date', '2019')
    await type('source', 'The birth certificate')
    await open('marriage')
    expect(value('date')).toBe('')
    root.querySelector('[data-choice=spouseMode][data-value=new]').click()
    await form.updateComplete
    expect(value('given')).toBe('')
    expect(value('surname')).toBe('')
    await type('given', 'Reed')
    await open('parent')
    expect(value('given')).toBe('')
    await open('correction')
    expect(value('firstName')).toBe('')
    expect(value('surname')).toBe('')
    expect(value('source')).toBe('')
    await open('death')
    expect(value('date')).toBe('')
    // The child's own words are still there.
    await open('birth')
    expect(value('given')).toBe('Pia')
    expect(value('surname')).toBe('Holm')
    expect(value('source')).toBe('The birth certificate')
  })

  it('keeps what was typed about the same person, and how it read the date', async () => {
    const {form, root, type} = await openForm(
      'death',
      person({profile: {death: {type: 'Death', date: '1932'}}})
    )
    await type('date', 'June 14, 2019')
    await type('source', 'The newspaper')
    const reading = () => root.querySelector('#date-reading')?.textContent
    expect(reading()).toContain('We read this as: June 14, 2019.')
    root.querySelector('[data-kind=correction]').click()
    await form.updateComplete
    expect(reading()).toBeUndefined()
    expect(root.querySelector('[name=source]').value).toBe('The newspaper')
    root.querySelector('[data-value="death.date"]').click()
    await form.updateComplete
    expect(reading()).toContain('We read this as: June 14, 2019.')
    root.querySelector('[data-kind=birth]').click()
    await form.updateComplete
    expect(reading()).toBeUndefined()
    root.querySelector('[data-kind=death]').click()
    await form.updateComplete
    expect(root.querySelector('[name=date]').value).toBe('June 14, 2019')
    expect(reading()).toContain('We read this as: June 14, 2019.')
  })
})

it('uses both proposed names for a preview and tells the relative when an admin will look', async () => {
  const drafts = []
  const {type, choose, text, send} = await openForm(
    'birth',
    person(),
    draft => {
      drafts.push(draft)
      return {outcome: 'votes', needed: 1, admin_review: true}
    }
  )
  await choose('family', 'new-parent')
  await type('given', 'Perrin')
  await type('surname', 'Reed')
  await type('otherGiven', 'Rowan')
  await type('otherSurname', 'Reed')
  await vi.waitFor(() =>
    expect(drafts.at(-1)).toMatchObject({
      name: {first_name: 'Perrin', surname: 'Reed'},
      other_parent_name: {first_name: 'Rowan', surname: 'Reed'},
    })
  )
  await vi.waitFor(() =>
    expect(text('#outcome')).toBe(
      'An admin will review this before the tree changes.'
    )
  )
  stubCompanion(() =>
    reply(
      {
        item: item({
          kind: 'birth',
          field: 'children',
          mine: true,
          proposed_name: 'Perrin Reed',
          other_parent_name: 'Rowan Reed',
          admin_review: true,
          actions: ['withdraw', 'add_detail'],
        }),
        admin_review: true,
        applied: false,
        created: null,
      },
      201
    )
  )
  await type('source', 'Family record')
  await send()
  await vi.waitFor(() =>
    expect(text('#suggestion-confirmation')).toContain(
      'An admin will review this before the tree changes.'
    )
  )
})

it('shows the author that an explicit close was already in the tree', async () => {
  vi.stubGlobal('fetch', () =>
    reply({
      items: [
        item({
          state: 'validated',
          closed_reason: 'already_in_tree',
          mine: true,
        }),
      ],
    })
  )
  const view = mount('grampsjs-view-my-suggestions', {active: true, appState})
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain('Already in the tree')
  )
})

it('keeps the admin warning on the author’s list after reload', async () => {
  const fetch = vi.fn(() =>
    reply({
      items: [
        item({kind: 'birth', mine: true, admin_review: true, state: 'pending'}),
      ],
    })
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-my-suggestions', {active: true, appState})
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain(
      'An admin will review this before the tree changes.'
    )
  )
  expect(fetch.mock.calls[0][0]).toBe('/companion/api/me/items')
})
