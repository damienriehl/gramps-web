import {css, html, LitElement, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import {activityDate, activityStyles} from '../activity.js'
import {companionRequest} from '../companionApi.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

const choices = {
  open: ['Open again', 'The usual limits apply now.'],
  free: [
    'Open and allow heavy reading for 7 days',
    'The usual limits return after 7 days.',
  ],
  closed: ['Keep closed', 'Only an admin can open it again.'],
}
const amounts = {
  records: 'About %s records',
  chart: 'About %s entries in lists and charts',
  images: 'About %s pictures',
  originals: 'About %s original files',
}
const windows = {
  burst: '%s in 10 minutes',
  hour: '%s in an hour',
  day: '%s in a day',
}

const waiting = account =>
  account.state === 'paused' && !account.decision?.pending

class GrampsjsPausedAccounts extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      accounts: {attribute: false},
      admins: {attribute: false},
      _busy: {state: true},
      _messages: {state: true},
    }
  }

  static get styles() {
    return [
      ...activityStyles,
      css`
        :host {
          margin-block: 16px 24px;
          container-type: inline-size;
        }
        h3 {
          margin-block: 16px 4px;
        }
        article {
          border-block-start: 1px solid var(--companion-border);
          padding-block: 16px;
        }
        .actions {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 12px;
          margin-top: 12px;
        }
        button {
          width: 100%;
          border: 1px solid var(--companion-border);
          padding: 8px 12px;
          border-radius: 6px;
          font-weight: 600;
        }
        button:hover,
        button[aria-pressed='true'] {
          border-color: var(--companion-accent);
          background: var(--companion-surface);
        }
        .effect {
          margin-top: 4px;
          font-size: 0.9375rem;
        }
        .past {
          font-size: 0.9375rem;
        }
        .past button {
          font-weight: 500;
        }
        .result:not(:empty) {
          margin-top: 12px;
          font-weight: 600;
        }
        li {
          padding-block: 4px;
        }
        @container (max-width: 46rem) {
          .actions {
            grid-template-columns: 1fr;
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this.accounts = []
    this.admins = {}
    this._busy = new Set()
    this._messages = {}
  }

  _time(seconds) {
    return activityDate(this.appState, seconds * 1000, true)
  }

  _amount({amount, kind, window}) {
    if (amount == null || !amounts[kind] || !windows[window])
      return this._('The amount is no longer known.')
    return this._(windows[window], this._(amounts[kind], amount))
  }

  _decision({decision, state}) {
    if (!decision) return nothing
    const {by, at, pending} = decision
    const admin = this.admins[by] ?? this._('An admin')
    const choice = this._(choices[decision.state][0])
    return html`
      <p>${this._('%s chose “%s” on %s.', admin, choice, this._time(at))}</p>
      ${pending
        ? html`<p role="status">${this._("We'll keep trying.")}</p>`
        : nothing}
      ${state === 'free' && !pending
        ? html`<p>
            ${this._(
              'The usual limits return on %s.',
              this._time(decision.until)
            )}
          </p>`
        : nothing}
    `
  }

  async _decide(account, state) {
    const {user_id: id, version} = account
    if (this._busy.has(id)) return
    this._busy = new Set(this._busy).add(id)
    const {auth} = this.appState
    const focused = this.renderRoot.activeElement
    let latest
    let message = ''
    try {
      const answer = await companionRequest(auth, '/activity/reading', {
        method: 'POST',
        body: {user_id: id, version, state},
      })
      latest = answer.account
      message = latest.decision?.pending ? '' : this._('Decision saved.')
    } catch (error) {
      if (error.status === 409 && error.account) {
        latest = error.account
        message = this._('Somebody else decided first.')
      } else if (
        error.code === 'reading_disabled' ||
        error.code === 'account_unavailable'
      ) {
        fireEvent(this, 'reading:refresh')
        message = this._('This account is no longer on the list.')
      } else {
        message = this._("We couldn't save this decision. Try again.")
      }
    }
    if (!this.isConnected || this.appState.auth !== auth) return
    this._busy.delete(id)
    this._messages = {...this._messages, [id]: message}
    if (!latest) return
    const restore = focused && this.renderRoot.activeElement === focused
    this.accounts = this.accounts.map(row =>
      row.user_id === id ? latest : row
    )
    fireEvent(this, 'reading:decided', {accounts: this.accounts})
    await this.updateComplete
    if (restore && !this.renderRoot.activeElement) focused.focus()
  }

  _renderAccount(account) {
    const {name, since, user_id: id, decision} = account
    const busy = this._busy.has(id)
    return html`
      <article class=${waiting(account) ? '' : 'past'} aria-label=${name}>
        <h3>${name}</h3>
        ${waiting(account)
          ? html`
              <p>
                ${since
                  ? this._('Paused since %s', this._time(since))
                  : this._('Paused')}
              </p>
              <p>${this._amount(account)}</p>
            `
          : this._decision(account)}
        <div class="actions">
          ${Object.entries(choices).map(
            ([key, [label, effect]]) => html`
              <div>
                <button
                  type="button"
                  aria-disabled=${busy}
                  aria-pressed=${decision?.state === key && !waiting(account)}
                  @click=${() => this._decide(account, key)}
                >
                  ${this._(label)}
                </button>
                <p class="effect muted">${this._(effect)}</p>
              </div>
            `
          )}
        </div>
        <p class="result" role="status">
          ${busy ? this._('Saving…') : this._messages[id]}
        </p>
      </article>
    `
  }

  render() {
    const paused = this.accounts.filter(waiting)
    const decided = this.accounts.filter(row => row.decision && !waiting(row))
    const breaks = this.accounts.filter(row => row.last_break)
    const rows = [...paused, ...decided]
    return html`
      ${paused.length
        ? html`<p class="muted">
            ${this._('Nobody knows which pages were read.')}
          </p>`
        : nothing}
      ${repeat(
        rows,
        row => row.user_id,
        row => html`
          ${row === decided[0]
            ? html`<h3>${this._('Earlier decisions')}</h3>`
            : nothing}
          ${this._renderAccount(row)}
        `
      )}
      ${breaks.length
        ? html`
            <h3>${this._('Recent breaks')}</h3>
            <ul class="muted">
              ${breaks.map(
                row =>
                  html`<li>
                    ${this._(
                      '%s had a break ending at %s.',
                      row.name,
                      this._time(row.last_break)
                    )}
                  </li>`
              )}
            </ul>
          `
        : nothing}
    `
  }
}

customElements.define('grampsjs-paused-accounts', GrampsjsPausedAccounts)
