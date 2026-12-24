import {LitElement, css, html, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/filled-button.js'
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

const totals = {
  today: 'Joined today',
  waiting: 'Waiting',
  confirmed: 'Confirmed',
  total: 'Total',
}

const headings = {
  open: 'The family link is open',
  paused: 'The family link is paused',
  closed: 'The family link is closed',
}

// What each action asks first. The button repeats the action's own name.
const actions = {
  pause: {
    label: 'Pause the link',
    question:
      'No new sign-ups until you resume it. People who already have their sign-up email can still finish, and everybody with an account can sign in.',
  },
  resume: {
    label: 'Resume the link',
    question: 'New people can join with the link again.',
  },
  rotate: {
    label: 'Make a new link',
    question:
      'The old link stops working right away, and so do sign-up emails that nobody has used yet. You then have to post the new link.',
  },
  suspend: {
    label: 'Suspend this visitor',
    question:
      'They lose access within a few minutes and go to the review list. You can still confirm them later.',
  },
}

// Watches the link that brings relatives in. For reviewers only.
class GrampsjsFamilyLink extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      _card: {state: true},
      _asking: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _link: {state: true},
      _copied: {state: true},
      _unfolded: {state: true},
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

        details[open] {
          padding-block-end: 12px;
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

        dl {
          display: flex;
          flex-wrap: wrap;
          gap: 8px 32px;
          margin: 16px 0;
        }

        dl div {
          display: flex;
          flex-direction: column-reverse;
        }

        dt {
          color: var(--companion-muted);
          font-size: 0.875rem;
        }

        dd {
          margin: 0;
          font-size: 1.375rem;
          line-height: 1.3;
          font-variant-numeric: tabular-nums;
        }

        ul {
          display: grid;
          gap: 16px;
          margin: 0 0 16px;
          padding: 0;
          list-style: none;
        }

        li {
          display: grid;
          gap: 4px;
          padding-inline-start: 14px;
          border-inline-start: 3px solid var(--md-sys-color-outline);
        }

        li[data-severity='serious'] {
          border-color: var(--md-sys-color-error);
        }

        li strong {
          font-weight: 600;
        }

        .actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-block-start: 8px;
        }

        .ask {
          display: grid;
          gap: 4px;
          margin-block-start: 8px;
          padding: 12px 14px;
          border-radius: 6px;
          border: 1px solid var(--companion-border);
        }

        .new-link {
          display: grid;
          gap: 8px;
          margin-block: 12px;
        }

        .new-link input {
          box-sizing: border-box;
          width: 100%;
          min-height: 44px;
          padding: 8px 12px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 4px;
          background: var(--md-sys-color-surface);
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 16px;
        }

        input:focus-visible {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        [role='alert'] {
          color: var(--md-sys-color-error);
        }

        @media (max-width: 480px) {
          dl {
            display: grid;
            grid-template-columns: 1fr 1fr;
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this._card = null
    this._unfolded = false
    this._reset()
  }

  _reset() {
    this._asking = null
    this._busy = false
    this._error = ''
    this._link = ''
    this._copied = false
  }

  get _allowed() {
    return Boolean(this.appState?.permissions?.canEdit)
  }

  willUpdate() {
    const auth = this._allowed ? this.appState.auth : null
    if (auth !== this._auth) {
      this._auth = auth
      this._card = null
      this._reset()
      if (auth) this._send('')
    }
  }

  // Every answer is the whole card, so the totals and flags stay together.
  async _send(path, method = 'GET') {
    const {_auth: auth} = this
    this._busy = true
    this._error = ''
    try {
      const card = await companionRequest(auth, `/link-watch${path}`, {method})
      if (this._auth !== auth) return false
      if (!headings[card.state] || !card.counts || !Array.isArray(card.flags)) {
        throw new CompanionError(method === 'GET' ? 404 : 503)
      }
      // The people who wait come first on the page. The card opens for a reason.
      if (!this._card) {
        this._unfolded = card.state === 'paused' || card.flags.length > 0
      }
      this._card = card
      return true
    } catch (error) {
      if (this._auth !== auth) return false
      // An older companion has no such route, and then there is nothing to show.
      if (method === 'GET' && [403, 404].includes(error.status)) return false
      this._error =
        error.status === 409
          ? this._('This changed in the meantime. Refresh and look again.')
          : companionErrorMessage(error, this._.bind(this))
      focusCompanionMessage(this, '#link-error')
      return false
    } finally {
      if (this._auth === auth) this._busy = false
    }
  }

  async _confirm() {
    const {action, flag} = this._asking
    const path =
      action === 'suspend'
        ? `/visitors/${encodeURIComponent(flag.visitor.user_id)}/suspend`
        : `/${action}`
    const done = await this._send(path, 'POST')
    if (!done) return
    this._asking = null
    this._link = this._card.link ?? ''
    this._copied = false
    // A suspended visitor now waits in the queue below.
    if (action === 'suspend') fireEvent(this, 'family-link:queue-changed')
    focusCompanionMessage(this, this._link ? '#new-link' : 'h2')
  }

  // No question first: it changes nothing, and the server records who asked.
  async _show() {
    if (!(await this._send('/show', 'POST'))) return
    this._link = this._card.link ?? ''
    this._copied = false
    focusCompanionMessage(this, '#new-link')
  }

  async _dismiss(flag) {
    if (await this._send(`/flags/${flag.id}/dismiss`, 'POST'))
      focusCompanionMessage(this, 'h2')
  }

  async _ask(action, flag) {
    this._error = ''
    this._asking = {action, flag}
    await this.updateComplete
    this.renderRoot.querySelector('.ask p')?.focus()
  }

  async _copy() {
    try {
      await navigator.clipboard.writeText(this._link)
      this._copied = true
    } catch {
      this.renderRoot.querySelector('#new-link').select()
    }
  }

  render() {
    const card = this._card
    if (!this._allowed || (!card && !this._error)) return nothing
    return html`<section
      aria-label=${this._('Family link')}
      aria-busy=${this._busy}
    >
      ${card
        ? html`
            <details
              ?open=${this._unfolded}
              @toggle=${event => {
                this._unfolded = event.target.open
              }}
            >
              <summary>
                <h2 tabindex="-1">${this._(headings[card.state])}</h2>
                <span class="muted"
                  >${card.flags.length
                    ? this._('%s to look at', card.flags.length)
                    : this._('Joined today: %s', card.counts.today)}</span
                >
              </summary>
              <p class="muted">${this._stateLine(card)}</p>
              ${this._renderNewLink()}
              ${card.can_show && !this._link
                ? html`<div class="actions">
                      <md-outlined-button
                        id="show"
                        aria-describedby="show-hint"
                        ?disabled=${this._busy}
                        @click=${this._show}
                        >${this._('Show the link')}</md-outlined-button
                      >
                    </div>
                    <p class="muted" id="show-hint">
                      ${this._('We keep a record of who looks at it.')}
                    </p>`
                : nothing}
              <dl>
                ${Object.entries(totals).map(
                  ([key, label]) => html`<div>
                    <dt>${this._(label)}</dt>
                    <dd id="count-${key}">${card.counts[key]}</dd>
                  </div>`
                )}
              </dl>
              ${this._renderFlags(card)}
              ${card.state === 'closed'
                ? nothing
                : this._renderActions([
                    card.state === 'paused' ? 'resume' : 'pause',
                    'rotate',
                  ])}
            </details>
          `
        : nothing}
      ${this._error
        ? html`<p id="link-error" role="alert" tabindex="-1">${this._error}</p>
            <md-text-button
              id="refresh"
              ?disabled=${this._busy}
              @click=${() => this._send('')}
              >${this._('Refresh')}</md-text-button
            >`
        : nothing}
    </section>`
  }

  _stateLine(card) {
    if (card.state === 'closed') {
      return this._('Nobody new can join. Everybody else can still sign in.')
    }
    if (card.state === 'paused') {
      return this._(
        card.paused_by === 'volume'
          ? 'Too many people joined at once, so sign-up paused itself. Everybody who already joined can still sign in.'
          : 'Nobody new can join. Everybody who already joined can still sign in.'
      )
    }
    const date = new Date(card.expires_at)
    return this._(
      'It works until %s.',
      Number.isNaN(date.getTime())
        ? ''
        : date.toLocaleDateString(this.appState.i18n?.lang || 'en', {
            month: 'long',
            day: 'numeric',
          })
    )
  }

  _renderNewLink() {
    if (!this._link) return nothing
    return html`<div class="new-link">
      <label for="new-link"
        >${this._('Anyone with this link can ask to join.')}</label
      >
      <input
        id="new-link"
        readonly
        .value=${this._link}
        @focus=${event => event.target.select()}
      />
      <div class="actions">
        <md-filled-button id="copy" @click=${this._copy}
          >${this._('Copy the link')}</md-filled-button
        >
      </div>
      <p role="status">${this._copied ? this._('Link copied') : nothing}</p>
    </div>`
  }

  _renderFlags(card) {
    if (!card.flags.length) {
      return html`<p id="no-flags">${this._('Nothing looks unusual.')}</p>`
    }
    return html`<ul>
        ${repeat(
          card.flags,
          flag => flag.id,
          flag => html`<li data-severity=${flag.severity}>
            <strong>${flag.text}</strong>
            ${flag.visitor ? this._renderVisitor(flag.visitor) : nothing}
            <p>${flag.advice}</p>
            ${this._renderActions(
              flag.actions.filter(action => action === 'suspend'),
              flag
            )}
          </li>`
        )}
      </ul>
      ${card.more_flags
        ? html`<p>${this._('%s more to look at.', card.more_flags)}</p>`
        : nothing}`
  }

  _renderVisitor({name, email, shared_by: sharedBy}) {
    return html`<p class="visitor">
        ${name ?? this._('Unknown')}${email ? html` (${email})` : nothing}
      </p>
      ${sharedBy
        ? html`<p class="muted">
            ${this._('They heard about the site from: %s', sharedBy)}
          </p>`
        : nothing}`
  }

  _renderActions(names, flag) {
    const open = this._asking
    const asking =
      open && open.flag?.id === flag?.id && names.includes(open.action)
        ? open.action
        : null
    if (asking) {
      const {label, question} = actions[asking]
      return html`<div class="ask">
        <p tabindex="-1">${this._(question)}</p>
        <div class="actions">
          <md-filled-button
            id="confirm"
            ?disabled=${this._busy}
            @click=${this._confirm}
            >${this._(label)}</md-filled-button
          >
          <md-text-button
            id="cancel"
            ?disabled=${this._busy}
            @click=${() => {
              this._asking = null
            }}
            >${this._('Cancel')}</md-text-button
          >
        </div>
      </div>`
    }
    return html`<div class="actions">
      ${names.map(
        name => html`<md-outlined-button
          data-action=${name}
          ?disabled=${this._busy}
          @click=${() => this._ask(name, flag)}
          >${this._(actions[name].label)}</md-outlined-button
        >`
      )}
      ${flag
        ? html`<md-text-button
            data-action="dismiss"
            ?disabled=${this._busy}
            @click=${() => this._dismiss(flag)}
            >${this._('Looks fine')}</md-text-button
          >`
        : nothing}
    </div>`
  }
}

customElements.define('grampsjs-family-link', GrampsjsFamilyLink)
