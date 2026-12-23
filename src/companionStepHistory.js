import {makeHandle} from './util.js'

// Keep drafts in the view. History contains only the current step and an
// instance ID so a restored entry cannot replay a draft after a reload.
export class CompanionStepHistory {
  constructor(host, onStep) {
    this.id = makeHandle()
    this.onStep = onStep
    host.addController(this)
  }

  hostConnected() {
    window.addEventListener('popstate', this.onPopState)
  }

  hostDisconnected() {
    window.removeEventListener('popstate', this.onPopState)
  }

  onPopState = event => {
    this.onStep(this.step(event.state))
  }

  step(state = window.history.state) {
    return state?.companionStep?.id === this.id
      ? state.companionStep.value
      : null
  }

  push(value, replace = false) {
    const state = {
      ...window.history.state,
      companionStep: {id: this.id, value},
    }
    if (replace) window.history.replaceState(state, '')
    else window.history.pushState(state, '')
    this.onStep(value)
  }

  back() {
    if (this.step() !== null) window.history.back()
  }
}
