import {css, html, LitElement, nothing} from 'lit'
import {activityStyles} from '../activity.js'
import {readingDeadlinePath, readingStatusPath} from '../api.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {isRecordingBusy, whenRecordingIsOver} from '../recordings/busy.js'
import {fireEvent, intlLocale} from '../util.js'

class GrampsjsReadingPause extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      block: {attribute: false},
      _beside: {state: true},
      _ready: {state: true},
      _checking: {state: true},
      _failed: {state: true},
    }
  }

  static get styles() {
    return [
      ...activityStyles,
      css`
        dialog {
          box-sizing: border-box;
          width: 100%;
          height: 100%;
          max-width: none;
          max-height: none;
          border: 0;
          padding: 0;
          color: var(--md-sys-color-on-surface);
          background: var(--md-sys-color-surface);
        }
        dialog[open] {
          display: grid;
          align-items: center;
        }
        article {
          width: min(32rem, 100% - 48px);
          margin: 40px auto;
        }
        h1 {
          font-size: 1.625rem;
          line-height: 1.3;
          margin: 0 0 16px;
        }
        section {
          padding: 8px 20px;
          background: var(--md-sys-color-surface);
          border-block-end: 1px solid var(--md-sys-color-outline-variant);
        }
        :host {
          position: relative;
          z-index: 1;
        }
        .actions {
          display: flex;
          gap: 4px 20px;
          flex-wrap: wrap;
          align-items: center;
          margin-top: 12px;
        }
        button {
          padding: 0 12px;
          border: 1px solid currentColor;
          border-radius: 6px;
          font-weight: 600;
        }
        button:disabled {
          cursor: default;
          color: var(--companion-muted);
        }
        .signout {
          border: 0;
          padding: 0;
        }
      `,
    ]
  }

  get _paused() {
    return this.block?.code === 'member_paused'
  }

  willUpdate(changed) {
    if (!changed.has('block')) return
    clearTimeout(this._timer)
    this._checking = false
    this._failed = false
    const {block} = this
    if (!block) return
    this._ready = this._paused
    this._beside = this._paused && isRecordingBusy()
    if (this._beside) {
      whenRecordingIsOver(() => {
        if (this.block === block) this._beside = false
      })
    }
    if (block.until) {
      this._timer = setTimeout(() => {
        this._ready = true
        this._check()
      }, Math.max(0, block.until - Date.now()))
    } else if (!this._paused) {
      this._findDeadline(block)
    }
  }

  // A companion or recording read can encounter an existing break without
  // its remaining seconds. Only the API knows the deadline. Its metadata
  // check with surnames goes through the guard, unlike startup metadata.
  async _findDeadline(block) {
    const result = await this.appState
      .apiGet(readingDeadlinePath, {background: true})
      .catch(() => ({}))
    if (!this.isConnected || this.block !== block) return
    if (result.data) fireEvent(this, 'reading:resume', {block})
    else if (this.appState.auth.readingBlock === block) this._ready = true
  }

  updated() {
    const dialog = this.renderRoot.querySelector('dialog')
    if (dialog && !dialog.open) dialog.showModal()
  }

  disconnectedCallback() {
    clearTimeout(this._timer)
    super.disconnectedCallback()
  }

  async _check() {
    if (!this._ready || this._checking) return
    const {block, appState} = this
    this._checking = true
    this._failed = false
    const {data} = await appState
      .apiGet(readingStatusPath, {background: true})
      .catch(() => ({}))
    if (this.block !== block || !this.isConnected) return
    this._checking = false
    if (data?.mode === 'off' || ['open', 'free'].includes(data?.state)) {
      fireEvent(this, 'reading:resume', {block})
    } else if (!this._paused && ['paused', 'closed'].includes(data?.state)) {
      this._findDeadline(block)
    } else {
      this._failed = true
    }
  }

  _message() {
    if (this._paused) return this._(this.block.message)
    if (!this.block.until) return this._('Please take a short break.')
    const time = new Date(this.block.until).toLocaleTimeString(
      intlLocale(this.appState.i18n?.lang),
      {hour: 'numeric', minute: '2-digit', second: '2-digit'}
    )
    return this._('Please take a short break. You can read again at %s.', time)
  }

  render() {
    if (!this.block) return nothing
    const content = html`
      <p role="status">${this._message()}</p>
      <div class="actions">
        <button
          type="button"
          ?disabled=${!this._ready || this._checking}
          @click=${this._check}
        >
          ${this._('Try again')}
        </button>
        ${this._paused
          ? html`
              <a href="/help" target="_blank" rel="noopener"
                >${this._('Ask for help')}</a
              >
              <a href="/privacy" target="_blank" rel="noopener"
                >${this._('Privacy policy')}</a
              >
              ${this._beside
                ? nothing
                : html`<button
                    class="signout"
                    type="button"
                    @click=${() => this.appState.signout()}
                  >
                    ${this._('Log out')}
                  </button>`}
            `
          : nothing}
      </div>
      <p role="status">
        ${this._failed ? this._('Please try again later.') : nothing}
      </p>
    `
    return this._paused && !this._beside
      ? html`<dialog
          aria-labelledby="heading"
          @cancel=${event => event.preventDefault()}
        >
          <article>
            <h1 id="heading">${this._('Your account is paused')}</h1>
            ${content}
          </article>
        </dialog>`
      : html`<section>${content}</section>`
  }
}

customElements.define('grampsjs-reading-pause', GrampsjsReadingPause)
