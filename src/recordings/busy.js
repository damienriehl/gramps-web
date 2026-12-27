// Whether a recording needs this page to stay as it is. The record page says
// so, and a reload after a site update waits for it. A record page that is
// gone can still hear of its last story, so each speaks for itself only.

const busy = new Set()
let waiting = []

export const isRecordingBusy = () => busy.size > 0

export function setRecordingBusy(page, isBusy) {
  if (isBusy) busy.add(page)
  else busy.delete(page)
  if (busy.size) return
  const ready = waiting
  waiting = []
  ready.forEach(run => run())
}

// Runs at once, or as soon as no recording needs the page any more
export function whenRecordingIsOver(run) {
  if (busy.size) waiting.push(run)
  else run()
}
