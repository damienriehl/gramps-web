import {companionRequest} from './companionApi.js'
import {
  awaitsConfirmation,
  isOpenCompanionState,
  settlesCompanionLink,
} from './companionDisplay.js'

const shouldList = item =>
  isOpenCompanionState(item.state) || awaitsConfirmation(item)

export class CompanionPersonItems {
  constructor(host, onLoaded) {
    this.host = host
    this._onLoaded = onLoaded
    this.items = []
    this.error = null
    this._failures = 0
    this._unreadMutations = new Map()
    // A dirty item is held only if it has left the open list.
    this._drafts = new Map()
    host.addController(this)
  }

  hostDisconnected() {
    window.removeEventListener('reading:resumed', this._resume)
    this.sync('', null)
  }

  hostConnected() {
    this._resume = ({detail}) => {
      if (detail.auth === this._auth && this._interrupted) this._load()
    }
    window.addEventListener('reading:resumed', this._resume)
    this.host.requestUpdate()
  }

  get retryDisabled() {
    return Boolean(this._request || this._retryTimer)
  }

  retry() {
    if (this.error && !this.retryDisabled) this._load()
  }

  sync(handle, auth, refresh = false, grant = this._grant) {
    const previousGrant = this._grant
    this._grant = grant
    if (
      handle !== this._handle ||
      auth !== this._auth ||
      auth?.session !== this._session ||
      (grant !== previousGrant && !settlesCompanionLink(previousGrant, grant))
    ) {
      this._cancel()
      clearTimeout(this._retryTimer)
      this._retryTimer = undefined
      this._failures = 0
      this._handle = handle
      this._auth = auth
      this._session = auth?.session
      this._drafts.clear()
      this._unreadMutations.clear()
      this.items = []
      this.error = null
      this._load()
    } else if (refresh) {
      this._cancel()
      this._unreadMutations.clear()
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

  apply(item) {
    if (
      !this._handle ||
      (this._handle !== item.person?.handle &&
        !this.items.some(previous => previous.id === item.id))
    )
      return
    const restart = Boolean(this._request)
    if (restart || this._interrupted) this._unreadMutations.set(item.id, item)
    this._cancel()
    const previous = this.items.some(entry => entry.id === item.id)
    const open = shouldList(item)
    if (this._drafts.has(item.id)) this._drafts.set(item.id, !open)
    this.items =
      open || this._drafts.has(item.id)
        ? previous
          ? this.items.map(entry => (entry.id === item.id ? item : entry))
          : [item, ...this.items]
        : this.items.filter(entry => entry.id !== item.id)
    this.host.requestUpdate()
    if (restart) this._load()
  }

  _cancel() {
    this._request?.abort()
    this._request = null
  }

  async _load() {
    if (!this._handle || !this._auth || this.retryDisabled) return
    this._interrupted = false
    const request = new AbortController()
    this._request = request
    const {signal} = request
    this.host.requestUpdate()
    try {
      await this.host.updateComplete
      if (signal.aborted) return
      const {items} = await companionRequest(
        this._auth,
        `/people/${encodeURIComponent(this._handle)}/items`,
        {signal}
      )
      if (signal.aborted) return
      const previous = this.items
      const byId = new Map(items.map(item => [item.id, item]))
      // Keep mutations made during the interrupted read alongside its replacement.
      for (const local of this._unreadMutations.values()) {
        const listed = byId.get(local.id)
        if (listed?.revision > local.revision) continue
        if (!shouldList(local)) byId.delete(local.id)
        else if (!listed || listed.revision < local.revision)
          byId.set(local.id, local)
      }
      this._unreadMutations.clear()
      const current = [...byId.values()]
      const held = previous.filter(
        item => this._drafts.has(item.id) && !byId.has(item.id)
      )
      for (const id of this._drafts.keys()) this._drafts.set(id, !byId.has(id))
      this.items = [...current, ...held.map(item => ({...item, actions: []}))]
      this.error = null
      this._failures = 0
      this._onLoaded?.(previous, current)
    } catch (error) {
      if (signal.aborted) return
      if (this._auth.readingBlock) {
        this._interrupted = true
        return
      }
      this._unreadMutations.clear()
      const accessDenied = [401, 403].includes(error.status)
      if (accessDenied) this._drafts.clear()
      this.items = this.items.filter(item => this._drafts.has(item.id))
      this.error = error
      this._failures += 1
      // The first retry is available immediately. Repeated failures impose
      // a cooldown and never schedule another network request.
      if (this._failures > 1) {
        this._retryTimer = setTimeout(() => {
          this._retryTimer = undefined
          this.host.requestUpdate()
        }, 1000 * 2 ** Math.min(this._failures - 2, 6))
      }
    } finally {
      if (this._request === request) {
        this._request = null
        this.host.requestUpdate()
      }
    }
  }
}
