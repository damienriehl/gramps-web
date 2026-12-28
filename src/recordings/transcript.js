import {recordingsRequest, storyPath} from './api.js'

export const readTranscript = (auth, id, signal, account) =>
  recordingsRequest(auth, storyPath(id, '/transcript'), {signal, account})

export const correctTranscript = (
  auth,
  id,
  take,
  body,
  {signal, account, onSend}
) =>
  recordingsRequest(
    auth,
    storyPath(id, `/takes/${encodeURIComponent(take)}/transcript`),
    {
      method: 'PATCH',
      body,
      signal,
      account,
      onSend,
    }
  )

export function paragraphs(segments) {
  const groups = []
  let group = []
  let length = 0
  for (const segment of segments) {
    const previous = group.at(-1)
    if (
      !previous ||
      segment.start_ms - previous.end_ms >= 1500 ||
      length >= 400
    ) {
      group = []
      groups.push(group)
      length = 0
    }
    length += segment.text.length + (group.length ? 1 : 0)
    group.push(segment)
  }
  return groups
}

export const paragraphText = group => group.map(({text}) => text).join(' ')

// Count code points, including for a word too long to split at a space.
function splitText(text, start, end) {
  const letters = Array.from(text)
  const segments = []
  const time = index =>
    start + Math.round(((end - start) * index) / letters.length)
  let from = 0
  while (from < letters.length) {
    let to = Math.min(from + 2000, letters.length)
    if (to < letters.length) {
      let word = 0
      for (let i = to; i > from; i -= 1) {
        if (!/\s/u.test(letters[i])) continue
        word ||= i
        if (/[.!?。！？]/u.test(letters[i - 1])) {
          word = i
          break
        }
      }
      to = word || to
    }
    segments.push({
      start_ms: segments.at(-1)?.end_ms ?? start,
      end_ms: time(to),
      text: letters.slice(from, to).join(''),
    })
    from = to
    while (/\s/u.test(letters[from])) from += 1
  }
  return segments
}

export function correctedSegments(groups, values, duration) {
  return values.flatMap((value, index) => {
    const group = groups[index]
    if (group && value === paragraphText(group)) return group
    return splitText(
      value.trim(),
      group?.[0].start_ms ?? 0,
      group?.at(-1).end_ms ?? duration
    )
  })
}
