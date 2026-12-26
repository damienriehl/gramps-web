import {css, html, LitElement, nothing} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {recordingsConfig} from '../recordings/api.js'
import {recordingStyles} from '../recordings/styles.js'
import {sharedUploader} from '../recordings/uploader.js'

const REMEMBERED = 'grampsjs_recording_on'
const remembers = account => {
  try {
    return sessionStorage.getItem(REMEMBERED) === account
  } catch {
    return false
  }
}
const remember = (account, isOn) => {
  try {
    if (isOn) sessionStorage.setItem(REMEMBERED, account)
    else sessionStorage.removeItem(REMEMBERED)
  } catch {
    // storage may be off
  }
}
window.addEventListener('local-data:cleared', () => remember('', false))

// A red Record button that can stand on any page:
//   <grampsjs-record-button .appState=${...} from="person:HANDLE">
// `from` names the item on the page. `label` replaces the word "Record".
// It takes no space unless the recordings service answers that it is on.
//
// Inside the personal Home it must not move what somebody already looks at. It
// keeps its place from the start if it was there before in this session.
// Otherwise it comes only while Home itself is still on its way, or with the
// next visit to Home, which `visit` counts.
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

        a.waits {
          visibility: hidden;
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
  }

  willUpdate(changed) {
    if (changed.has('visit') && this._answer !== undefined) {
      this._place(this._answer, false)
    }
    if (changed.has('appState')) this._ask()
  }

  get _home() {
    return this.closest('grampsjs-personal-home')
  }

  _place(on, holds) {
    this._on = on
    this._holds = holds
    this.hidden = !on && !holds
  }

  async _ask() {
    const {auth} = this.appState
    const account = auth?.claims?.sub
    if (account === this._account) return
    this._account = account
    this._answer = undefined
    const home = this._home
    const holds = Boolean(home && account && remembers(account))
    this._place(false, holds)
    const config = await recordingsConfig(auth)
    if (this._account !== account) return
    // This kind of phone may be paused while everything else works.
    const isOn = Boolean(config) && config.can_record !== false
    this._answer = isOn
    this._interviews = isOn && config.features?.interview === true
    if (home) remember(account, isOn)
    this._place(isOn && (!home || holds || home.isOnItsWay), holds)
    // Parts from an earlier visit go out from whatever page comes first.
    if (config) sharedUploader(auth).wake()
  }

  // A full page load, so that only the recorder's page handles the camera
  render() {
    if (!this._on && !this._holds) return nothing
    if (this.ways && this._interviews) return this._renderWays()
    const query = this.from ? `?from=${encodeURIComponent(this.from)}` : ''
    return html`<a
      class="button ${this._on ? '' : 'waits'}"
      rel="external"
      href=${this._on ? `/record${query}` : nothing}
    >
      <span class="dot" aria-hidden="true"></span>
      ${this._(this.label || 'Record')}
    </a>`
  }

  _renderWays() {
    const link = (words, query) => html`<a
      class="button"
      rel="external"
      href="/record${query}"
    >
      <span class="dot" aria-hidden="true"></span>
      ${this._(words)}
    </a>`
    const from = this.from ? `from=${encodeURIComponent(this.from)}` : ''
    return html`<div class="row">
      ${link('Tell a story', from && `?${from}`)}
      ${link('Interview someone', `?way=interview${from && `&${from}`}`)}
    </div>`
  }
}

customElements.define('grampsjs-record-button', GrampsjsRecordButton)
