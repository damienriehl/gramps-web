import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest'
import {render} from 'lit'
import {GrampsjsPerson} from '../../src/components/GrampsjsPerson.js'
import '../../src/components/GrampsjsFormEditName.js'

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
    })
    expect(person.data.primary_name).toEqual(birthName)
  })

  it('change nothing when cancelled', () => {
    openForm('#edit-name').dispatchEvent(new Event('object:cancel'))
    expect(person.dialogContent).toBe('')
    expect(actions).not.toHaveBeenCalled()
  })
})

describe('surname of a married name', () => {
  const validity = (surname, surnameRequired) => {
    const form = document.createElement('grampsjs-form-edit-name')
    form.surnameRequired = surnameRequired
    form.data = {surname_list: [{surname}]}
    form.attachShadow({mode: 'open'})
    form.checkFormValidity()
    return form.isValid
  }

  it('is needed before saving, and stays optional for other names', () => {
    expect(validity(' ', true)).toBe(false)
    expect(validity('Sparrow', true)).toBe(true)
    expect(validity('', false)).toBe(true)
  })
})
