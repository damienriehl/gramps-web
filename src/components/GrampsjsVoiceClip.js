import {css, html, LitElement} from 'lit'
import {mdiPause, mdiPlay} from '@mdi/js'

import {getMediaUrl} from '../api.js'
import {sharedStyles} from '../SharedStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import './GrampsjsIcon.js'

const IDLE = 'idle'
const LOADING = 'loading'
const PLAYING = 'playing'
const FAILED = 'failed'

// Only one voice speaks at a time.
let speaking = null

const minutes = seconds =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(
    2,
    '0'
  )}`

// One button that plays a short recording: whose voice it is and how long it
// takes. Nothing loads before the first click.
class GrampsjsVoiceClip extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: block;
          margin: 10px 0;
        }

        button {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          min-height: 48px;
          padding: 4px 20px 4px 6px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 24px;
          background: none;
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 16px;
          font-weight: 500;
          line-height: 1.25;
          text-align: start;
          cursor: pointer;
        }

        button:hover {
          background: var(--md-sys-color-surface-container-high);
        }

        button:focus-visible {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .round {
          flex: none;
          display: grid;
          place-items: center;
          width: 38px;
          height: 38px;
          border-radius: 50%;
          background: var(--md-sys-color-primary);
        }

        .length {
          font-variant-numeric: tabular-nums;
          font-weight: 400;
          color: var(--md-sys-color-on-surface-variant);
        }

        p {
          margin: 6px 0 0;
          font-size: 14px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      handle: {type: String},
      speaker: {type: String},
      // the length in seconds, or 0 if nobody wrote it down
      seconds: {type: Number},
      _state: {state: true},
      _position: {state: true},
    }
  }

  constructor() {
    super()
    this.handle = ''
    this.speaker = ''
    this.seconds = 0
    this._state = IDLE
    this._position = 0
    this._audio = null
  }

  disconnectedCallback() {
    this._stop()
    super.disconnectedCallback()
  }

  // A page that is no longer open stays in the document but takes no space.
  firstUpdated() {
    this._observer = new IntersectionObserver(() => {
      if (!this.getClientRects().length) this._pause()
    })
    this._observer.observe(this)
  }

  willUpdate(changed) {
    if (changed.has('handle')) this._stop()
  }

  render() {
    const playing = this._state === PLAYING
    const length = this._audio?.duration || this.seconds
    const label = this.speaker
      ? this._('Hear %s', this.speaker)
      : this._('Hear the recording')
    return html`
      <button
        aria-label="${playing ? this._('Pause') : label}"
        aria-busy="${this._state === LOADING}"
        @click="${this._toggle}"
      >
        <span class="round"
          ><grampsjs-icon
            path="${playing ? mdiPause : mdiPlay}"
            color="var(--md-sys-color-on-primary)"
            aria-hidden="true"
          ></grampsjs-icon
        ></span>
        <span
          >${label}
          ${Number.isFinite(length) && length > 0
            ? html`<span class="length"
                >${playing || this._position
                  ? `${minutes(this._position)} / `
                  : ''}${minutes(length)}</span
              >`
            : ''}</span
        >
      </button>
      <p role="status" ?hidden="${![LOADING, FAILED].includes(this._state)}">
        ${this._state === LOADING ? this._('Loading...') : ''}
        ${this._state === FAILED
          ? this._('This recording could not be played.')
          : ''}
      </p>
    `
  }

  _toggle() {
    if (this._state === PLAYING || this._state === LOADING) this._pause()
    else this._play()
  }

  // The first play() has to come right after the click, or Safari refuses it.
  _play() {
    if (speaking !== this) speaking?._pause()
    speaking = this
    if (!this._audio) this._open()
    this._state = LOADING
    this._start(this._audio)
  }

  _open() {
    const audio = new Audio()
    audio.preload = 'auto'
    audio.src = getMediaUrl(this.handle)
    // Events of a recording that was dropped meanwhile say nothing any more.
    const on = (name, listener) =>
      audio.addEventListener(name, () => {
        if (this._audio === audio) listener()
      })
    on('playing', () => {
      this._state = PLAYING
    })
    on('waiting', () => {
      if (!audio.paused) this._state = LOADING
    })
    on('timeupdate', () => {
      this._position = audio.currentTime
    })
    on('pause', () => {
      if (this._state !== FAILED) this._state = IDLE
    })
    on('ended', () => {
      this._position = 0
      this._state = IDLE
    })
    on('error', () => this._recover(audio))
    this._audio = audio
  }

  async _start(audio) {
    try {
      await audio.play()
    } catch (error) {
      // AbortError is a pause during loading, and an error event reports a file
      // that cannot be played.
      if (this._audio === audio && error?.name === 'NotAllowedError') {
        this._state = IDLE
      }
    }
  }

  // The address holds an access token, which may have run out since the page
  // was drawn. So one failure gets a second try with a new token.
  async _recover(audio) {
    const wanted = this._state !== IDLE
    if (!this._retried) {
      this._retried = true
      await this.appState.auth?.getValidAccessToken?.(true).catch(() => null)
      if (this._audio !== audio) return
      this._audio = null
      if (wanted) this._play()
      return
    }
    this._retried = false
    this._audio = null
    this._state = FAILED
  }

  _pause() {
    this._audio?.pause()
    if (this._state !== FAILED) this._state = IDLE
  }

  // Lets go of the recording, also while it still loads.
  _stop() {
    const audio = this._audio
    this._audio = null
    if (speaking === this) speaking = null
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    this._retried = false
    this._position = 0
    this._state = IDLE
  }
}

window.customElements.define('grampsjs-voice-clip', GrampsjsVoiceClip)
