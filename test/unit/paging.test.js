import {expect, it, vi} from 'vitest'
import {fetchPages, fetchByHandles, listReader} from '../../src/paging.js'

const rows = Array.from({length: 205}, (_, i) => ({handle: 'h' + i}))
const url = '/api/events/?keys=handle,type'

it('uses the actual first page size and stops exactly at the total', async () => {
  const get = vi.fn(async path => {
    const params = new URL(path, 'https://example.invalid').searchParams
    const size = Math.min(41, Number(params.get('pagesize') || 41))
    const start = (Number(params.get('page') || 1) - 1) * size
    return {data: rows.slice(start, start + size), total_count: '205'}
  })
  expect((await fetchPages(get, url)).data).toEqual(rows)
  expect(get).toHaveBeenCalledTimes(5)
  expect(get).toHaveBeenLastCalledWith(url + '&page=5&pagesize=41')
})

it.each([null, '205'])(
  'accepts an uncapped result with total %s',
  async total => {
    const get = vi.fn().mockResolvedValue({data: rows, total_count: total})
    expect((await fetchPages(get, url)).data).toEqual(rows)
    expect(get).toHaveBeenCalledOnce()
  }
)

it.each([
  {data: [], total_count: '205'},
  {data: rows.slice(0, 100), total_count: '205'},
  {data: rows.slice(100, 200), total_count: '206'},
  {error: 'Aborted'},
])('stops without publishing a partial list on %o', async next => {
  const get = vi
    .fn()
    .mockResolvedValueOnce({data: rows.slice(0, 100), total_count: '205'})
    .mockResolvedValue(next)
  const result = await fetchPages(get, url)
  expect(result.error).toBeTruthy()
  expect(result.data).toBeUndefined()
  expect(get).toHaveBeenCalledTimes(2)
})

it('batches handles serially, keeping order and skipping missing objects', async () => {
  const handles = rows.map(row => row.handle)
  const get = vi.fn(async path => {
    const ids = path.split('handles=')[1].split(',')
    expect(ids.length).toBeLessThanOrEqual(100)
    return {
      data: ids
        .filter(id => id !== 'h1')
        .reverse()
        .map(handle => ({handle})),
    }
  })
  const result = await fetchByHandles(
    get,
    handles,
    ids => '/api/people/?handles=' + ids.join(',')
  )
  expect(result.data).toEqual(rows.filter(row => row.handle !== 'h1'))
  expect(get).toHaveBeenCalledTimes(3)
})

it('discards earlier batches and stops after an error', async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce({data: rows.slice(0, 100)})
    .mockResolvedValue({error: 'Aborted'})
  const result = await fetchByHandles(
    get,
    rows.map(row => row.handle),
    ids => '/api/people/?handles=' + ids.join(',')
  )
  expect(result).toEqual({error: 'Aborted'})
  expect(get).toHaveBeenCalledTimes(2)
})

it.each(['session', 'account', 'tree', 'revision'])(
  'drops interrupted batches on a change of %s',
  async change => {
    const auth = {
      claims: {sub: 'reader', tree: 'one'},
      session: {},
      readingBlock: {code: 'member_break'},
    }
    const get = listReader(
      vi
        .fn()
        .mockResolvedValueOnce({data: rows.slice(0, 100), total_count: '205'})
        .mockResolvedValueOnce({error: 'break'})
        .mockResolvedValue({data: rows}),
      auth
    )
    expect((await fetchPages(get, url)).error).toBe('break')
    auth.readingBlock = null
    if (change === 'session') auth.session = {}
    if (change === 'account') auth.claims.sub = 'other'
    if (change === 'tree') auth.claims.tree = 'other'
    if (change === 'revision') window.dispatchEvent(new Event('db:changed'))
    expect((await fetchPages(get, url)).data).toEqual(rows)
    expect(get).toHaveBeenLastCalledWith(url)
  }
)

it('resumes a capped page and reports a second refusal without progress', async () => {
  const auth = {
    claims: {sub: 'reader'},
    session: {},
    readingBlock: {code: 'member_break'},
  }
  const get = listReader(
    vi
      .fn()
      .mockResolvedValueOnce({data: rows.slice(0, 100), total_count: '205'})
      .mockResolvedValueOnce({error: 'break'})
      .mockResolvedValueOnce({error: 'break'})
      .mockResolvedValueOnce({data: rows.slice(100, 200), total_count: '205'})
      .mockResolvedValueOnce({data: rows.slice(200), total_count: '205'}),
    auth
  )
  expect((await fetchPages(get, url)).stalled).toBe(false)
  expect((await fetchPages(get, url)).stalled).toBe(true)
  auth.readingBlock = null
  expect((await fetchPages(get, url)).data).toEqual(rows)
  expect(get.mock.calls.map(([path]) => path)).toEqual([
    url,
    ...[2, 2, 2, 3].map(page => url + '&page=' + page + '&pagesize=100'),
  ])
})
