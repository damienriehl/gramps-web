import {css, html, LitElement, nothing} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {
  isConfigLost,
  isConfigRetrying,
  LONG_PATIENCE,
  recordingsConfig,
  recordingsVisit,
  rememberedRecordSlot,
} from '../recordings/api.js'
import {recordingStyles} from '../recordings/styles.js'
import {sharedUploader} from '../recordings/uploader.js'

const outsideViewport = element => {
  const rect = element?.getBoundingClientRect()
  return (
    rect &&
    (rect.top >= window.innerHeight || (rect.top < 0 && rect.bottom <= 0))
  )
}

// A red Record button that can stand on any page:
//   <grampsjs-record-button .appState=${...} from="person:HANDLE">
// `from` names the item on the page. `label` replaces the word "Record".
// Stories can share its settings request and reserve space for a late answer.
//
// Inside the personal Home it must not move what somebody already looks at. It
// keeps its place from the start if it was there before in this session.
// Otherwise it comes while Home is settling, out of view, or on the next visit.
export class GrampsjsRecordButton extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: inline-block;
        }

        a.button {
          min-height: 56px;
          padding-inline: 20px 26px;
          border-color: var(--recording-red);
          border-radius: 28px;
          background: var(--recording-red);
          color: #fff;
          font-size: 1.125rem;
        }

        a.button:hover {
          background: #a91f1f;
        }

        .dot {
          flex: none;
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: #fff;
        }

        a.waits,
        [inert] {
          visibility: hidden;
        }

        .reserved {
          display: grid;
          align-items: start;
        }

        .reserved > * {
          grid-area: 1 / 1;
        }

        .reserved > a {
          justify-self: start;
        }
      `,
    ]
  }

  static get properties() {
    return {
      from: {type: String},
      label: {type: String},
      // where interviews are open, both ways to record stand side by side
      ways: {type: Boolean},
      visit: {type: Number},
      configRequest: {attribute: false},
      reserveSpace: {type: Boolean, attribute: false},
      _on: {state: true},
      _interviews: {state: true},
      _holds: {state: true},
    }
  }

  constructor() {
    super()
    this.from = ''
    this.label = ''
    this.ways = false
    this.visit = 0
    this._on = false
    // An empty place of the same size
    this._holds = false
    this.hidden = true
    this._configChanged = ({detail: {auth, config}}) => {
      if (auth === this.appState.auth && !this.configRequest)
        this._showConfig(auth, config)
    }
    this._checkSlot = () => {
      if (this._answer && !this._on && outsideViewport(this.parentElement))
        this._place(true, false)
      else if (!this._answer && this._holds && !this._slotInView())
        this._place(false, false)
      else return
      this._watchSlot(false)
    }
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('recordings:config', this._configChanged)
  }

  disconnectedCallback() {
    window.removeEventListener('recordings:config', this._configChanged)
    this._watchSlot(false)
    super.disconnectedCallback()
  }

  willUpdate(changed) {
    if (
      changed.has('visit') ||
      changed.has('appState') ||
      changed.has('reserveSpace') ||
      changed.has('configRequest')
    )
      this._ask()
    this.hidden = !this._on && !this._holds
  }

  get _home() {
    return this.closest('grampsjs-personal-home')
  }

  _place(on, holds) {
    this._on = on
    this._holds = holds
  }

  _slotInView() {
    const {top, bottom} = this.getBoundingClientRect()
    return !this.hidden && bottom > 0 && top < window.innerHeight
  }

  _watchSlot(watch) {
    if (watch) {
      window.addEventListener('scroll', this._checkSlot, {passive: true})
      window.addEventListener('resize', this._checkSlot)
    } else {
      window.removeEventListener('scroll', this._checkSlot)
      window.removeEventListener('resize', this._checkSlot)
    }
  }

  async _ask() {
    const {auth} = this.appState
    const account = auth?.claims?.sub
    const request = this.configRequest
    const session = auth?.session
    const page = recordingsVisit()
    const sameAccount = account === this._account && session === this._session
    const newVisit = page !== this._page || this.visit !== this._visit
    if (
      this.reserveSpace &&
      !this._reserved &&
      account &&
      rememberedRecordSlot(account) !== false &&
      !this._on
    )
      this._holds = true
    this._reserved = this.reserveSpace
    if (sameAccount && request === this._request && !newVisit) return
    this._account = account
    this._session = session
    this._page = page
    this._visit = this.visit
    this._request = request
    const asking = {}
    this._asking = asking
    const current = () =>
      asking === this._asking &&
      this.isConnected &&
      this.configRequest === request &&
      this.appState.auth === auth &&
      auth?.session === session &&
      auth?.claims?.sub === account
    if (!sameAccount) {
      this._answer = undefined
      this._interviews = false
    }
    if (!sameAccount || newVisit) {
      this._watchSlot(false)
      const remembered = rememberedRecordSlot(account)
      const on = this._answer === true && remembered !== false
      const holds = Boolean(
        account &&
          (this._home
            ? remembered === true
            : remembered !== false && (this.reserveSpace || !request))
      )
      this._place(on, !on && holds)
    }
    const config = await (request ??
      recordingsConfig(auth, {patience: LONG_PATIENCE}))
    if (!current()) return
    this._showConfig(auth, config)
  }

  _showConfig(auth, config) {
    // This kind of phone may be paused while everything else works.
    const isOn = Boolean(config) && config.can_record !== false
    const home = this._home
    this._answer = isOn
    if (isOn) {
      this._interviews = config.features?.interview === true
      const place =
        !home ||
        this._on ||
        this._holds ||
        home.isOnItsWay ||
        outsideViewport(this.parentElement)
      this._place(Boolean(place), false)
      this._watchSlot(!place)
    } else {
      const retrying = isConfigRetrying(auth)
      const denied =
        config?.can_record === false || (!retrying && !isConfigLost(auth))
      const holds = denied
        ? this._slotInView()
        : this._holds && Boolean(home || this.reserveSpace || retrying)
      this._place(false, holds)
      this._watchSlot(denied && holds)
    }
    // Parts from an earlier visit go out from whatever page comes first.
    if (config) sharedUploader(auth).wake()
  }

  // A full page load, so that only the recorder's page handles the camera
  render() {
    const twoWays = this.ways && this._interviews
    if (!this._on && !this._holds) return nothing
    if (this.reserveSpace && this.ways) {
      // Both layouts contribute their natural size throughout the visit.
      return html`<div class="reserved">
        ${this._renderSingle(this._on && !twoWays)}
        ${this._renderWays(this._on && twoWays)}
      </div>`
    }
    return twoWays ? this._renderWays(this._on) : this._renderSingle(this._on)
  }

  _renderSingle(on) {
    const query = this.from ? `?from=${encodeURIComponent(this.from)}` : ''
    return html`<a
      class="button ${on ? '' : 'waits'}"
      rel="external"
      href=${on ? `/record${query}` : nothing}
      ?inert=${!on && this.reserveSpace}
      aria-hidden=${!on && this.reserveSpace ? 'true' : nothing}
    >
      <span class="dot" aria-hidden="true"></span>
      ${this._(this.label || 'Record')}
    </a>`
  }

  _renderWays(on) {
    const link = (words, query) => html`<a
      class="button"
      rel="external"
      href=${on ? `/record${query}` : nothing}
    >
      <span class="dot" aria-hidden="true"></span>
      ${this._(words)}
    </a>`
    const from = this.from ? `from=${encodeURIComponent(this.from)}` : ''
    return html`<div
      class="row"
      ?inert=${!on}
      aria-hidden=${on ? nothing : 'true'}
    >
      ${link('Tell a story', from && `?${from}`)}
      ${link('Interview someone', `?way=interview${from && `&${from}`}`)}
    </div>`
  }
}

customElements.define('grampsjs-record-button', GrampsjsRecordButton)
