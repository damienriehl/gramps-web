import {css, html, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/text-button.js'
import '@material/web/focus/md-focus-ring.js'

import {companionRequest} from '../companionApi.js'
import {reviewerGuestClaim, verifiedEmail} from '../companionJoin.js'
import {CompanionStepHistory} from '../companionStepHistory.js'
import {
  companionAuthorName,
  companionErrorMessage,
  companionKind,
  companionParentProposal,
  companionStyles,
  focusCompanionMessage,
  renderCompanionParentImpact,
  renderCompanionState,
} from '../companionDisplay.js'
import '../components/GrampsjsCompanionItem.js'
import '../components/GrampsjsCompanionRoles.js'
import '../components/GrampsjsCompanionClaim.js'
import '../components/GrampsjsCompanionGuestClaim.js'
import '../components/GrampsjsCompanionIntroduction.js'
import '../components/GrampsjsCompanionContentReport.js'
import '../components/GrampsjsFamilyLink.js'
import '../components/GrampsjsWhoJoined.js'
import {GrampsjsView} from './GrampsjsView.js'

const views = {
  relatives: 'Relatives',
  candidates: 'Candidates',
  parked: 'Parked',
  finished: 'Finished',
}

const isReport = item =>
  item.type === 'report' || item.kind === 'relationship_report'

const isContentReport = item => item.type === 'content_report'

// Sign-up cards carry private text and no person, so keep only known fields
// and never pass one to the general item panel.
function queueItem(item) {
  if (item?.kind === 'guest_claim') {
    const claim = reviewerGuestClaim(item)
    return claim ? [{id: `guest:${claim.id}`, guestClaim: claim}] : []
  }
  if (item?.kind === 'roster_review') {
    return typeof item.user_id === 'string'
      ? [
          {
            id: item.id,
            rosterReview: item.user_id,
            verifiedEmail: verifiedEmail(item),
          },
        ]
      : []
  }
  if (item?.kind === 'identity') {
    // One object for each answer of the server, so that an answered card stays answered.
    const {id, user_id: userId, person, author, holder, email, version} = item
    const claim = {id, user_id: userId, person, author, holder, email, version}
    return [
      {
        ...item,
        claim: {
          ...claim,
          changes: item.changes,
          past: item.past,
          actions: item.actions,
          state: item.actions?.length && !item.past ? 'claimed' : item.state,
        },
      },
    ]
  }
  return [item]
}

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
        .identity {
          margin-bottom: 6px;
          padding: 4px 12px 12px;
          border: 1px solid var(--companion-border);
          border-radius: 6px;
        }
        .row-meta {
          font-size: 0.875em;
        }
        .disagreement-badge {
          width: fit-content;
          padding: 2px 8px;
          border-radius: 12px;
          background: var(--md-sys-color-error-container);
          color: var(--md-sys-color-on-error-container);
          font-size: 0.85em;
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
          grampsjs-family-link.has-selection,
          grampsjs-who-joined.has-selection,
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
    this._history = new CompanionStepHistory(this, id => {
      const item = this._items.find(candidate => candidate.id === id)
      if (item) this._showItem(item)
      else if (this._selected) this._showQueue()
    })
  }

  willUpdate(changed) {
    const previous = changed.get('appState')
    const accessChanged =
      changed.has('appState') &&
      (previous?.auth !== this.appState.auth ||
        previous?.permissions?.canEdit !== this.appState.permissions?.canEdit)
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

  async _loadQueue(focusFeedback = false) {
    const request = ++this._request
    this.loading = true
    this._queueError = ''
    try {
      const data = await companionRequest(
        this.appState.auth,
        `/queue?view=${this._view}`
      )
      if (request !== this._request) return
      this._items = data.items.flatMap(queueItem)
      this._counts = data.counts
      if (focusFeedback && !this._items.length) {
        focusCompanionMessage(this, '#empty-queue')
      }
    } catch (error) {
      if (request !== this._request) return
      this._items = []
      this._counts = null
      this._queueError = companionErrorMessage(error, this._.bind(this))
      if (focusFeedback) focusCompanionMessage(this, '#queue-error')
    } finally {
      if (request === this._request) this.loading = false
    }
  }

  _switchView(view) {
    if (this._view === view) return
    if (this._selected) this._back()
    this._view = view
    this._selected = null
    this._items = []
    this._loadQueue(true)
  }

  _openItem(item) {
    if (item.id !== this._selected?.id) {
      this._history.push(item.id, this._history.step() !== null)
    }
  }

  async _showItem(item) {
    this._selected = item
    await this.updateComplete
    if (!this.active || this._selected !== item) return
    const panel = this.renderRoot.querySelector('.selection')
    panel.scrollTop = 0
    panel.querySelector('h2').focus()
  }

  _back() {
    this._history.back()
  }

  async _showQueue() {
    const id = this._selected?.id
    this._selected = null
    await this.updateComplete
    const rows = [...this.renderRoot.querySelectorAll('.queue-row')]
    const returnTarget =
      rows.find(row => row.value === id) ??
      this.renderRoot.querySelector('[aria-pressed="true"]')
    returnTarget?.focus()
  }

  // The card says what happened and stays, so only the number changes.
  _claimAnswered({detail: {action}}) {
    if (!this._counts) return
    const relatives = this._counts.relatives + (action === 'undo' ? 1 : -1)
    this._counts = {...this._counts, relatives: Math.max(0, relatives)}
  }

  _claimUpdated() {
    this._back()
    this._loadQueue()
  }

  _heading(item) {
    if (item.rosterReview) return this._('Roster match needs review')
    if (item.guestClaim) return item.guestClaim.name
    if (isReport(item)) return this._('Relationship report')
    if (item.kind === 'introduction') return this._('Introduction')
    if (isContentReport(item)) return this._reportSubject(item)
    return item.person?.name ?? this._('Unknown')
  }

  _reportSubject({person, content_report: {media}}) {
    return person?.name || media?.title || this._('Photo')
  }

  _renderSelected(item) {
    if (isContentReport(item)) {
      return html`<grampsjs-companion-content-report
        .appState=${this.appState}
        .item=${item}
        @companion:content-report-done=${this._claimUpdated}
      ></grampsjs-companion-content-report>`
    }
    if (item.rosterReview) {
      return html`<dl>
        <dt>${this._('Guest account ID')}</dt>
        <dd>${item.rosterReview}</dd>
        ${item.verifiedEmail
          ? html`<dt>${this._('Verified email')}</dt>
              <dd>${item.verifiedEmail}</dd>`
          : nothing}
      </dl>`
    }
    if (item.guestClaim) {
      return html`<grampsjs-companion-guest-claim
        .appState=${this.appState}
        .claim=${item.guestClaim}
        @companion:guest-claim-refresh=${this._claimUpdated}
      ></grampsjs-companion-guest-claim>`
    }
    if (item.kind === 'introduction') {
      return html`<grampsjs-companion-introduction
        .appState=${this.appState}
        .entry=${item.introduction}
        @companion:introduction-done=${this._claimUpdated}
      ></grampsjs-companion-introduction>`
    }
    return html`<grampsjs-companion-item
      .appState=${this.appState}
      .itemId=${item.id}
      .report=${isReport(item)}
      .hideHeading=${true}
      @companion:introduction-done=${this._claimUpdated}
      @companion:item-updated=${() => this._loadQueue()}
      @companion:item-conflict=${() => this._loadQueue()}
      @companion:discussion-changed=${() => this._loadQueue()}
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
      <grampsjs-family-link
        class=${this._selected ? 'has-selection' : ''}
        .appState=${this.appState}
        @family-link:queue-changed=${() => this._loadQueue()}
      ></grampsjs-family-link>
      <grampsjs-who-joined
        class=${this._selected ? 'has-selection' : ''}
        .appState=${this.appState}
        @family-link:queue-changed=${() => this._loadQueue()}
      ></grampsjs-who-joined>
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
                  >${this._('All changes to the tree')}</md-text-button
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
                <h2 tabindex="-1">${this._heading(selected)}</h2>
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
        <p id="queue-error" role="alert" tabindex="-1">${this._queueError}</p>
        <md-text-button @click=${() => this._loadQueue(true)}
          >${this._('Retry')}</md-text-button
        >
      `
    if (!this._items.length) {
      return html`<p id="empty-queue" role="status" tabindex="-1">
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

  _renderSignUpRow(item) {
    const claim = item.guestClaim
    return html`<li>
      <button
        class="queue-row"
        type="button"
        value=${item.id}
        aria-pressed=${this._selected?.id === item.id}
        @click=${() => this._openItem(item)}
      >
        <md-focus-ring inward></md-focus-ring>
        <strong>${this._heading(item)}</strong>
        ${claim
          ? html`<span class="row-meta"
              >${this._(
                claim.accountWaiting
                  ? 'New sign-up. Waiting for you to confirm.'
                  : 'Visitor. Waiting to be confirmed.'
              )}</span
            >`
          : ''}
      </button>
    </li>`
  }

  // Who somebody is takes one tap, so the answers stand in the list itself.
  _renderIdentityRow(item) {
    return html`<li class="identity">
      <grampsjs-companion-claim
        .appState=${this.appState}
        .claim=${item.claim}
        ?owner=${this._owner}
        @companion:claim-updated=${this._claimAnswered}
      ></grampsjs-companion-claim>
    </li>`
  }

  _renderRow(item) {
    if (item.guestClaim || item.rosterReview) return this._renderSignUpRow(item)
    if (item.kind === 'identity') return this._renderIdentityRow(item)
    const {introduction} = item
    const report = isReport(item)
    const translate = this._.bind(this)
    const proposal = companionParentProposal(item, translate)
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
            ${introduction
              ? html`${introduction.name} · ${this._('Introduction')}`
              : html`${report && !item.person?.name
                  ? ''
                  : html`${isContentReport(item)
                      ? this._reportSubject(item)
                      : item.person?.name ?? this._('Unknown')}
                    ·`}
                ${proposal ||
                translate(
                  companionKind(report ? 'relationship_report' : item.kind)
                )}`}
          </strong>
          ${renderCompanionState(introduction ?? item, translate)}
          ${item.open_disagreements > 0
            ? html`<span class="disagreement-badge"
                >${this._('Disagreement (%s)', item.open_disagreements)}</span
              >`
            : ''}
          ${introduction
            ? html`<span>${introduction.relative.name}</span>`
            : proposal
            ? ''
            : html`<span>${item.proposed}</span>`}
          ${renderCompanionParentImpact(item, translate)}
          <span class="row-meta"
            >${introduction
              ? ''
              : html`${companionAuthorName(
                  item.author ?? item,
                  this._.bind(this)
                )}
                · `} <time datetime=${item.created_at}>${age}</time></span
          >
          ${!report &&
          !isContentReport(item) &&
          item.kind !== 'identity' &&
          item.agreements?.needed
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
