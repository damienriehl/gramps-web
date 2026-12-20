import {css, html} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/text-button.js'
import '@material/web/focus/md-focus-ring.js'

import {companionRequest} from '../companionApi.js'
import {joinAccountKey, reviewerGuestClaim} from '../companionJoin.js'
import {
  companionAuthorName,
  companionErrorMessage,
  companionKind,
  companionStyles,
  renderCompanionState,
} from '../companionDisplay.js'
import '../components/GrampsjsCompanionItem.js'
import '../components/GrampsjsCompanionRoles.js'
import '../components/GrampsjsCompanionClaim.js'
import '../components/GrampsjsCompanionGuestClaim.js'
import {GrampsjsView} from './GrampsjsView.js'

const views = {
  relatives: 'Relatives',
  candidates: 'Candidates',
  parked: 'Parked',
  finished: 'Finished',
}

const isReport = item =>
  item.type === 'report' || item.kind === 'relationship_report'

class GrampsjsViewReview extends GrampsjsView {
  static get properties() {
    return {
      _view: {state: true},
      _items: {state: true},
      _counts: {state: true},
      _selected: {state: true},
      _queueError: {state: true},
      _owner: {state: true},
    }
  }

  static get styles() {
    return [
      ...GrampsjsView.styles,
      companionStyles,
      css`
        .review {
          display: grid;
          grid-template-columns: minmax(190px, 254px) minmax(0, 1fr);
          align-items: start;
          gap: 24px;
        }
        .inbox {
          min-width: 0;
          padding-inline-end: 12px;
          border-inline-end: 1px solid var(--companion-border);
        }
        .filters {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 4px;
          margin-block: 8px 12px;
        }
        .filters button,
        .queue-row {
          position: relative;
          color: inherit;
          font: inherit;
          min-height: 44px;
          background: transparent;
          border: 1px solid var(--companion-border);
          border-radius: 6px;
          cursor: pointer;
        }
        .filters button[aria-pressed='true'],
        .queue-row[aria-pressed='true'] {
          border-color: var(--companion-accent);
          background: var(--md-sys-color-primary-container);
          color: var(--md-sys-color-on-primary-container);
        }
        .queue-list {
          list-style: none;
          margin: 0;
          padding: 0;
        }
        .queue-row {
          display: grid;
          gap: 4px;
          text-align: start;
          width: 100%;
          overflow-wrap: anywhere;
          margin-bottom: 6px;
          padding: 10px;
        }
        .row-meta {
          font-size: 0.875em;
        }
        .back {
          display: none;
        }
        .selection h2 {
          margin: 0 0 10px;
        }
        grampsjs-companion-roles {
          margin-block: 12px;
        }
        @media (width > 1080px) {
          .selection {
            position: sticky;
            inset-block-start: calc(
              var(--grampsjs-app-bar-height, 64px) + 16px
            );
            max-block-size: calc(
              100dvh - var(--grampsjs-app-bar-height, 64px) - 32px
            );
            overflow: auto;
            box-sizing: border-box;
            padding: 4px;
            margin: -4px;
          }
        }
        @media (max-width: 1080px) {
          .review {
            grid-template-columns: minmax(0, 1fr);
          }
          .inbox {
            border: 0;
            padding: 0;
          }
          .review.has-selection .inbox,
          .review:not(.has-selection) .selection {
            display: none;
          }
          .back {
            display: inline-flex;
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this._view = 'relatives'
    this._items = []
    this._counts = null
    this._selected = null
    this._queueError = ''
    this._owner = false
    this._request = 0
  }

  willUpdate(changed) {
    const previous = changed.get('appState')
    const account = joinAccountKey(this.appState.auth)
    const accessChanged =
      changed.has('appState') &&
      (previous?.auth !== this.appState.auth ||
        account !== this._account ||
        previous?.permissions?.canEdit !== this.appState.permissions?.canEdit)
    this._account = account
    if (this.active && (changed.has('active') || accessChanged)) {
      this._selected = null
      this._owner = false
      this._items = []
      this._counts = null
      if (this.appState.permissions?.canEdit) {
        this._loadQueue()
        this._loadRole(this.appState.auth)
      } else {
        this._request += 1
      }
    }
  }

  async _loadRole(auth) {
    try {
      const {role} = await companionRequest(auth, '/me')
      if (this.appState.auth === auth && this.appState.permissions?.canEdit) {
        this._owner = role >= 4
      }
    } catch {
      // The queue still works if the owner-only control cannot be resolved.
    }
  }

  async _loadQueue() {
    const request = ++this._request
    const {auth} = this.appState
    const account = joinAccountKey(auth)
    const view = this._view
    const current = () =>
      request === this._request &&
      this.isConnected &&
      this.active &&
      this.appState.permissions?.canEdit &&
      auth === this.appState.auth &&
      account === joinAccountKey(auth)
    this.loading = true
    this._queueError = ''
    try {
      const data = await companionRequest(auth, `/queue?view=${view}`, {
        isCurrent: current,
      })
      if (!current()) return
      const items = Array.isArray(data.items) ? data.items : []
      this._items = items.flatMap(item => {
        if (!item?.id) return []
        if (item.kind === 'guest_claim') {
          const claim = view === 'relatives' && reviewerGuestClaim(item)
          return claim ? [{id: `guest:${claim.id}`, guestClaim: claim}] : []
        }
        if (item.kind === 'roster_review') {
          return view === 'relatives' && typeof item.user_id === 'string'
            ? [{id: item.id, rosterReview: item.user_id}]
            : []
        }
        return [item]
      })
      this._counts = data.counts
      if (
        this._selected?.guestClaim &&
        !this._items.some(item => item.id === this._selected.id)
      ) {
        this._selected = null
      }
    } catch (error) {
      if (!current()) return
      this._items = []
      this._counts = null
      if (this._selected?.guestClaim || this._selected?.rosterReview)
        this._selected = null
      this._queueError = companionErrorMessage(error, this._.bind(this))
    } finally {
      if (current()) this.loading = false
    }
  }

  _switchView(view) {
    if (this._view === view) return
    this._view = view
    this._selected = null
    this._items = []
    this._loadQueue()
  }

  async _openItem(item) {
    this._selected = item
    await this.updateComplete
    if (!this.active || this._selected !== item) return
    const panel = this.renderRoot.querySelector('.selection')
    panel.scrollTop = 0
    panel.querySelector('h2').focus()
  }

  async _back() {
    const id = this._selected?.id
    this._selected = null
    await this.updateComplete
    const rows = [...this.renderRoot.querySelectorAll('.queue-row')]
    const returnTarget =
      rows.find(row => row.value === id) ??
      this.renderRoot.querySelector('[aria-pressed="true"]')
    returnTarget?.focus()
  }

  _claimUpdated() {
    this._back()
    this._loadQueue()
  }

  async _refreshGuestQueue() {
    const view = this._view
    const id = this._selected?.id
    this._selected = null
    this._items = this._items.filter(item => item.id !== id)
    await this._loadQueue()
    if (this.active && this._view === view && !this._selected) {
      await this.updateComplete
      this.renderRoot.querySelector('[data-view][aria-pressed="true"]')?.focus()
    }
  }

  _renderSelected(item) {
    if (item.rosterReview) {
      return html`<dl>
        <dt>${this._('Guest account ID')}</dt>
        <dd>${item.rosterReview}</dd>
      </dl>`
    }
    if (item.guestClaim) {
      return html`<grampsjs-companion-guest-claim
        .appState=${this.appState}
        .claim=${item.guestClaim}
        @companion:guest-claim-refresh=${this._refreshGuestQueue}
      ></grampsjs-companion-guest-claim>`
    }
    if (item.kind === 'identity') {
      return html`<grampsjs-companion-claim
        .appState=${this.appState}
        .claim=${{
          id: item.id,
          user_id: item.user_id,
          person: item.person,
          author: item.author,
          display_name: item.display_name,
          state:
            this._view === 'relatives' &&
            ['pending', 'tentative'].includes(item.state)
              ? 'claimed'
              : item.state,
        }}
        @companion:claim-updated=${this._claimUpdated}
      ></grampsjs-companion-claim>`
    }
    return html`<grampsjs-companion-item
      .appState=${this.appState}
      .itemId=${item.id}
      .report=${isReport(item)}
      .hideHeading=${true}
      @companion:item-updated=${this._loadQueue}
      @companion:item-conflict=${this._loadQueue}
    ></grampsjs-companion-item>`
  }

  renderContent() {
    if (!this.appState.permissions?.canEdit) {
      return html`<p role="alert">
        ${this._('You do not have access to the review queue.')}
      </p>`
    }
    const selected =
      this._items.find(item => item.id === this._selected?.id) ?? this._selected
    return html`
      <div class="review ${this._selected ? 'has-selection' : ''}">
        <section class="inbox" aria-label=${this._('Review queue')}>
          <div class="filters" role="group" aria-label=${this._('Queue views')}>
            ${Object.entries(views).map(
              ([view, label]) => html`
                <button
                  type="button"
                  data-view=${view}
                  aria-pressed=${view === this._view}
                  @click=${() => this._switchView(view)}
                >
                  <md-focus-ring inward></md-focus-ring>
                  ${this._(label)}${this._counts
                    ? ` (${this._counts[view]})`
                    : ''}
                </button>
              `
            )}
          </div>
          ${this._view === 'finished' &&
          this.appState.permissions.canViewPrivate
            ? html`
                <md-text-button href="/revisions"
                  >${this._('Gramps Web revisions')}</md-text-button
                >
              `
            : ''}
          ${this._owner
            ? html`<grampsjs-companion-roles
                .appState=${this.appState}
              ></grampsjs-companion-roles>`
            : ''}
          ${this._renderList()}
        </section>
        <section class="selection" aria-label=${this._('Selected change')}>
          ${this._selected
            ? html`
                <md-text-button class="back" @click=${this._back}
                  >${this._('Back to queue')}</md-text-button
                >
                <h2 tabindex="-1">
                  ${selected.rosterReview
                    ? this._('Roster match needs review')
                    : selected.guestClaim
                    ? selected.guestClaim.name
                    : isReport(selected)
                    ? this._('Relationship report')
                    : selected.person?.name ?? this._('Unknown')}
                </h2>
                ${this._renderSelected(selected)}
              `
            : html`<p>${this._('Select a change to review.')}</p>`}
        </section>
      </div>
    `
  }

  _renderList() {
    if (this._queueError)
      return html`
        <p role="alert">${this._queueError}</p>
        <md-text-button @click=${this._loadQueue}
          >${this._('Retry')}</md-text-button
        >
      `
    if (!this._items.length) {
      return html`<p role="status">
        ${this._(this.loading ? 'Loading…' : 'No changes in this view.')}
      </p>`
    }
    return html`<ul class="queue-list" aria-busy=${this.loading}>
      ${repeat(
        this._items,
        item => item.id,
        item => this._renderRow(item)
      )}
    </ul>`
  }

  _renderRow(item) {
    if (item.guestClaim || item.rosterReview) {
      return html`<li>
        <button
          class="queue-row"
          type="button"
          value=${item.id}
          aria-pressed=${this._selected?.id === item.id}
          @click=${() => this._openItem(item)}
        >
          <md-focus-ring inward></md-focus-ring>
          <strong
            >${item.guestClaim?.name ??
            this._('Roster match needs review')}</strong
          >
          ${item.guestClaim
            ? html`<span class="row-meta"
                >${this._('Guest identity claim')}</span
              >`
            : ''}
        </button>
      </li>`
    }
    const report = isReport(item)
    const delta = (Date.parse(item.created_at) - Date.now()) / 86400000
    const age = Number.isFinite(delta)
      ? new Intl.RelativeTimeFormat(this.appState.i18n.lang || 'en', {
          numeric: 'auto',
        }).format(Math.min(0, Math.ceil(delta)), 'day')
      : ''
    return html`
      <li>
        <button
          class="queue-row"
          type="button"
          value=${item.id}
          aria-pressed=${this._selected?.id === item.id}
          @click=${() => this._openItem(item)}
        >
          <md-focus-ring inward></md-focus-ring>
          <strong>
            ${report && !item.person?.name
              ? ''
              : html`${item.person?.name ?? this._('Unknown')} ·`}
            ${this._(companionKind(report ? 'relationship_report' : item.kind))}
          </strong>
          ${renderCompanionState(item, this._.bind(this))}
          <span>${item.proposed}</span>
          <span class="row-meta"
            >${companionAuthorName(item.author ?? item, this._.bind(this))} ·
            <time datetime=${item.created_at}>${age}</time></span
          >
          ${!report && item.kind !== 'identity' && item.agreements
            ? html`<span class="row-meta"
                >${this._(
                  '%s of %s agreements',
                  item.agreements.count,
                  item.agreements.needed
                )}</span
              >`
            : ''}
        </button>
      </li>
    `
  }
}

customElements.define('grampsjs-view-review', GrampsjsViewReview)
