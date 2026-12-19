import {css, html, LitElement} from 'lit'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/textfield/outlined-text-field.js'

import {companionRequest} from '../companionApi.js'
import {companionErrorMessage, companionStyles} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'

class GrampsjsCompanionRoles extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      _accounts: {state: true},
      _busy: {state: true},
      _error: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
        }
        summary {
          display: list-item;
          box-sizing: border-box;
          min-height: 44px;
          padding-block: 10px;
          cursor: pointer;
        }
        form {
          display: grid;
          gap: 8px;
        }
        ul {
          padding-inline-start: 20px;
          overflow-wrap: anywhere;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._accounts = []
    this._busy = false
    this._error = ''
  }

  render() {
    return html`
      <details @toggle=${this._toggle}>
        <summary>${this._('Manage review roles')}</summary>
        <form @submit=${this._grant}>
          <md-outlined-text-field
            label=${this._('Username')}
            required
          ></md-outlined-text-field>
          <md-outlined-button type="submit" ?disabled=${this._busy}
            >${this._('Make editor')}</md-outlined-button
          >
        </form>
        <ul>
          ${this._accounts.map(
            account => html`
              <li>
                ${account.username}
                ${account.role === 3
                  ? html`
                      <md-text-button
                        aria-label=${this._(
                          'Remove editor role from %s',
                          account.username
                        )}
                        ?disabled=${this._busy}
                        @click=${() => this._remove(account.username)}
                      >
                        ${this._('Remove editor role')}
                      </md-text-button>
                    `
                  : ''}
              </li>
            `
          )}
        </ul>
        ${this._error ? html`<p role="alert">${this._error}</p>` : ''}
      </details>
    `
  }

  _toggle(event) {
    if (event.target.open && !this._busy) this._save()
  }

  async _grant(event) {
    event.preventDefault()
    const field = event.currentTarget.querySelector('md-outlined-text-field')
    const username = field.value.trim()
    if (!username || this._busy) return
    if (await this._save('/admins', {method: 'POST', body: {username}})) {
      field.value = ''
    }
  }

  _remove(username) {
    if (!this._busy)
      this._save(`/admins/${encodeURIComponent(username)}`, {method: 'DELETE'})
  }

  async _save(path, options) {
    this._busy = true
    this._error = ''
    try {
      if (path) await companionRequest(this.appState.auth, path, options)
      const {accounts} = await companionRequest(this.appState.auth, '/admins')
      this._accounts = accounts
      return true
    } catch (error) {
      this._error = companionErrorMessage(error, this._.bind(this))
      return false
    } finally {
      this._busy = false
    }
  }
}

customElements.define('grampsjs-companion-roles', GrampsjsCompanionRoles)
