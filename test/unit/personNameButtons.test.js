import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest'
import {render} from 'lit'
import {GrampsjsPerson} from '../../src/components/GrampsjsPerson.js'
import '../../src/components/GrampsjsFormEditName.js'
import '../../src/components/GrampsjsNames.js'

const appState = {i18n: {strings: {}}, permissions: {canEdit: true}}
const birthName = {
  _class: 'Name',
  type: 'Birth Name',
  first_name: 'Wilma',
  surname_list: [{_class: 'Surname', surname: 'Finch', primary: true}],
}

let person
let box
let actions

beforeEach(() => {
  person = new GrampsjsPerson()
  person.renderRoot = person.createRenderRoot()
  person.appState = appState
  person.data = {
    handle: 'p1',
    gramps_id: 'I1',
    primary_name: birthName,
    profile: {name_given: 'Wilma', name_surname: 'Finch'},
  }
  person.edit = true
  actions = vi.fn()
  person.addEventListener('edit:action', e => actions(e.detail))
  box = document.createElement('div')
  document.body.append(box)
})

afterEach(() => box.remove())

const heading = () => {
  render(person.renderProfile(), box, {host: person})
  return box
}

const openForm = id => {
  heading()
    .querySelector(id)
    .dispatchEvent(new Event('click', {bubbles: true}))
  const dialog = document.createElement('div')
  render(person.dialogContent, dialog, {host: person})
  return dialog.querySelector('grampsjs-form-edit-name')
}

const save = (form, data) =>
  form.dispatchEvent(
    new CustomEvent('object:save', {detail: {data}, cancelable: true})
  )

describe('name buttons beside the heading of a person', () => {
  it('are labelled, and shown in edit mode only', () => {
    expect(heading().querySelector('#edit-name').textContent).toContain(
      'Edit name'
    )
    expect(box.querySelector('#add-married-name').textContent).toContain(
      'Add married name'
    )
    person.edit = false
    expect(heading().querySelector('.name-buttons')).toBeNull()
    person.edit = true
    person.preview = true
    expect(heading().querySelector('.name-buttons')).toBeNull()
  })

  it('open the main name in one click and save it as the main name', () => {
    const form = openForm('#edit-name')
    expect(form.data).toEqual(birthName)
    expect(form.primary).toBe(true)
    const name = {...birthName, surname_list: [{surname: 'Sparrow'}]}
    save(form, name)
    expect(actions).toHaveBeenCalledExactlyOnceWith({
      action: 'updateName',
      data: {index: 0, name},
      openingRecord: undefined,
      complete: expect.any(Function),
    })
    expect(person.dialogContent).toBe('')
  })

  it('add a married name with the given name filled in', () => {
    const form = openForm('#add-married-name')
    expect(form.data.type).toBe('Married Name')
    expect(form.data.first_name).toBe('Wilma')
    expect(form.data.surname_list[0].surname).toBe('')
    const name = {...form.data, surname_list: [{surname: 'Sparrow'}]}
    save(form, name)
    expect(actions).toHaveBeenCalledExactlyOnceWith({
      action: 'addName',
      data: name,
      openingRecord: undefined,
      complete: expect.any(Function),
    })
    expect(person.data.primary_name).toEqual(birthName)
  })

  it('change nothing when cancelled', () => {
    openForm('#edit-name').dispatchEvent(new Event('object:cancel'))
    expect(person.dialogContent).toBe('')
    expect(actions).not.toHaveBeenCalled()
  })
})

describe('a name before saving', () => {
  const formWith = (data, surnameRequired = false) => {
    const form = document.createElement('grampsjs-form-edit-name')
    form.appState = appState
    form.surnameRequired = surnameRequired
    form.data = data
    form.attachShadow({mode: 'open'})
    form.checkFormValidity()
    return form
  }
  const validity = (surname, surnameRequired) =>
    formWith({first_name: 'Wilma', surname_list: [{surname}]}, surnameRequired)
      .isValid
  const message = form => {
    const content = document.createElement('div')
    render(form.renderForm(), content, {host: form})
    return content.querySelector('#name-missing')?.textContent.trim()
  }

  it('needs a given name or a surname, and says so', () => {
    for (const empty of [
      {},
      {first_name: '', surname_list: []},
      {first_name: '  ', surname_list: [{surname: ' '}, {}]},
    ]) {
      const form = formWith(empty)
      expect(form.isValid).toBe(false)
      expect(message(form)).toBe('Enter a given name or surname.')
    }
    for (const enough of [
      {first_name: 'Wilma'},
      {first_name: '', surname_list: [{}, {surname: 'Finch'}]},
    ]) {
      const form = formWith(enough)
      expect(form.isValid).toBe(true)
      expect(message(form)).toBeUndefined()
    }
  })

  it('is checked the same way in the names section', () => {
    const names = document.createElement('grampsjs-names')
    names.appState = appState
    names.data = [birthName]
    names._selectedIndex = 0
    for (const open of ['_handleEdit', '_handleAdd']) {
      names[open]()
      const dialog = document.createElement('div')
      render(names.dialogContent, dialog, {host: names})
      const form = dialog.querySelector('grampsjs-form-edit-name')
      form.data = {...form.data, first_name: '', surname_list: []}
      form.attachShadow({mode: 'open'})
      form.checkFormValidity()
      expect(form.isValid).toBe(false)
    }
  })

  it('needs a surname if it is a married name', () => {
    expect(validity(' ', true)).toBe(false)
    expect(validity('Sparrow', true)).toBe(true)
    expect(validity('', false)).toBe(true)
  })
})
