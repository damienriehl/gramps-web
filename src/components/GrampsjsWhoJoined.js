import {LitElement, css, html, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {CompanionError, companionRequest} from '../companionApi.js'
import {
  companionErrorMessage,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

const firstPage = 20

// The answer puts another button in the same place, such as "Remove" after
// "Let in". A shaky hand taps twice, so every button rests for this long.
const QUIET = 1500

const ways = {
  invitation: 'Came by personal invitation',
  auto: 'Came by the family link',
  roster: 'Came by the family link; we already knew the email address',
  admin: 'Confirmed by an admin',
  held: 'Came by the family link; an instant check stopped them',
  waiting: 'Came by the family link and is waiting',
}

// Why the server stopped somebody. A newer companion can know more reasons.
const reasons = {
  paused: 'The link was paused.',
  throwaway_mail: 'The email address is a throwaway one.',
  no_real_name: 'They typed no full name.',
  removed_before: 'An account with this email address was removed before.',
  second_account: 'Another account already uses this email address.',
  network_hour: 'Many people joined from the same network within an hour.',
  network_day: 'Many people joined from the same network within a day.',
  rush: 'Many people joined within an hour.',
  window_full: 'More people joined than we expected.',
}

const verdicts = {
  ok: 'Looked fine to %s',
  admit: 'Let in by %s',
  ask: '%s asked how they are related',
  hold: 'Held for an admin by %s',
  remove: 'Removed by %s',
  undo: 'Brought back by %s',
}

const actions = {remove: 'Remove', undo: 'Undo', admit: 'Let in'}

// Shows who joined and what became of it. It asks nothing of the admins.
class GrampsjsWhoJoined extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      _people: {state: true},
      _all: {state: true},
      _busy: {state: true},
      _quiet: {state: true},
      _error: {state: true},
      _said: {state: true},
      _missing: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
        }

        section {
          margin-block-end: 24px;
          padding: 8px 20px;
          border: 1px solid var(--companion-border);
          border-radius: 6px;
          overflow-wrap: anywhere;
        }

        summary {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px 12px;
          min-height: 44px;
          cursor: pointer;
          list-style: none;
        }

        summary::-webkit-details-marker {
          display: none;
        }

        summary::before {
          content: '';
          width: 8px;
          height: 8px;
          margin-inline-end: 4px;
          border: solid currentColor;
          border-width: 0 2px 2px 0;
          transform: rotate(-45deg);
        }

        details[open] summary::before {
          transform: rotate(45deg);
        }

        summary:focus-visible {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        h2 {
          margin: 0;
          font-size: 1.25rem;
          line-height: 1.3;
        }

        p {
          margin: 0;
          max-width: 65ch;
          line-height: 1.5;
        }

        .muted {
          color: var(--companion-muted);
        }

        ul {
          margin: 12px 0;
          padding: 0;
          list-style: none;
        }

        li {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          gap: 4px 16px;
          align-items: center;
          padding-block: 12px;
          border-block-start: 1px solid var(--companion-border);
        }

        li .more {
          grid-column: 1 / -1;
        }

        li[data-access='false'] strong {
          text-decoration: line-through;
        }

        strong {
          font-weight: 600;
        }

        [role='alert'] {
          color: var(--md-sys-color-error);
        }
      `,
    ]
  }

  constructor() {
    super()
    this._reset()
  }

  disconnectedCallback() {
    this._endQuiet()
    super.disconnectedCallback()
  }

  _reset() {
    this._endQuiet()
    this._people = null
    this._all = false
    this._busy = ''
    this._error = ''
    this._said = ''
    this._missing = false
  }

  get _allowed() {
    return Boolean(this.appState?.permissions?.canEdit)
  }

  willUpdate() {
    const auth = this._allowed ? this.appState.auth : null
    if (auth !== this._auth) {
      this._auth = auth
      this._reset()
    }
  }

  // Every answer is the whole list, so it always shows the present state.
  async _send(path = '', method = 'GET') {
    const {_auth: auth} = this
    if (this._busy) return false
    this._busy = path || 'list'
    this._error = ''
    this._said = ''
    try {
      const {people} = await companionRequest(auth, `/joins${path}`, {method})
      if (this._auth !== auth) return false
      if (!Array.isArray(people)) throw new CompanionError(503)
      this._people = people
      return true
    } catch (error) {
      if (this._auth !== auth) return false
      // An older companion has no such list.
      if (method === 'GET' && error.status === 404) this._missing = true
      else {
        this._error = companionErrorMessage(error, this._.bind(this))
        focusCompanionMessage(this, '#joins-error')
      }
      return false
    } finally {
      if (this._auth === auth) this._busy = ''
    }
  }

  _endQuiet() {
    clearTimeout(this._quietTimer)
    this._quiet = false
  }

  // One tap, no question first. A later tap undoes it.
  async _act(person, action) {
    if (this._busy || this._quiet) return
    const path = `/${encodeURIComponent(person.id)}/${action}`
    if (!(await this._send(path, 'POST'))) return
    this._quiet = true
    this._quietTimer = setTimeout(() => this._wake(person.id), QUIET)
    const now = this._people.find(({id}) => id === person.id)
    const name = person.name || this._('Unknown')
    this._said = now?.access
      ? this._('%s can open the tree.', name)
      : this._("%s can't open the tree.", name)
    fireEvent(this, 'family-link:queue-changed')
  }

  // A button that rests can't hold the focus. Give it back, unless it moved on.
  async _wake(id) {
    this._endQuiet()
    await this.updateComplete
    if (![null, document.body].includes(document.activeElement)) return
    this.renderRoot
      .querySelector(`[data-join="${CSS.escape(id)}"] [data-action]`)
      ?.focus()
  }

  render() {
    if (!this._allowed || this._missing) return nothing
    const people = this._people ?? []
    const shown = this._all ? people : people.slice(0, firstPage)
    return html`<section
      aria-label=${this._('Who joined')}
      aria-busy=${Boolean(this._busy)}
    >
      <details
        @toggle=${event => {
          if (event.target.open) this._send()
        }}
      >
        <summary><h2>${this._('Who joined')}</h2></summary>
        <p class="muted">
          ${this._(
            'You never have to do anything here. You can undo a removal.'
          )}
        </p>
        <p role="status">
          ${this._people
            ? this._said || (people.length ? nothing : this._('Nobody yet.'))
            : this._busy
            ? this._('Loading...')
            : nothing}
        </p>
        ${this._error
          ? html`<p id="joins-error" role="alert" tabindex="-1">
                ${this._error}
              </p>
              <md-text-button
                id="refresh"
                ?disabled=${Boolean(this._busy)}
                @click=${() => this._send()}
                >${this._('Refresh')}</md-text-button
              >`
          : nothing}
        ${shown.length
          ? html`<ul>
              ${repeat(
                shown,
                person => person.id,
                person => this._renderPerson(person)
              )}
            </ul>`
          : nothing}
        ${people.length > shown.length
          ? html`<md-text-button
              id="all"
              @click=${() => {
                this._all = true
              }}
              >${this._('Show all %s', people.length)}</md-text-button
            >`
          : nothing}
      </details>
    </section>`
  }

  _time(at) {
    const date = new Date(at)
    return Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleString(this.appState.i18n?.lang || 'en', {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })
  }

  // Names and reasons come from people. Lit shows them as text.
  _renderPerson(person) {
    const {
      id,
      at,
      access,
      name,
      how,
      person: chosen,
      held_for: heldFor = [],
      history = [],
      actions: offered = [],
    } = person
    return html`<li data-join=${id} data-access=${String(access)}>
      <p>
        <strong>${name || this._('Unknown')}</strong>
        ${access ? nothing : html`· ${this._('No access')}`}
      </p>
      <div>
        ${offered
          .filter(action => actions[action])
          .map(
            action => html`<md-outlined-button
              data-action=${action}
              aria-label="${this._(actions[action])}: ${name ||
              this._('Unknown')}"
              ?disabled=${Boolean(this._busy) || this._quiet}
              @click=${() => this._act(person, action)}
              >${this._(actions[action])}</md-outlined-button
            >`
          )}
      </div>
      <div class="more">
        <p class="muted">${this._time(at)}</p>
        <p class="muted">${this._(ways[how] ?? ways.waiting)}</p>
        ${chosen
          ? html`<p>
              ${this._('In the tree:')}
              ${[chosen.name, chosen.years].filter(Boolean).join(', ')}
            </p>`
          : access
          ? html`<p>${this._("Hasn't said yet who they are in the tree.")}</p>`
          : nothing}
        ${heldFor
          .filter(reason => reasons[reason])
          .map(reason => html`<p>${this._(reasons[reason])}</p>`)}
        ${history
          .filter(({verdict}) => verdicts[verdict])
          .map(
            ({verdict, by, at: when, reason}) => html`<p
              data-verdict=${verdict}
            >
              ${this._(
                verdicts[verdict],
                by === 'claude' ? 'Claude' : by || this._('an admin')
              )},
              ${this._time(when)}${reason ? html`: ${reason}` : nothing}
            </p>`
          )}
      </div>
    </li>`
  }
}

customElements.define('grampsjs-who-joined', GrampsjsWhoJoined)
