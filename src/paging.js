export const incompleteListMessage =
  'The list could not be loaded. Please try again.'

// Keep the original unpaged request for servers that return the whole list.
// A capped server tells us its effective page size by the first response.
export async function fetchPages(apiGet, url, ...options) {
  const first = await apiGet(url, ...options)
  if (first?.error) return first
  const incomplete = {error: incompleteListMessage}
  if (!Array.isArray(first?.data)) return incomplete
  const total = Number(first.total_count ?? first.data.length)
  const size = first.data.length
  if (size === total) return first
  if (!size || !Number.isSafeInteger(total) || total < size) return incomplete

  const data = [...first.data]
  const seen = new Set(data.map(item => item.handle).filter(Boolean))
  if (seen.size && seen.size !== size) return incomplete
  const separator = url.includes('?') ? '&' : '?'
  for (let page = 2; data.length < total; page += 1) {
    // eslint-disable-next-line no-await-in-loop
    const result = await apiGet(
      `${url}${separator}page=${page}&pagesize=${size}`,
      ...options
    )
    if (result?.error) return result
    if (
      Number(result?.total_count) !== total ||
      !Array.isArray(result.data) ||
      result.data.length !== Math.min(size, total - data.length)
    ) {
      return incomplete
    }
    // A repeated page (or a change in ordering) must not masquerade as a full list.
    if (seen.size) {
      for (const item of result.data) {
        if (!item.handle || seen.has(item.handle)) return incomplete
        seen.add(item.handle)
      }
    }
    data.push(...result.data)
  }
  return {...first, data}
}

// Missing or hidden objects are omitted by the API. Ask for each handle
// once, then restore the requested order even if the server reordered it.
export async function fetchByHandles(apiGet, handles, urlFor, ...options) {
  const unique = [...new Set(handles.filter(Boolean))]
  const byHandle = new Map()
  for (let start = 0; start < unique.length; start += 100) {
    const batch = unique.slice(start, start + 100)
    // eslint-disable-next-line no-await-in-loop
    const result = await fetchPages(apiGet, urlFor(batch), ...options)
    if (result.error) return result
    result.data.forEach(item => byHandle.set(item.handle, item))
  }
  return {data: unique.map(handle => byHandle.get(handle)).filter(Boolean)}
}

// Existing URL builders include the handles alongside filters and format
// options. Preserve those options verbatim when splitting a long request.
export function fetchList(apiGet, url, ...options) {
  const match = url.match(/([?&]handles=)([^&]*)/)
  if (!match) return fetchPages(apiGet, url, ...options)
  const handles = match[2].split(',').map(decodeURIComponent)
  return fetchByHandles(
    apiGet,
    handles,
    batch =>
      url.replace(match[0], match[1] + batch.map(encodeURIComponent).join(',')),
    ...options
  )
}
