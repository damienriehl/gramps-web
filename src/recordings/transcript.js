import {recordingsRequest, storyPath} from './api.js'

export const readTranscript = (auth, id, signal) =>
  recordingsRequest(auth, storyPath(id, '/transcript'), {signal})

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
