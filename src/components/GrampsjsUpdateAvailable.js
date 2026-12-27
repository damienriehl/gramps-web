import {PwaUpdateAvailable} from 'pwa-helper-components/pwa-update-available/PwaUpdateAvailable.js'

import {isRecordingBusy, whenRecordingIsOver} from '../recordings/busy.js'

// Reports a waiting service worker with the pwa-update-available event and
// activates it with applyUpdate(), which reloads the page
export class GrampsjsUpdateAvailable extends PwaUpdateAvailable {
  constructor() {
    super()
    // The app shows the update in its snackbar, so drop the fallback button
    this.shadowRoot.innerHTML = ''
  }

  // The first service worker claims the page with no update behind it. The
  // parent reloads on every controllerchange, and that reload drops state the
  // page took from its URL, such as the invitation token in the /invite
  // fragment. Skip the reload for that first claim only.
  connectedCallback() {
    if ('serviceWorker' in navigator && !navigator.serviceWorker.controller) {
      this._refreshing = true
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => setTimeout(() => (this._refreshing = false)),
        {once: true}
      )
    }
    // Comes before the listener of the parent, which then leaves it alone
    navigator.serviceWorker?.addEventListener('controllerchange', () => {
      if (this._refreshing || !isRecordingBusy()) return
      this._refreshing = true
      whenRecordingIsOver(() => window.location.reload())
    })
    return super.connectedCallback()
  }

  // Use a fresh registration instead of the stored _newWorker reference, which
  // can be stale if the component rendered before the waiting worker arrived.
  async applyUpdate() {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration()
      if (reg?.waiting) {
        console.log('[GrampsjsUpdateAvailable] posting SKIP_WAITING')
        reg.waiting.postMessage({type: 'SKIP_WAITING'})
        return
      }
    }
    this._newWorker?.postMessage({type: 'SKIP_WAITING'})
  }

  _postMessage(e) {
    e.preventDefault()
    return this.applyUpdate()
  }
}

window.customElements.define(
  'grampsjs-update-available',
  GrampsjsUpdateAvailable
)
