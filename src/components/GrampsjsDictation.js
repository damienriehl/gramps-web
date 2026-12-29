import {css, html, LitElement, nothing} from 'lit'
import {mdiMicrophone} from '@mdi/js'

import {
  canShowFamilyPicture,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {
  dictationMimeType,
  recordDictation,
  transcribeDictation,
} from '../dictation.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import './GrampsjsIcon.js'

const privacy =
  "When you speak instead of typing, Damien's home computer turns your words into text. The sound is never stored and is gone within a minute."
const messages = {
  starting: 'Waiting for the microphone…',
  recording: 'Listening for up to 20 seconds…',
  working: 'Turning your words into text…',
  ready: 'Check the words before saving.',
  empty: 'No words came through. Try speaking again or keep typing.',
  refused: 'The microphone couldn’t be opened. You can keep typing.',
  offline:
    'The home computer couldn’t turn your words into text. You can keep typing.',
}

class GrampsjsDictation extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      disabled: {type: Boolean},
      _stage: {state: true},
      _text: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
          overflow-wrap: anywhere;
        }
        p {
          margin: 4px 0;
        }
        .controls {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }
      `,
    ]
  }

  get _enabled() {
    return (
      canShowFamilyPicture(this.appState) &&
      this.appState.companionFeatures?.speaking === true &&
      Boolean(dictationMimeType())
    )
  }

  willUpdate(changed) {
    if (
      !this._enabled ||
      this.disabled ||
      (changed.has('appState') &&
        changed.get('appState')?.auth !== this.appState.auth)
    )
      this._cancel()
  }

  disconnectedCallback() {
    this._cancel()
    super.disconnectedCallback()
  }

  _cancel() {
    this._dictation?.abort()
    this._dictation = null
    this._stage = null
    this._text = ''
  }

  async _start() {
    if (!this._enabled || this.disabled || this._dictation) return
    const controller = new AbortController()
    const {signal} = controller
    this._dictation = controller
    this._text = ''
    this._stage = 'starting'
    const {auth} = this.appState
    const session = auth.session
    const current = () =>
      this.isConnected &&
      this._dictation === controller &&
      auth === this.appState.auth &&
      session === auth.session &&
      this._enabled
    fireEvent(this, 'companion:dictation-start')
    try {
      const clip = await recordDictation(signal, stop => {
        if (!current()) return controller.abort()
        this._stop = stop
        this._stage = 'recording'
        focusCompanionMessage(this, '#stop-speaking')
      })
      if (!current()) return
      this._stop = null
      this._stage = 'working'
      const text = await transcribeDictation(auth, clip, signal)
      if (!current()) return
      this._stage = text ? 'ready' : 'empty'
      if (text) {
        this._text = text
        fireEvent(this, 'companion:dictated', {text})
      }
    } catch {
      if (current())
        this._stage = this._stage === 'working' ? 'offline' : 'refused'
    } finally {
      if (this._dictation === controller) {
        this._dictation = null
        this._stop = null
      }
    }
  }

  render() {
    if (!this._enabled) return nothing
    const recording = this._stage === 'recording'
    const busy = ['starting', 'recording', 'working'].includes(this._stage)
    return html`
      <div class="controls">
        ${recording
          ? html`<md-outlined-button
              id="stop-speaking"
              type="button"
              @click=${() => this._stop?.()}
              >${this._('Stop listening')}</md-outlined-button
            >`
          : html`<md-outlined-button
              id="speak"
              type="button"
              aria-describedby="dictation-privacy"
              ?disabled=${busy || this.disabled}
              @click=${this._start}
            >
              <grampsjs-icon
                path=${mdiMicrophone}
                slot="icon"
                aria-hidden="true"
              ></grampsjs-icon>
              ${this._('Speak instead of typing')}
            </md-outlined-button>`}
        ${busy
          ? html`<md-text-button
              type="button"
              @click=${() => {
                this._cancel()
                focusCompanionMessage(this, '#speak')
              }}
              >${this._('Cancel')}</md-text-button
            >`
          : nothing}
      </div>
      <p id="dictation-privacy">${this._(privacy)}</p>
      ${this._stage
        ? html`<p role="status">${this._(messages[this._stage])}</p>`
        : nothing}
      ${this._text
        ? html`<p>${this._('We heard: %s', this._text)}</p>`
        : nothing}
    `
  }
}

customElements.define('grampsjs-dictation', GrampsjsDictation)
