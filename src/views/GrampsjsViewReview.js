import {css, html, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/text-button.js'
import '@material/web/button/filled-button.js'
import '@material/web/focus/md-focus-ring.js'

import {companionRequest} from '../companionApi.js'
import {checkImageReading, getThumbnailUrl} from '../api.js'
import {reviewerGuestClaim, verifiedEmail} from '../companionJoin.js'
import {CompanionStepHistory} from '../companionStepHistory.js'
import {
  companionAuthorName,
  companionErrorMessage,
  companionParentProposal,
  companionStyles,
  focusCompanionMessage,
  renderCompanionParentImpact,
} from '../companionDisplay.js'
import '../components/GrampsjsCompanionItem.js'
import '../components/GrampsjsCompanionRoles.js'
import '../components/GrampsjsCompanionClaim.js'
import '../components/GrampsjsCompanionGuestClaim.js'
import '../components/GrampsjsCompanionIntroduction.js'
import '../components/GrampsjsCompanionContentReport.js'
import '../components/GrampsjsPhotoActions.js'
import '../components/GrampsjsFamilyLink.js'
import '../components/GrampsjsWhoJoined.js'
import {GrampsjsView} from './GrampsjsView.js'

import {
  introductionSummary,
  reviewCard,
  reviewResult,
  reviewViews,
} from '../reviewCard.js'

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
      _result: {state: true},
      _expanded: {state: true},
      _detail: {state: true},
      _answered: {state: true},
    }
  }

  static get styles() {
    return [
      ...GrampsjsView.styles,
      companionStyles,
      css`
        .review {
          overflow-wrap: anywhere;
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
        .selection,
        .filters button,
        .queue-row {
          min-width: 0;
        }
        .queue-row strong,
        .selection h2 {
          font-size: 1.2em;
          line-height: 1.3;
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
          background: var(--companion-surface);
          font-weight: 600;
        }
        .queue-list {
          list-style: none;
          margin: 0;
          padding: 0;
        }
        .queue-row {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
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
        .queue-row img {
          width: 96px;
          height: 72px;
          max-width: 100%;
          object-fit: contain;
        }
        .row-meta {
          font-size: 0.875em;
        }
        .disagreement-badge {
          width: fit-content;
          padding-block: 2px;
          border-radius: 12px;
          background: var(--companion-surface);
          font-size: 0.85em;
        }
        .follow-up {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 8px;
        }
        .back {
          display: none;
        }
        .selection h2:focus-visible {
          outline: 2px solid var(--companion-accent);
          outline-offset: 2px;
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
          .filters {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }
          .filters [data-view='candidates'] {
            grid-column: 1 / -1;
          }
          .filters button {
            overflow-wrap: anywhere;
            padding: 6px 2px;
          }
          .inbox {
            border: 0;
            padding: 0;
          }
          grampsjs-family-link.has-selection,
          grampsjs-who-joined.has-selection,
          grampsjs-companion-roles.has-selection,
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
    this._answered = new Set()
    this._press = Infinity
    this._guardUntil = 0
    this.addEventListener(
      'pointerdown',
      () => {
        this._press = Date.now()
      },
      true
    )
    this.addEventListener(
      'click',
      event => {
        const press = this._press
        this._press = Infinity
        if (
          event.detail &&
          (Date.now() < this._guardUntil || press < this._guardUntil)
        ) {
          event.preventDefault()
          event.stopImmediatePropagation()
        }
      },
      true
    )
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
    const pathChanged =
      changed.has('appState') &&
      previous?.path?.pageId !== this.appState.path?.pageId
    if (
      this.active &&
      (changed.has('active') || accessChanged || pathChanged)
    ) {
      this._openOnLoad = Boolean(this.appState.path?.pageId)
      if (this._openOnLoad) this._view = 'relatives'
      this._result = null
      this._answered = new Set()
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
      const items = [
        ...new Map(
          data.items.flatMap(queueItem).map(item => [item.id, item])
        ).values(),
      ]
      // Keep an answered inline card and its Undo until the user leaves this view.
      for (const [index, previous] of this._items.entries()) {
        if (!this._answered.has(previous.id)) continue
        const fresh = items.findIndex(item => item.id === previous.id)
        if (fresh < 0) items.splice(index, 0, previous)
        else items[fresh] = previous
      }
      this._items = items
      const id = this.appState.path?.pageId
      if (
        id &&
        !this._selected &&
        this._view === 'relatives' &&
        this._openOnLoad
      ) {
        const target = items.find(
          item => item.id === id && !item.guestClaim && !item.rosterReview
        )
        if (target) {
          this._openOnLoad = false
          this._openItem(target)
        }
      }
      this._counts =
        this._view === 'relatives'
          ? {
              ...data.counts,
              relatives: items.filter(item => !this._answered.has(item.id))
                .length,
            }
          : data.counts
      if (focusFeedback && !this._items.length && !this._selected) {
        focusCompanionMessage(this, '#empty-queue')
      }
      return items
    } catch (error) {
      if (request !== this._request) return
      this._queueError = companionErrorMessage(error, this._.bind(this))
      if (focusFeedback)
        focusCompanionMessage(
          this,
          this._selected ? '#panel-error' : '#queue-error'
        )
    } finally {
      if (request === this._request) this.loading = false
    }
  }

  _switchView(view) {
    if (this._view === view) return
    this._openOnLoad = false
    if (this._selected) this._back()
    this._answered = new Set()
    this._result = null
    this._view = view
    this._selected = null
    this._items = []
    this._loadQueue(true)
  }

  _openItem(item) {
    this._openOnLoad = false
    if (item.id !== this._selected?.id) {
      this._history.push(item.id, this._history.step() !== null)
    }
  }

  async _showItem(item) {
    this._result = null
    this._detail = null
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
    this._result = null
    await this.updateComplete
    const rows = [...this.renderRoot.querySelectorAll('.queue-row')]
    const returnTarget =
      rows.find(row => row.value === id) ??
      this.renderRoot.querySelector('[aria-pressed="true"]')
    returnTarget?.focus()
  }

  // The card says what happened and stays, so only the number changes.
  _guardMove() {
    this._guardUntil = Date.now() + 1000
  }

  _claimAnswered({detail: {action}, target}) {
    if (target?.claim) {
      const answered = new Set(this._answered)
      if (action === 'undo') answered.delete(target.claim.id)
      else answered.add(target.claim.id)
      this._answered = answered
    }
    if (!this._counts || this._counts.relatives == null) return
    const relatives = this._counts.relatives + (action === 'undo' ? 1 : -1)
    this._counts = {...this._counts, relatives: Math.max(0, relatives)}
  }

  _claimUpdated(event) {
    if (event.detail?.message) return this._answeredItem(event)
    this._back()
    this._loadQueue()
  }

  _heading(item) {
    return reviewCard(item, this._.bind(this)).question
  }

  _next(id) {
    const index = this._items.findIndex(item => item.id === id)
    const start = index < 0 ? this._result?.index ?? 0 : index + 1
    return [...this._items.slice(start), ...this._items.slice(0, start)].find(
      item =>
        !this._answered.has(item.id) &&
        item.id !== id &&
        (this._view !== 'finished' || item.open_disagreements > 0)
    )
  }

  _nextButton(id) {
    if (this.loading || this._queueError) return nothing
    const next = this._next(id)
    if (!next) return nothing
    return html`<md-filled-button
      class="next"
      @click=${() => this._advance(next)}
      >${this._('Next')}</md-filled-button
    >`
  }

  async _advance(next) {
    if (this.loading || this._queueError || !this._items.includes(next)) return
    if (!next.claim) {
      this._openItem(next)
      return
    }
    if (this._selected) {
      this._back()
      await this._showQueue()
    }
    const card = [
      ...this.renderRoot.querySelectorAll('grampsjs-companion-claim'),
    ].find(node => node.claim.id === next.id)
    if (card) await focusCompanionMessage(card, '#says')
  }

  _answeredItem({detail, target}) {
    if (
      !this._selected ||
      (detail?.item && detail.item.id !== this._selected.id)
    ) {
      this._loadQueue()
      return
    }
    if (target?.undoOnly) {
      this._detail = detail.item
      this.renderRoot.querySelector('grampsjs-companion-item')?.refresh()
    }
    const id = this._selected.id
    const index = this._items.findIndex(item => item.id === id)
    this._result = reviewResult(
      this._selected,
      detail,
      index,
      this._.bind(this)
    )
    this._expanded = false
    this._guardMove()
    focusCompanionMessage(this, '#result')
    this._loadQueue()
  }

  _renderResult(id) {
    const {message, item, compact} = this._result
    const undo =
      compact &&
      item?.actions?.some(action => ['undo', 'reverse'].includes(action))
    return html`
      <p id="result" role="status" tabindex="-1">${message}</p>
      <div class="follow-up">
        ${undo && !this._expanded
          ? html`<grampsjs-companion-actions
              .appState=${this.appState}
              .item=${item}
              undoOnly
              externalSuccess
              @companion:item-updated=${this._answeredItem}
              @companion:item-conflict=${({detail}) => {
                this._result = {...this._result, item: detail.item}
                this._loadQueue()
              }}
            ></grampsjs-companion-actions>`
          : nothing}
        ${this._nextButton(id)}
      </div>
      ${compact
        ? html`<md-text-button
            id="show-details"
            aria-controls="details"
            aria-expanded=${this._expanded}
            @click=${() => {
              this._expanded = !this._expanded
            }}
            >${this._(
              this._expanded ? 'Hide details' : 'Show details'
            )}</md-text-button
          >`
        : nothing}
    `
  }

  async _photoChanged({detail}) {
    const selected = this._selected
    const index = this._items.findIndex(item => item.id === selected?.id)
    const items = await this._loadQueue()
    if (
      detail?.action !== 'move' ||
      !items ||
      !selected ||
      this._selected !== selected ||
      items.some(item => item.id === selected.id)
    )
      return
    this._result = reviewResult(
      selected,
      {message: this._('This photo tag is no longer in Review.')},
      index,
      this._.bind(this)
    )
    focusCompanionMessage(this, '#result')
  }

  _renderSelected(item) {
    if (item.type === 'photo' || item.type === 'photo_down') {
      return html`<grampsjs-photo-actions
        .appState=${this.appState}
        .item=${item}
        @photo:answered=${this._answeredItem}
        @photo:changed=${this._photoChanged}
      ></grampsjs-photo-actions>`
    }
    if (isContentReport(item)) {
      return html`<grampsjs-companion-content-report
        .appState=${this.appState}
        .item=${item}
        @companion:content-report-done=${this._answeredItem}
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
        @companion:introduction-done=${this._answeredItem}
      ></grampsjs-companion-introduction>`
    }
    return html`<grampsjs-companion-item
      .appState=${this.appState}
      .itemId=${item.id}
      .report=${isReport(item)}
      .hideHeading=${true}
      @companion:introduction-done=${this._answeredItem}
      @companion:review-detail=${({detail}) => {
        this._detail = detail.item
      }}
      @companion:item-updated=${this._answeredItem}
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
    const card =
      selected &&
      reviewCard(
        this._detail?.id === selected.id ? this._detail : selected,
        this._.bind(this)
      )
    return html`
      <div class="review ${this._selected ? 'has-selection' : ''}">
        <section class="inbox" aria-label=${this._('Review queue')}>
          <div class="filters" role="group" aria-label=${this._('Queue views')}>
            ${Object.entries(reviewViews)
              .filter(
                ([view]) =>
                  view !== 'candidates' ||
                  view === this._view ||
                  this._counts?.candidates > 0
              )
              .map(
                ([view, label]) => html`
                  <button
                    type="button"
                    data-view=${view}
                    aria-pressed=${view === this._view}
                    @click=${() => this._switchView(view)}
                  >
                    <md-focus-ring inward></md-focus-ring>
                    ${this._(label)}${this._counts?.[view] != null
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
          ${this._renderError('queue-error')} ${this._renderList()}
        </section>
        <section class="selection" aria-label=${this._('Selected change')}>
          ${this._selected
            ? html`
                <md-text-button class="back" @click=${this._back}
                  >${this._('Back to queue')}</md-text-button
                >
                <h2 tabindex="-1">${card.question}</h2>
                ${selected.type === 'photo' && card.explanation
                  ? html`<p>${card.explanation}</p>`
                  : nothing}
                ${this._renderError('panel-error')}
                ${this._result ? this._renderResult(selected.id) : nothing}
                <div
                  id="details"
                  ?hidden=${this._result?.compact && !this._expanded}
                >
                  ${this._result?.finished
                    ? nothing
                    : this._renderSelected(selected)}
                </div>
              `
            : html`<p>${this._('Select a change to review.')}</p>`}
        </section>
      </div>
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
      ${this._owner
        ? html`<grampsjs-companion-roles
            class=${this._selected ? 'has-selection' : ''}
            .appState=${this.appState}
          ></grampsjs-companion-roles>`
        : ''}
    `
  }

  _renderError(id) {
    if (this._queueError)
      return html`
        <p id=${id} role="alert" tabindex="-1">${this._queueError}</p>
        <md-text-button @click=${() => this._loadQueue(true)}
          >${this._('Retry')}</md-text-button
        >
      `
    return nothing
  }

  _renderList() {
    if (this._queueError && !this._items.length) return nothing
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
        queue
        @companion:claim-moving=${this._guardMove}
        @companion:claim-updated=${this._claimAnswered}
        >${this._answered.has(item.id)
          ? this._nextButton(item.id)
          : nothing}</grampsjs-companion-claim
      >
    </li>`
  }

  _renderRow(item) {
    if (item.guestClaim || item.rosterReview) return this._renderSignUpRow(item)
    if (item.kind === 'identity') return this._renderIdentityRow(item)
    const {introduction} = item
    const card = reviewCard(item, this._.bind(this))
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
          <strong>${card.question}</strong>
          ${card.outcome ? html`<span>${card.outcome}</span>` : nothing}
          ${card.saidDifferent.map(line => html`<span>${line}</span>`)}
          ${card.explanation ? html`<span>${card.explanation}</span>` : nothing}
          ${item.type === 'photo_down' && item.down?.preview
            ? html`<img alt="" src=${item.down.preview} />`
            : item.type === 'photo' && item.photo?.handle
            ? html`<img
                alt=""
                @error=${() => checkImageReading(this.appState)}
                src=${getThumbnailUrl(
                  item.photo.handle,
                  100,
                  false,
                  item.photo.checksum
                )}
              />`
            : nothing}
          ${item.open_disagreements > 0
            ? html`<span class="disagreement-badge"
                >${this._('Disagreement (%s)', item.open_disagreements)}</span
              >`
            : ''}
          ${introduction
            ? html`<span>${introductionSummary(introduction, translate)}</span>`
            : proposal
            ? html`<span>${proposal}</span>`
            : nothing}
          ${renderCompanionParentImpact(item, translate)}
          <span class="row-meta"
            >${introduction
              ? ''
              : html`${companionAuthorName(
                  item.photo?.author ?? item.author ?? item,
                  this._.bind(this)
                )}
                · `} <time datetime=${item.created_at}>${age}</time></span
          >
          ${card.showAgreements
            ? html`<span class="row-meta"
                >${this._(
                  '%s of %s relatives agree',
                  item.agreements.count,
                  item.agreements.needed
                )}</span
              >`
            : nothing}
        </button>
      </li>
    `
  }
}

customElements.define('grampsjs-view-review', GrampsjsViewReview)
