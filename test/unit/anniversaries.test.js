import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import '../../src/views/GrampsjsViewAnniversaries.js'

const event = (id, type, year = 1900) => ({
  gramps_id: id,
  type,
  date: {year},
  profile: {type, date: `${year}-12-27`, summary: `${type} - ${id}`},
})

async function show(events) {
  const apiGet = vi.fn(async () => ({data: events}))
  const view = document.createElement('grampsjs-view-anniversaries')
  view.appState = {i18n: {lang: '', strings: {}}, apiGet}
  document.body.append(view)
  await vi.waitFor(() => expect(view.loading).toBe(false))
  await view.updateComplete
  const ids = [...view.renderRoot.querySelectorAll('md-list-item')].map(item =>
    item.getAttribute('href')
  )
  return {view, ids, url: apiGet.mock.calls[0]?.[0]}
}

describe('anniversaries', () => {
  beforeEach(() =>
    vi.useFakeTimers({toFake: ['Date'], now: new Date(2026, 11, 27)})
  )
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it('leaves out second versions of a birth, death or marriage', async () => {
    const {ids} = await show([
      event('E1', 'Birth'),
      event('E2', 'Alternate Birth'),
      event('E3', {value: 0, string: 'Alternate Death'}),
      event('E4', 'Alternate Marriage'),
      event('E5', 'Death'),
    ])
    expect(ids).toEqual(['/event/E1', '/event/E5'])
  })

  it('says None when only second versions fall on the day', async () => {
    const {view, ids} = await show([event('E2', 'Alternate Birth')])
    expect(ids).toEqual([])
    expect(view.renderRoot.textContent).toContain('None.')
  })

  it('still shows ten when some of the answers are second versions', async () => {
    const {ids, url} = await show([
      ...['E1', 'E2', 'E3'].map(id => event(id, 'Alternate Birth')),
      ...Array.from({length: 12}, (_, n) => event(`F${n}`, 'Birth')),
    ])
    expect(ids).toHaveLength(10)
    expect(ids[0]).toBe('/event/F0')
    expect(url).toContain('pagesize=15')
  })
})
