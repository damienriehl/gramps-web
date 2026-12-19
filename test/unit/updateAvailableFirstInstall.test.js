import {afterEach, describe, expect, it, vi} from 'vitest'

function fakeServiceWorker(controller) {
  const listeners = []
  return {
    controller,
    getRegistration: vi.fn(async () => undefined),
    addEventListener: vi.fn((type, fn) => listeners.push({type, fn})),
    fire(type) {
      listeners.filter(l => l.type === type).forEach(l => l.fn())
    },
  }
}

async function mount(sw) {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: sw,
  })
  await import('../../src/components/GrampsjsUpdateAvailable.js')
  const el = document.createElement('grampsjs-update-available')
  document.body.append(el)
  await new Promise(_resolve => setTimeout(_resolve))
  return el
}

describe('GrampsjsUpdateAvailable', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('does not reload when the first service worker claims the page', async () => {
    const reload = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      ...window.location,
      reload,
    })
    const sw = fakeServiceWorker(null)
    await mount(sw)
    sw.fire('controllerchange')
    await new Promise(_resolve => setTimeout(_resolve))
    expect(reload).not.toHaveBeenCalled()
  })

  it('still reloads when a new worker replaces an existing controller', async () => {
    const reload = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      ...window.location,
      reload,
    })
    const sw = fakeServiceWorker({})
    await mount(sw)
    sw.fire('controllerchange')
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
