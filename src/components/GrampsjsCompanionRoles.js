import {css, html, LitElement} from 'lit'
import {live} from 'lit/directives/live.js'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/select/outlined-select.js'
import '@material/web/select/select-option.js'
import '@material/web/textfield/outlined-text-field.js'

import {companionRequest} from '../companionApi.js'
import {
  companionAuthorName,
  companionErrorMessage,
  companionStyles,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'

class GrampsjsCompanionRoles extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      _accounts: {state: true},
      _candidates: {state: true},
      _search: {state: true},
      _memberId: {state: true},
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
          grid-template-columns: minmax(0, 1fr);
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
    this._candidates = null
    this._search = ''
    this._memberId = ''
    this._busy = false
    this._error = ''
  }

  render() {
    const members = this._matchingMembers()
    return html`
      <details @toggle=${this._toggle}>
        <summary>${this._('Manage review roles')}</summary>
        <form @submit=${this._grant}>
          <md-outlined-text-field
            label=${this._('Search members')}
            .value=${live(this._search)}
            ?disabled=${this._busy || !this._candidates?.length}
            @input=${this._searchMembers}
          ></md-outlined-text-field>
          <md-outlined-select
            label=${this._('Choose a member')}
            .value=${live(this._memberId)}
            ?disabled=${this._busy || !members.length}
            @change=${event => {
              this._memberId = event.target.value
            }}
          >
            <md-select-option value=""></md-select-option>
            ${repeat(
              members,
              member => member.id,
              member => html`<md-select-option value=${member.id}>
                <div slot="headline">${member.name}</div>
              </md-select-option>`
            )}
          </md-outlined-select>
          ${this._candidates && !members.length && !this._busy
            ? html`<p role="status">${this._('No matching members.')}</p>`
            : ''}
          <md-outlined-button
            type="submit"
            ?disabled=${this._busy || !this._memberId}
            >${this._('Make editor')}</md-outlined-button
          >
        </form>
        <ul>
          ${this._accounts.map(account => this._renderAccount(account))}
        </ul>
        ${this._error ? html`<p role="alert">${this._error}</p>` : ''}
      </details>
    `
  }

  _renderAccount(account) {
    const name = companionAuthorName(account, this._.bind(this))
    const id = account.user_id ?? account.id
    return html`
      <li>
        ${name}
        ${account.role === 3 && id
          ? html`
              <md-text-button
                aria-label=${this._('Remove editor role from %s', name)}
                ?disabled=${this._busy}
                @click=${() => this._remove(id)}
              >
                ${this._('Remove editor role')}
              </md-text-button>
            `
          : ''}
      </li>
    `
  }

  _matchingMembers() {
    const query = this._search.trim().toLocaleLowerCase()
    const translate = this._.bind(this)
    return (this._candidates ?? [])
      .map(candidate => ({
        id: String(candidate.id ?? candidate.user_id ?? ''),
        name: companionAuthorName(candidate, translate),
      }))
      .filter(
        member => member.id && member.name.toLocaleLowerCase().includes(query)
      )
  }

  _searchMembers(event) {
    this._search = event.target.value
    this._memberId = ''
  }

  _toggle(event) {
    if (event.target.open && !this._busy) this._save()
  }

  _grant(event) {
    event.preventDefault()
    const id = this._memberId
    if (this._busy || !this._matchingMembers().some(member => member.id === id))
      return
    this._save('/admins', {method: 'POST', body: {user_id: id}})
  }

  _remove(id) {
    if (!this._busy)
      this._save(`/admins/${encodeURIComponent(id)}`, {method: 'DELETE'})
  }

  async _save(path, options) {
    this._busy = true
    this._error = ''
    try {
      const {auth} = this.appState
      if (path) {
        await companionRequest(auth, path, options)
        if (options.method === 'POST') this._search = ''
      }
      this._memberId = ''
      this._candidates = null
      const [admins, candidates] = await Promise.allSettled([
        companionRequest(auth, '/admins'),
        companionRequest(auth, '/admins/candidates'),
      ])
      if (this.appState.auth !== auth) return
      if (admins.status === 'fulfilled')
        this._accounts = admins.value.accounts ?? []
      if (candidates.status === 'fulfilled') {
        this._candidates =
          candidates.value.candidates ?? candidates.value.accounts ?? []
      }
      if (admins.status === 'rejected') throw admins.reason
      if (candidates.status === 'rejected') throw candidates.reason
    } catch (error) {
      this._error = companionErrorMessage(error, this._.bind(this))
    } finally {
      this._busy = false
    }
  }
}

customElements.define('grampsjs-companion-roles', GrampsjsCompanionRoles)
