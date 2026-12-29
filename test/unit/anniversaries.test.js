import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import '../../src/views/GrampsjsViewAnniversaries.js'

const url = '/api/anniversaries/home/?date=2026-12-27&locale=en'
const event = (id, title, year = 1900) => ({
  gramps_id: id,
  title,
  year,
  date: `${year}-12-27`,
  place: 'Pine Hill',
})
const answer = (today, birthdays = null) => ({
  data: {today, birthdays, birthdays_total: birthdays?.length ?? null},
})

function mount(apiGet, lang = '') {
  const view = document.createElement('grampsjs-view-anniversaries')
  view.appState = {i18n: {lang, strings: {}}, apiGet}
  document.body.append(view)
  return view
}

async function show(events) {
  const apiGet = vi.fn(async () => answer(events))
  const view = mount(apiGet)
  await vi.waitFor(() => expect(view.loading).toBe(false))
  await view.updateComplete
  expect(apiGet.mock.calls).toEqual([[url, {background: true}]])
  const ids = [...view.renderRoot.querySelectorAll('md-list-item')].map(item =>
    item.getAttribute('href')
  )
  return {view, ids}
}

describe('anniversaries', () => {
  beforeEach(() => {
    document.documentElement.lang = 'en'
    vi.useFakeTimers({toFake: ['Date'], now: new Date(2026, 11, 27)})
  })
  afterEach(() => {
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('shows the day list after the server excludes alternate births, deaths and marriages', async () => {
    const {view, ids} = await show([
      event('E1', 'Birth of Ada', 1920),
      event('E5', 'Death of Leo'),
    ])
    expect(ids).toEqual(['/event/E1', '/event/E5'])
    const row = view.renderRoot.querySelector('md-list-item')
    expect(row.textContent).toContain('Birth of Ada')
    expect(row.textContent).toContain('(December 27, 1920) · Pine Hill')
    expect(row.querySelector('.years').textContent).toBe('106')
    expect(row.querySelector('grampsjs-timedelta').timestamp).toBe(
      new Date(1920, 11, 27).getTime() / 1000
    )
    expect(view.renderRoot.textContent).not.toContain('Birthdays this month')
  })

  it('says None when only second versions fall on the day', async () => {
    const {view, ids} = await show([])
    expect(ids).toEqual([])
    expect(view.renderRoot.textContent).toContain('None.')
  })

  it('still shows ten after the server skips second versions', async () => {
    const {ids} = await show(
      Array.from({length: 10}, (_, n) => event(`F${n}`, 'Birth'))
    )
    expect(ids).toHaveLength(10)
    expect(ids[0]).toBe('/event/F0')
  })

  it('keeps the shared anniversary and birthday response through a photo visibility refresh', async () => {
    const apiGet = vi.fn(async () =>
      answer(
        [event('E1', 'Anniversary')],
        [{gramps_id: 'E2', name: 'Birthday', date: '1920-12-27'}]
      )
    )
    const view = mount(apiGet)
    await vi.waitFor(() => expect(view.loading).toBe(false))
    view.appState = {
      ...view.appState,
      hiddenPhotos: {handles: ['hidden'], checksums: []},
      photoStatus: 'ready',
    }
    await view.updateComplete
    expect(view.renderRoot.textContent).toContain('Anniversary')
    expect(
      view.renderRoot.querySelector('.birthdays [href="/event/E2"]')
    ).toBeTruthy()
    expect(apiGet.mock.calls).toEqual([[url, {background: true}]])
  })

  it('asks once for the local year, month and day behind UTC', async () => {
    const tz = process.env.TZ
    process.env.TZ = 'America/Los_Angeles'
    try {
      vi.setSystemTime(new Date('2027-01-01T00:01:00Z'))
      const apiGet = vi.fn(async () => answer([], []))
      const view = mount(apiGet, 'fr')
      await vi.waitFor(() => expect(view.loading).toBe(false))
      expect(apiGet.mock.calls).toEqual([
        [
          '/api/anniversaries/home/?date=2026-12-31&locale=fr',
          {background: true},
        ],
      ])
      expect(
        [...view.renderRoot.querySelectorAll('p')].map(p => p.textContent)
      ).toEqual(['None.', 'None.'])
    } finally {
      process.env.TZ = tz
    }
  })

  it('keeps the skeleton until the current day arrives and ignores an older reply', async () => {
    const pending = []
    const apiGet = vi.fn(() => new Promise(resolve => pending.push(resolve)))
    const view = mount(apiGet)
    await view.updateComplete
    expect(view.renderRoot.querySelector('.skeleton')).toBeTruthy()
    vi.setSystemTime(new Date(2026, 11, 28))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(apiGet.mock.calls.map(([path]) => path)).toEqual([
      url,
      url.replace('27', '28'),
    ])
    pending[1](answer([event('E2', 'New day')], []))
    await vi.waitFor(() =>
      expect(view.renderRoot.textContent).toContain('New day')
    )
    pending[0](answer([event('E1', 'Old day')]))
    await Promise.resolve()
    await view.updateComplete
    expect(view.renderRoot.textContent).toContain('New day')
    expect(view.renderRoot.textContent).toContain('Birthdays this month')
    expect(view.renderRoot.textContent).not.toContain('Old day')
  })

  it('drops a late answer after leaving the panel', async () => {
    let finish
    const view = mount(
      () =>
        new Promise(resolve => {
          finish = resolve
        })
    )
    await view.updateComplete
    view.remove()
    finish(answer([event('E1', 'Late')]))
    await Promise.resolve()
    await view.updateComplete
    expect(view._data.data).toBeUndefined()
    expect(view.renderRoot.textContent).not.toContain('Late')
  })

  it('reports a failed load through the normal error event', async () => {
    const apiGet = vi.fn(async () => ({
      error: 'Unavailable',
      errorDetail: {status: 503},
    }))
    const view = mount(apiGet)
    const onError = vi.fn()
    view.addEventListener('grampsjs:error', onError)
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1))
    expect(apiGet.mock.calls).toEqual([[url, {background: true}]])
    expect(onError.mock.calls[0][0].detail).toEqual({
      message: 'Unavailable',
      detail: {status: 503},
    })
    expect(view.renderRoot.textContent).toBe('')
  })
})
