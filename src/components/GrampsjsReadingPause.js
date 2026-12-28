import {css, html, LitElement, nothing} from 'lit'
import {activityStyles} from '../activity.js'
import {announceReadingBlock, readingStatusPath} from '../api.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {isTransferring} from '../recordings/busy.js'
import {fireEvent, intlLocale} from '../util.js'

class GrampsjsReadingPause extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      block: {attribute: false},
      _beside: {state: true},
      _ready: {state: true},
      _until: {state: true},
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
        button[aria-disabled='true'] {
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

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('recording:transfer', this._transfer)
  }

  _transfer = () => {
    this._beside = this._paused && isTransferring()
  }

  willUpdate(changed) {
    if (changed.has('block')) {
      clearTimeout(this._timer)
      this._checking = false
      this._resuming = false
      this._failed = false
      this._ready = this._paused
      this._transfer()
      this._until = this.block?.until
      const sameBreak =
        changed.get('block')?.code === 'member_break' &&
        this.block?.code === 'member_break'
      if (!sameBreak) this._checks = 0
      if (this.block && !this._paused) {
        if (this._checks >= 2) {
          this._ready = true
          this._failed = true
        } else if (this._until) this._schedule()
        else this._check(true)
      }
    }
    if (!this._paused || this._beside) this._close()
  }

  _schedule() {
    this._ready = false
    this._timer = setTimeout(() => {
      this._ready = true
      this._checks += 1
      this._check()
    }, Math.max(0, this._until - Date.now()))
  }

  updated() {
    const dialog = this.renderRoot.querySelector('dialog')
    if (dialog && !dialog.open && !this._resuming) {
      let focused = document.activeElement
      while (focused?.shadowRoot?.activeElement)
        focused = focused.shadowRoot.activeElement
      this._focused = focused
      dialog.showModal()
    }
  }

  _close() {
    const dialog = this.renderRoot?.querySelector('dialog')
    if (!dialog?.open) return
    dialog.close()
    if (this._focused?.isConnected) this._focused.focus()
    this._focused = null
  }

  disconnectedCallback() {
    clearTimeout(this._timer)
    window.removeEventListener('recording:transfer', this._transfer)
    this._close()
    super.disconnectedCallback()
  }

  async _check(initial = false) {
    if ((!initial && !this._ready) || this._checking) return
    const {block, appState} = this
    this._checking = true
    this._failed = false
    const {data} = await appState
      .apiGet(readingStatusPath, {background: true})
      .catch(() => ({}))
    if (this.block !== block || !this.isConnected) return
    this._checking = false
    this._ready = true
    if (data?.mode === 'off' || ['open', 'free'].includes(data?.state)) {
      this._resuming = true
      this._close()
      fireEvent(this, 'reading:resume', {block})
    } else if (!this._paused && ['paused', 'closed'].includes(data?.state)) {
      announceReadingBlock(appState.auth, {code: 'member_paused'})
    } else if (
      !this._paused &&
      data?.state === 'break' &&
      this._checks < 2 &&
      Number.isFinite(data.until) &&
      data.until * 1000 > Date.now()
    ) {
      this._until = data.until * 1000
      block.until = this._until
      this._schedule()
    } else {
      this._failed = true
    }
  }

  _message() {
    if (this._paused)
      return this._(
        'Your account is paused because it read far more than usual. A family admin will look at it soon. Nothing is lost. If you need the site sooner, please contact a family admin.'
      )
    if (!this._until) return this._('Please take a short break.')
    const time = new Date(this._until).toLocaleTimeString(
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
          aria-disabled=${!this._ready || this._checking}
          @click=${() => this._check()}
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
