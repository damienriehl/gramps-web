/*
The bar on a relative's own page, in the week after they said who they are. It
welcomes them once, and it takes a wrong tap back.
*/

import {css, html, LitElement, nothing} from 'lit'
import '@material/web/button/text-button.js'

import {companionRequest} from '../companionApi.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

class GrampsjsOwnPageBar extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      claimId: {attribute: false},
      welcome: {type: String},
      _busy: {state: true},
      _error: {state: true},
    }
  }

  static get styles() {
    return css`
      section {
        box-sizing: border-box;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 4px 16px;
        padding: 10px 8px 10px 16px;
        border-block-end: 1px solid var(--md-sys-color-outline-variant);
        background: var(--grampsjs-panel-color);
        color: var(--md-sys-color-on-surface);
        line-height: 1.4;
      }

      p {
        margin: 0;
        overflow-wrap: anywhere;
      }

      p:focus {
        outline: none;
      }

      .welcome {
        font-size: 20px;
        font-weight: var(--grampsjs-font-weight-medium);
      }

      [role='alert'] {
        flex-basis: 100%;
        color: var(--md-sys-color-error);
      }

      md-text-button {
        --md-text-button-container-height: 44px;
      }

      @media print {
        :host {
          display: none;
        }
      }
    `
  }

  firstUpdated() {
    if (this.welcome) this.renderRoot.querySelector('p').focus()
  }

  render() {
    return html`<section aria-label=${this._('Your page')}>
      <p
        class=${this.welcome ? 'welcome' : ''}
        role=${this.welcome ? 'status' : nothing}
        tabindex="-1"
      >
        ${this.welcome
          ? this._("Welcome, %s! You're all set.", this.welcome)
          : this._('This is your page.')}
      </p>
      <md-text-button ?disabled=${this._busy} @click=${this._undo}
        >${this._("That's not me")}</md-text-button
      >
      ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}
    </section>`
  }

  async _undo() {
    if (this._busy) return
    this._busy = true
    this._error = ''
    try {
      await companionRequest(
        this.appState.auth,
        `/claims/${encodeURIComponent(this.claimId)}/withdraw`,
        {method: 'POST', body: {}}
      )
      if (this.isConnected) fireEvent(this, 'identity:undone')
    } catch {
      this._error = this._("That didn't work. Please try again.")
    } finally {
      this._busy = false
    }
  }
}

window.customElements.define('grampsjs-own-page-bar', GrampsjsOwnPageBar)
