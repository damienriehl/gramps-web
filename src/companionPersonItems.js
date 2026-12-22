import {companionRequest} from './companionApi.js'
import {isOpenCompanionState} from './companionDisplay.js'

export class CompanionPersonItems {
  constructor(host) {
    this.host = host
    this.items = []
    this.error = null
    this._request = 0
    // A dirty item is held only if it has left the open list.
    this._drafts = new Map()
    host.addController(this)
  }

  hostDisconnected() {
    this._request += 1
    this._handle = ''
    this._auth = null
    this._session = null
    this._drafts.clear()
    this.items = []
    this.error = null
  }

  sync(handle, auth, refresh = false) {
    if (
      handle !== this._handle ||
      auth !== this._auth ||
      auth?.session !== this._session
    ) {
      this._handle = handle
      this._auth = auth
      this._session = auth?.session
      this._drafts.clear()
      this.items = []
      this.error = null
      this._load()
    } else if (refresh) {
      this._load()
    }
  }

  updateDraft({id, dirty}) {
    if (dirty) {
      if (!this._drafts.has(id)) this._drafts.set(id, false)
    } else {
      const held = this._drafts.get(id)
      this._drafts.delete(id)
      if (held) {
        this.items = this.items.filter(item => item.id !== id)
      }
    }
    this.host.requestUpdate()
  }

  get hasDraft() {
    return this._drafts.size > 0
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
    const open = isOpenCompanionState(item.state)
    if (this._drafts.has(item.id)) this._drafts.set(item.id, !open)
    this.items =
      open || this._drafts.has(item.id)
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
      const ids = new Set(items.map(item => item.id))
      const held = this.items.filter(
        item => this._drafts.has(item.id) && !ids.has(item.id)
      )
      for (const id of this._drafts.keys()) this._drafts.set(id, !ids.has(id))
      this.items = [...items, ...held.map(item => ({...item, actions: []}))]
      this.error = null
    } catch (error) {
      if (request !== this._request) return
      // The same frontend can still browse its tree if the companion route
      // is absent. Expired or unauthorized sessions expose no journal data.
      const unavailable = [401, 403, 404].includes(error.status)
      if (unavailable) this._drafts.clear()
      this.items = this.items.filter(item => this._drafts.has(item.id))
      this.error = unavailable ? null : error
    }
    this.host.requestUpdate()
  }
}
