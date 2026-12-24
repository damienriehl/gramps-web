import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest'
import {GrampsjsEditGender} from '../../src/components/GrampsjsEditGender.js'

const strings = {}
let el
let actions

beforeEach(async () => {
  el = new GrampsjsEditGender()
  el.appState = {i18n: {strings}}
  el.edit = true
  el.gender = 2
  actions = vi.fn()
  el.addEventListener('edit:action', e => actions(e.detail))
  document.body.append(el)
  await el.updateComplete
  const dialog = el.renderRoot.querySelector('md-dialog')
  dialog.show = vi.fn()
  dialog.close = vi.fn()
})

afterEach(() => el.remove())

const buttons = () => [...el.renderRoot.querySelectorAll('md-text-button')]

describe('gender icon', () => {
  it('changes nothing on the click that opens the dialog', () => {
    el.renderRoot.querySelector('md-icon-button').click()
    expect(el.renderRoot.querySelector('md-dialog').show).toHaveBeenCalled()
    expect(actions).not.toHaveBeenCalled()
  })

  it('offers each other value as one button, and Cancel', () => {
    expect(buttons().map(b => b.textContent.trim())).toEqual([
      'Cancel',
      'Female',
      'Male',
      'Other',
    ])
    expect(
      el.renderRoot.querySelector('[slot=headline]').textContent.trim()
    ).toBe('Change recorded sex')
  })

  it('records the value that a button names', () => {
    buttons()
      .find(b => b.textContent.trim() === 'Male')
      .click()
    expect(actions).toHaveBeenCalledWith({
      action: 'updateProp',
      data: {gender: 1},
    })
  })

  it('records nothing on Cancel', () => {
    buttons()[0].click()
    expect(actions).not.toHaveBeenCalled()
    expect(el.renderRoot.querySelector('md-dialog').close).toHaveBeenCalled()
  })

  it('names the change when only one value is left', async () => {
    Object.defineProperty(el, '_choices', {get: () => [1]})
    el.requestUpdate()
    await el.updateComplete
    expect(
      el.renderRoot.querySelector('[slot=headline]').textContent.trim()
    ).toBe('Change recorded sex to Male?')
    expect(buttons().map(b => b.textContent.trim())).toEqual([
      'Cancel',
      'Change',
    ])
    buttons()[1].click()
    expect(actions).toHaveBeenCalledWith({
      action: 'updateProp',
      data: {gender: 1},
    })
  })

  it('shows nothing outside edit mode', async () => {
    el.edit = false
    await el.updateComplete
    expect(el.renderRoot.querySelector('md-icon-button')).toBeNull()
  })
})
