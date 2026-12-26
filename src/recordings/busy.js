// Whether a recording needs this page to stay as it is. The record page says
// so, and a reload after a site update waits for it. A record page that is
// gone can still hear of its last story, so each speaks for itself only.

const busy = new Set()
let waiting = []

export const isRecordingBusy = () => busy.size > 0

// A form or an offline copy can need the reload guard after transfer ends.
const transfers = new Set()
export const isTransferring = () => transfers.size > 0

export function setTransferring(page, active) {
  const was = isTransferring()
  if (active) transfers.add(page)
  else transfers.delete(page)
  if (was !== isTransferring())
    window.dispatchEvent(new Event('recording:transfer'))
}

export function setRecordingBusy(page, isBusy, transferring = isBusy) {
  setTransferring(page, transferring)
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
