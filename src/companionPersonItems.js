import {companionRequest} from './companionApi.js'
import {isOpenCompanionState} from './companionDisplay.js'

export class CompanionPersonItems {
  constructor(host) {
    this.host = host
    this.items = []
    this.error = null
    this._request = 0
    host.addController(this)
  }

  hostDisconnected() {
    this._request += 1
    this._handle = ''
    this._auth = null
    this.items = []
    this.error = null
  }

  sync(handle, auth, refresh = false) {
    if (handle !== this._handle || auth !== this._auth) {
      this._handle = handle
      this._auth = auth
      this.items = []
      this.error = null
      this._load()
    } else if (refresh) {
      this._load()
    }
  }

  apply(item) {
    if (
      !this._handle ||
      (this._handle !== item.person.handle &&
        !this.items.some(previous => previous.id === item.id))
    )
      return
    // An older in-flight read must not reset the revision just returned by a mutation.
    this._request += 1
    const previous = this.items.some(entry => entry.id === item.id)
    this.items = isOpenCompanionState(item.state)
      ? previous
        ? this.items.map(entry => (entry.id === item.id ? item : entry))
        : [item, ...this.items]
      : this.items.filter(entry => entry.id !== item.id)
    this.host.requestUpdate()
  }

  async _load() {
    const request = ++this._request
    if (!this._handle || !this._auth) return
    try {
      const {items} = await companionRequest(
        this._auth,
        `/people/${encodeURIComponent(this._handle)}/items`
      )
      if (request !== this._request) return
      this.items = items
      this.error = null
    } catch (error) {
      if (request !== this._request) return
      this.items = []
      // The same frontend can still browse its tree if the companion route
      // is absent. Expired or unauthorized sessions expose no journal data.
      this.error = [401, 403, 404].includes(error.status) ? null : error
    }
    this.host.requestUpdate()
  }
}
