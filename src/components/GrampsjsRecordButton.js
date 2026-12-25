import {css, html, LitElement, nothing} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {recordingsConfig} from '../recordings/api.js'
import {recordingStyles} from '../recordings/styles.js'
import {sharedUploader} from '../recordings/uploader.js'

// A red Record button that can stand on any page:
//   <grampsjs-record-button .appState=${...} from="person:HANDLE">
// `from` names the item on the page. `label` replaces the word "Record".
// It takes no space unless the recordings service answers that it is on.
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
      `,
    ]
  }

  static get properties() {
    return {
      from: {type: String},
      label: {type: String},
      _on: {state: true},
    }
  }

  constructor() {
    super()
    this.from = ''
    this.label = ''
    this._on = false
    this.hidden = true
  }

  willUpdate(changed) {
    if (changed.has('appState')) this._ask()
  }

  async _ask() {
    const {auth} = this.appState
    const account = auth?.claims?.sub
    if (account === this._account) return
    this._account = account
    const config = await recordingsConfig(auth)
    if (this._account !== account) return
    // This kind of phone may be paused while everything else works.
    this._on = Boolean(config) && config.can_record !== false
    this.hidden = !this._on
    // Parts from an earlier visit go out from whatever page comes first.
    if (config) sharedUploader(auth).wake()
  }

  // A full page load, so that only the recorder's page handles the camera
  render() {
    if (!this._on) return nothing
    const query = this.from ? `?from=${encodeURIComponent(this.from)}` : ''
    return html`<a class="button" rel="external" href="/record${query}">
      <span class="dot" aria-hidden="true"></span>
      ${this._(this.label || 'Record')}
    </a>`
  }
}

customElements.define('grampsjs-record-button', GrampsjsRecordButton)
