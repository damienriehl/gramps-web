// Return a signal that follows its inputs and a way to detach when done.
export function combineAbortSignals(...signals) {
  const inputs = signals.filter(Boolean)
  if (inputs.length < 2) return {signal: inputs[0]}

  const controller = new AbortController()
  const abort = event => {
    controller.abort(event.currentTarget.reason)
  }
  const cleanup = () => {
    inputs.forEach(signal => signal.removeEventListener('abort', abort))
  }
  const aborted = inputs.find(signal => signal.aborted)
  if (aborted) {
    controller.abort(aborted.reason)
  } else {
    inputs.forEach(signal =>
      signal.addEventListener('abort', abort, {once: true})
    )
  }
  return {signal: controller.signal, cleanup}
}
