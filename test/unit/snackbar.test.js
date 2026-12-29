import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest'
import {SNACKBAR_TIMEOUT} from '../../src/components/GrampsjsSnackbar.js'
import {UNDO_TIMEOUT} from '../../src/components/GrampsjsUndoTransaction.js'

const makeSnackbar = () => {
  const element = document.createElement('grampsjs-snackbar')
  element.appState = {i18n: {strings: {}}}
  return element
}

const shown = snackbar => snackbar._current?.message ?? null

describe('snackbar', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('hides a message after its timeout', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'Saved'})
    expect(shown(snackbar)).toBe('Saved')
    vi.advanceTimersByTime(SNACKBAR_TIMEOUT)
    expect(shown(snackbar)).toBe(null)
  })

  it('replaces a message without action', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'First'})
    snackbar.show({message: 'Second'})
    expect(shown(snackbar)).toBe('Second')
    vi.advanceTimersByTime(SNACKBAR_TIMEOUT)
    expect(shown(snackbar)).toBe(null)
  })

  it('replaces a message with action', () => {
    const snackbar = makeSnackbar()
    const action = {label: 'Details', handler: () => {}}
    snackbar.show({message: 'Error', action})
    snackbar.show({message: 'Saved'})
    expect(shown(snackbar)).toBe('Saved')
  })

  it('queues new messages behind a message to keep', () => {
    const snackbar = makeSnackbar()
    const action = {label: 'Undo', handler: () => {}}
    snackbar.show({message: 'Deleted', action, keep: true})
    snackbar.show({message: 'Saved'})
    expect(shown(snackbar)).toBe('Deleted')
    vi.advanceTimersByTime(SNACKBAR_TIMEOUT)
    expect(shown(snackbar)).toBe('Saved')
  })

  it('shows only the last of several messages waiting behind one to keep', () => {
    const snackbar = makeSnackbar()
    const action = {label: 'Undo', handler: () => {}}
    snackbar.show({message: 'Deleted', action, keep: true})
    snackbar.show({message: 'First'})
    snackbar.show({message: 'Second'})
    snackbar.dismiss()
    expect(shown(snackbar)).toBe('Second')
  })

  it('skips a message that is already shown or queued', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'Not found'})
    snackbar.show({message: 'Not found'})
    vi.advanceTimersByTime(SNACKBAR_TIMEOUT)
    expect(shown(snackbar)).toBe(null)
  })

  it('keeps a message without timeout until it is dismissed', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'Update', timeout: 0})
    vi.advanceTimersByTime(60000)
    expect(shown(snackbar)).toBe('Update')
    snackbar.dismiss()
    expect(shown(snackbar)).toBe(null)
  })

  it('shows timed messages before a message without timeout', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'Update', timeout: 0})
    snackbar.show({message: 'Saved'})
    expect(shown(snackbar)).toBe('Saved')
    vi.advanceTimersByTime(SNACKBAR_TIMEOUT)
    expect(shown(snackbar)).toBe('Update')
  })

  it('brings back a message without timeout after a timed one is dismissed', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'Update', timeout: 0})
    snackbar.show({message: 'Saved', dismissible: true})
    snackbar.dismiss()
    expect(shown(snackbar)).toBe('Update')
  })

  it('runs the action and hides the message', () => {
    const snackbar = makeSnackbar()
    const handler = vi.fn()
    snackbar.show({message: 'Deleted', action: {label: 'Undo', handler}})
    snackbar._handleAction()
    expect(handler).toHaveBeenCalledOnce()
    expect(shown(snackbar)).toBe(null)
  })

  it('keeps the message while paused and hides it after resuming', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'Saved'})
    vi.advanceTimersByTime(SNACKBAR_TIMEOUT - 2000)
    snackbar._pause()
    vi.advanceTimersByTime(60000)
    expect(shown(snackbar)).toBe('Saved')
    snackbar._resume()
    vi.advanceTimersByTime(1999)
    expect(shown(snackbar)).toBe('Saved')
    vi.advanceTimersByTime(1)
    expect(shown(snackbar)).toBe(null)
  })
})

describe('snackbar swipe', () => {
  const makeSurface = () => {
    const surface = document.createElement('div')
    Object.defineProperty(surface, 'offsetWidth', {value: 300})
    return surface
  }
  const pointer = (type, surface, clientX) => ({
    type,
    button: 0,
    pointerId: 1,
    clientX,
    currentTarget: surface,
  })
  const swipe = (snackbar, surface, dx, endType = 'pointerup') => {
    snackbar._handlePointerDown(pointer('pointerdown', surface, 100))
    snackbar._handlePointerMove(pointer('pointermove', surface, 100 + dx))
    snackbar._handlePointerUp(pointer(endType, surface, 100 + dx))
  }

  it('dismisses the message after a long swipe', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'Error'})
    swipe(snackbar, makeSurface(), 150)
    expect(shown(snackbar)).toBe(null)
  })

  it('keeps the message after a short swipe', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'Error'})
    const surface = makeSurface()
    swipe(snackbar, surface, -50)
    expect(shown(snackbar)).toBe('Error')
    expect(surface.style.transform).toBe('')
  })

  it('keeps the message when the swipe is cancelled', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'Error'})
    swipe(snackbar, makeSurface(), 150, 'pointercancel')
    expect(shown(snackbar)).toBe('Error')
  })

  it('leaves a message alone that replaced the swiped one', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'First'})
    const surface = makeSurface()
    snackbar._handlePointerDown(pointer('pointerdown', surface, 100))
    snackbar._handlePointerMove(pointer('pointermove', surface, 200))
    snackbar.show({message: 'Second'})
    snackbar._handlePointerMove(pointer('pointermove', surface, 250))
    snackbar._handlePointerUp(pointer('pointerup', surface, 250))
    expect(shown(snackbar)).toBe('Second')
    expect(surface.classList.contains('dragging')).toBe(false)
  })

  it('clears the swipe position without the Popover API', async () => {
    const snackbar = makeSnackbar()
    document.body.appendChild(snackbar)
    await snackbar.updateComplete
    const surface = snackbar.renderRoot.querySelector('.surface')
    surface.showPopover = undefined
    snackbar.show({message: 'First'})
    await snackbar.updateComplete
    surface.style.opacity = '0'
    surface.style.transform = 'translateX(300px)'
    snackbar.dismiss()
    snackbar.show({message: 'Second'})
    await snackbar.updateComplete
    expect(surface.style.opacity).toBe('')
    expect(surface.style.transform).toBe('')
    snackbar.remove()
  })

  it('treats a small movement as a tap', () => {
    const snackbar = makeSnackbar()
    snackbar.show({message: 'Error'})
    const surface = makeSurface()
    swipe(snackbar, surface, 5)
    expect(shown(snackbar)).toBe('Error')
    expect(surface.classList.contains('dragging')).toBe(false)
  })
})

describe('undo transaction', () => {
  it('offers to undo in the snackbar', () => {
    const undo = document.createElement('grampsjs-undo-transaction')
    undo.appState = {i18n: {strings: {}}, apiPost: vi.fn(async () => ({}))}
    const notifications = []
    undo.addEventListener('grampsjs:notification', e =>
      notifications.push(e.detail)
    )
    undo._handleEvent({detail: {message: 'Deleted', transaction: [{a: 1}]}})
    expect(notifications).toHaveLength(1)
    const [detail] = notifications
    expect(detail.message).toBe('Deleted')
    expect(detail.action.label).toBe('Undo')
    expect(detail.timeout).toBe(UNDO_TIMEOUT)
    expect(detail.dismissible).toBe(true)
    expect(detail.keep).toBe(true)
    detail.action.handler()
    expect(undo.appState.apiPost).toHaveBeenCalledWith(
      '/api/transactions/?undo=1',
      [{a: 1}]
    )
  })
})

describe('create save messages', () => {
  const details = {label: 'Details', handler: vi.fn()}
  const showUnknown = (snackbar, saveKey) =>
    snackbar.show({
      message: 'Outcome unknown',
      saveKey,
      action: details,
      dismissible: true,
    })

  beforeEach(() => {
    vi.useFakeTimers()
    details.handler.mockClear()
  })

  afterEach(() => {
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const mount = async () => {
    const snackbar = makeSnackbar()
    document.body.appendChild(snackbar)
    await snackbar.updateComplete
    return snackbar
  }

  const click = async (snackbar, selector) => {
    await snackbar.updateComplete
    snackbar.renderRoot.querySelector(selector).click()
  }

  it('a timed message with a Close button still expires at 5 seconds', async () => {
    const snackbar = await mount()
    snackbar.show({message: 'Refused', dismissible: true, action: details})
    await snackbar.updateComplete
    expect(snackbar.renderRoot.querySelector('md-icon-button')).not.toBeNull()
    vi.advanceTimersByTime(4999)
    expect(shown(snackbar)).toBe('Refused')
    vi.advanceTimersByTime(1)
    expect(shown(snackbar)).toBeNull()
  })

  it('replaces update and timed notices immediately as on live, then restores the update', async () => {
    const snackbar = await mount()
    snackbar.show({message: 'Update', timeout: 0})
    snackbar.show({message: 'Refused'})
    expect(shown(snackbar)).toBe('Refused')
    showUnknown(snackbar, 'first')
    expect(snackbar._current.saveKey).toBe('first')
    vi.advanceTimersByTime(60000)
    expect(snackbar._current.saveKey).toBe('first')
    await click(snackbar, 'md-icon-button')
    expect(shown(snackbar)).toBe('Update')
    showUnknown(snackbar, 'second')
    expect(snackbar._current.saveKey).toBe('second')
  })

  it('shows the newest unknown create first and brings a repeated hidden key back', async () => {
    const snackbar = await mount()
    showUnknown(snackbar, 'first')
    showUnknown(snackbar, 'second')
    expect(snackbar._current.saveKey).toBe('second')
    const second = snackbar._current
    showUnknown(snackbar, 'second')
    expect(snackbar._current).toBe(second)
    showUnknown(snackbar, 'first')
    expect(snackbar._current.saveKey).toBe('first')
    await click(snackbar, 'md-icon-button')
    expect(snackbar._current).toBe(second)
    await click(snackbar, 'md-text-button')
    expect(details.handler).toHaveBeenCalledOnce()
    expect(shown(snackbar)).toBeNull()
  })

  it('lets a keep message finish first as on live and shows the latest waiting message', async () => {
    const snackbar = await mount()
    snackbar.show({message: 'Update', timeout: 0})
    snackbar.show({message: 'Undo', keep: true})
    snackbar.show({message: 'Timed'})
    showUnknown(snackbar, 'first')
    expect(shown(snackbar)).toBe('Undo')
    vi.advanceTimersByTime(SNACKBAR_TIMEOUT)
    expect(snackbar._current.saveKey).toBe('first')
    snackbar.dismiss()
    expect(shown(snackbar)).toBe('Update')
  })

  it('clears settled or signed-out creates without restarting a timed notice', async () => {
    const snackbar = await mount()
    showUnknown(snackbar, 'first')
    showUnknown(snackbar, 'second')
    snackbar.show({message: 'Update', timeout: 0})
    snackbar.show({message: 'Timed'})
    vi.advanceTimersByTime(4000)
    snackbar.clearCreates('first')
    snackbar.clearCreates()
    vi.advanceTimersByTime(1000)
    expect(shown(snackbar)).toBe('Update')
  })

  it('measures the current surface and offset and clears room when dismissed', async () => {
    let measure
    const observe = vi.fn()
    const disconnect = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback) {
          measure = callback
          this.observe = observe
          this.disconnect = disconnect
        }
      }
    )
    const snackbar = await mount()
    showUnknown(snackbar, 'first')
    await snackbar.updateComplete
    const surface = snackbar.renderRoot.querySelector('.surface')
    const offset = snackbar.renderRoot.querySelector('.offset')
    expect(observe.mock.calls).toEqual([[surface], [offset]])
    Object.defineProperty(surface, 'offsetHeight', {value: 88})
    Object.defineProperty(offset, 'offsetHeight', {value: 54})
    measure()
    const room = () =>
      document.documentElement.style.getPropertyValue('--snackbar-room')
    expect(room()).toBe('150px')
    await click(snackbar, 'md-icon-button')
    await snackbar.updateComplete
    expect(room()).toBe('')
    snackbar.remove()
    expect(disconnect).toHaveBeenCalledOnce()
  })
})
