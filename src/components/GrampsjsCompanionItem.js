import {css, html, LitElement, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'

import {reviewCard} from '../reviewCard.js'
import {fireEvent} from '../util.js'
import {describeValue} from '../chatProposal.js'
import {companionItemPath, companionRequest} from '../companionApi.js'
import {
  acceptConflictMessage,
  companionAuthorName,
  companionErrorMessage,
  companionKind,
  companionParentProposal,
  companionStyles,
  focusCompanionMessage,
  renderCompanionParentImpact,
  renderCompanionState,
  renderAwaitingNotice,
  renderParkNotice,
  votesRestartMessage,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import './GrampsjsCompanionActions.js'
import './GrampsjsCompanionFamily.js'
import './GrampsjsCompanionIntroduction.js'

const checkMarks = {
  ok: ['✓', 'OK'],
  warning: ['!', 'Warning'],
  information: ['i', 'Information'],
  unknown: ['?', 'Unknown'],
}

const confidence = ['Very Low', 'Low', 'Normal', 'High', 'Very High']

class GrampsjsCompanionItem extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      itemId: {type: String, attribute: 'item-id'},
      report: {type: Boolean},
      hideHeading: {type: Boolean},
      _detail: {state: true},
      _matchConflict: {state: true},
      _matchPerson: {state: true},
      _error: {state: true},
      _stale: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
          min-width: 0;
          overflow-wrap: anywhere;
        }
        .item-layout {
          display: grid;
          grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
          grid-template-rows: auto 1fr;
          grid-template-areas: 'change family' 'change checks';
          gap: 16px 24px;
          align-items: start;
        }
        .change {
          grid-area: change;
        }
        .checks {
          grid-area: checks;
        }
        grampsjs-companion-family {
          grid-area: family;
        }
        h2,
        h3 {
          margin: 0 0 10px;
        }
        .meta {
          color: var(--companion-muted);
        }
        .comparison,
        .evidence {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 8px;
        }
        .comparison div {
          border: 1px solid var(--companion-border);
          background: var(--companion-surface);
          padding: 10px 12px;
          border-radius: 6px;
        }
        dt {
          color: var(--companion-muted);
          font-size: 0.875em;
          margin-bottom: 4px;
        }
        dd {
          margin: 0;
          white-space: pre-wrap;
        }
        .conflict {
          padding: 10px 12px;
          border-inline-start: 4px solid currentColor;
          background: var(--companion-surface);
        }
        .dots {
          color: inherit;
          letter-spacing: 4px;
        }
        .namesake {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 8px;
          min-height: 44px;
        }
        .namesake input {
          margin: 0;
          min-width: 44px;
          min-height: 44px;
          accent-color: var(--companion-accent);
        }
        ul {
          padding-inline-start: 1.25em;
        }
        .checks ul,
        .notes ul {
          list-style: none;
          padding: 0;
          margin: 0;
        }
        .notes {
          margin-bottom: 16px;
        }
        li {
          padding-block: 6px;
          border-bottom: 1px solid var(--companion-border);
        }
        .checks li {
          display: grid;
          grid-template-columns: 1.4em minmax(0, 1fr);
          gap: 4px;
        }
        .mark {
          font-weight: bold;
          color: inherit;
        }

        @media (max-width: 900px) {
          .item-layout {
            grid-template-columns: minmax(0, 1fr);
            grid-template-rows: auto;
            grid-template-areas: 'change' 'checks' 'family';
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this.itemId = ''
    this._detail = null
    this._error = ''
    this._stale = false
    this._request = 0
  }

  willUpdate(changed) {
    if (
      changed.has('itemId') ||
      changed.has('report') ||
      (changed.has('appState') &&
        changed.get('appState')?.auth !== this.appState.auth)
    ) {
      this._detail = null
      this._matchConflict = null
      this._matchPerson = null
      this._stale = false
      this._load(true)
    }
  }

  async _load(focusError = false) {
    const request = ++this._request
    const {itemId, report} = this
    this._error = ''
    if (!itemId || !this.appState.auth) return
    try {
      const detail = await companionRequest(
        this.appState.auth,
        report
          ? `/reports/${encodeURIComponent(itemId.replace(/^report-/, ''))}`
          : companionItemPath(itemId)
      )
      if (
        request !== this._request ||
        itemId !== this.itemId ||
        report !== this.report
      )
        return
      if (
        report ||
        detail.item.revision >= (this._detail?.item.revision ?? 0)
      ) {
        if (
          this._matchConflict &&
          detail.item.revision === this._detail?.item.revision &&
          ((this._matchConflict === 'namesake' &&
            !detail.item.namesakes?.length) ||
            (this._matchConflict === 'match_changed' && detail.item.already))
        )
          return
        this._matchConflict = null
        this._detail = detail
        if (this.hideHeading && !report)
          fireEvent(this, 'companion:review-detail', {item: detail.item})
      }
    } catch (error) {
      if (
        request === this._request &&
        itemId === this.itemId &&
        report === this.report
      ) {
        this._error = companionErrorMessage(error, this._.bind(this))
        if (focusError) focusCompanionMessage(this, '#detail-error')
      }
    }
  }

  _updatedItem(event) {
    const {
      item,
      matchConflict,
      acceptConflict,
      votesRestarted,
      placementConflict,
      undoMessage,
    } = event.detail
    if (item.id !== this.itemId) return
    this._matchConflict = matchConflict
    this._matchPerson = null
    this._stale =
      !matchConflict && event.type === 'companion:item-conflict'
        ? {acceptConflict, votesRestarted, placementConflict, undoMessage}
        : null
    this._detail = this._stale ? {item} : {...this._detail, item}
    if (this._stale && !placementConflict)
      focusCompanionMessage(this, '.conflict')
    if (this.hideHeading) fireEvent(this, 'companion:review-detail', {item})
    this._load()
  }

  render() {
    return html`
      ${this._error
        ? html`<p id="detail-error" role="alert" tabindex="-1">
            ${this._error}
          </p>`
        : ''}
      ${this._detail
        ? this.report
          ? this._renderReport(this._detail.item ?? this._detail.report)
          : this._renderItem(this._detail)
        : this.itemId && !this._error
        ? html`<p role="status">${this._('Loading…')}</p>`
        : ''}
    `
  }

  _renderReport(report) {
    const {person, created_at: createdAt} = report
    const date = Date.parse(createdAt)
    return html`
      <dl>
        <dt>${this._('Applicant')}</dt>
        <dd>
          ${companionAuthorName(report.author ?? report, this._.bind(this))}
        </dd>
        <dt>${this._('Reported relationship')}</dt>
        <dd>${report.proposed ?? report.note}</dd>
        ${person?.name
          ? html`<dt>${this._('Person')}</dt>
              <dd>
                ${person.name}${person.years ? html` · ${person.years}` : ''}
              </dd>`
          : ''}
        ${Number.isFinite(date)
          ? html`<dt>${this._('Created')}</dt>
              <dd>
                <time datetime=${createdAt}>
                  ${new Intl.DateTimeFormat(this.appState.i18n.lang || 'en', {
                    dateStyle: 'medium',
                  }).format(date)}
                </time>
              </dd>`
          : ''}
      </dl>
      ${this.appState.permissions?.canEdit
        ? html`<grampsjs-companion-introduction
            .appState=${this.appState}
            .entry=${report}
          ></grampsjs-companion-introduction>`
        : nothing}
    `
  }

  _renderItem({item, context, checks, disagreements, discussion, placement}) {
    const translate = this._.bind(this)
    const proposal = companionParentProposal(item, translate)
    // The journal values are display-ready text. Use the same field-value
    // descriptors as the transaction change rows.
    const value = side =>
      describeValue(item.field, item[side])?.text ?? this._('Nothing recorded')
    const {agreements} = item
    const review = this.appState.permissions?.canEdit
    const card = review && reviewCard(item, translate)
    const passed = review && checks?.filter(check => check.status === 'ok')
    const visible = review
      ? checks?.filter(check => check.status !== 'ok')
      : checks
    return html`
      <div class="item-layout">
        <section class="change">
          ${!this.hideHeading
            ? html`<h2>${card?.question ?? item.person?.name}</h2>`
            : nothing}
          ${review
            ? html`
                ${card.explanation ? html`<p>${card.explanation}</p>` : nothing}
                ${card.namesake ? this._renderNamesakes(item) : nothing}
                ${item.state === 'unapplicable'
                  ? renderCompanionState(item, translate)
                  : nothing}
                ${item.closed_reason === 'already_in_tree'
                  ? html`<p>${this._('Already in the tree')}</p>`
                  : nothing}
              `
            : html`
                <p class="meta">
                  ${proposal ? '' : html`${this._(companionKind(item.kind))} ·`}
                  ${this._('Revision %s', item.revision)}
                </p>
                ${renderCompanionState(item, translate)}
              `}
          <p>
            ${this._(
              'Suggested by %s',
              companionAuthorName(item.author, translate)
            )}
            ${item.author?.relation ? html` · ${item.author.relation}` : ''}
          </p>
          ${!this._matchConflict &&
          !card?.exact &&
          (this._stale || item.conflict)
            ? html`
                <p
                  class="conflict"
                  role=${this._stale?.placementConflict ? nothing : 'alert'}
                  tabindex="-1"
                >
                  ${this._stale?.undoMessage
                    ? this._stale.undoMessage
                    : this._stale?.acceptConflict
                    ? this._(acceptConflictMessage) +
                      (this._stale.votesRestarted
                        ? ` ${this._(votesRestartMessage)}`
                        : '')
                    : html`
                        ${review
                          ? nothing
                          : html`${this._('Revision %s', item.revision)} ·`}
                        ${this._('The current value has changed.')}
                        ${this._stale
                          ? this._('Review the current value and decide again.')
                          : ''}
                      `}
                </p>
              `
            : ''}
          ${card?.exact || card?.death
            ? nothing
            : html`<dl class="comparison">
                <div>
                  <dt>${this._('Current value')}</dt>
                  <dd>${value('current')}</dd>
                </div>
                <div class="proposed">
                  <dt>${this._('Proposed value')}</dt>
                  <dd>${proposal || value('proposed')}</dd>
                </div>
              </dl>`}
          ${renderCompanionParentImpact(item, translate)}
          <dl class="evidence">
            <div>
              <dt>${this._('Source')}</dt>
              <dd>${item.source || this._('Unknown')}</dd>
            </div>
            <div>
              <dt>${this._('Confidence')}</dt>
              <dd>${this._(confidence[item.confidence] ?? 'Unknown')}</dd>
            </div>
          </dl>
          ${!agreements || card?.death || card?.exact
            ? nothing
            : html`<p>
                <span class="dots" aria-hidden="true"
                  >${Array.from({length: agreements.needed}, (_, i) =>
                    i < agreements.count ? '●' : '○'
                  ).join('')}</span
                >
                ${this._(
                  review ? '%s of %s relatives agree' : '%s of %s agreements',
                  agreements.count,
                  agreements.needed
                )}
                ${agreements.names?.length
                  ? html`<span class="meta">
                      · ${agreements.names.join(', ')}</span
                    >`
                  : ''}
              </p>`}
          ${review && item.parked
            ? html`<p>
                ${this._('Come back on %s.', item.parked.until)}
                ${item.parked.reason}
              </p>`
            : renderParkNotice(item.parked, translate)}
          ${review ? nothing : renderAwaitingNotice(item, translate)}
          ${!review && item.notes?.length
            ? html`
                <section class="notes">
                  <h3>${this._('Notes')}</h3>
                  <ul>
                    ${item.notes.map(
                      note =>
                        html`<li>
                          <strong>${note.by}</strong> · ${note.text}
                        </li>`
                    )}
                  </ul>
                </section>
              `
            : ''}
          ${keyed(
            item.id,
            html`
              <grampsjs-companion-actions
                .appState=${this.appState}
                .item=${item}
                .discussion=${true}
                .discussionCapabilities=${discussion}
                .disagreements=${disagreements}
                .parentPlacement=${placement}
                .matchPerson=${this._matchPerson}
                .externalSuccess=${review && this.hideHeading}
                .passedChecks=${passed?.length
                  ? html`<h3>${this._('Checks')}</h3>
                      <ul>
                        ${passed.map(check => this._renderCheck(check))}
                      </ul>`
                  : nothing}
                @companion:item-updated=${this._updatedItem}
                @companion:item-conflict=${this._updatedItem}
                @companion:discussion-changed=${() => this._load()}
              ></grampsjs-companion-actions>
            `
          )}
        </section>
        <section class="checks">
          ${!review || visible?.length
            ? html`<h3>
                ${this._(review ? 'Checks' : 'Plausibility checks')}
              </h3>`
            : nothing}
          ${visible?.length
            ? html`<ul>
                ${visible.map(check => this._renderCheck(check))}
              </ul>`
            : review
            ? nothing
            : html`<p>${this._('No checks available.')}</p>`}
        </section>
        <grampsjs-companion-family
          .appState=${this.appState}
          .context=${context}
        ></grampsjs-companion-family>
      </div>
    `
  }

  _renderNamesakes(item) {
    const facts = {
      birth: 'Birth',
      death: 'Death',
      place: 'Place',
      other_parent: 'Other parent',
      gender: 'Gender',
    }
    return html`
      <ul>
        ${item.namesakes.map(
          person => html`<li>
            <label class="namesake">
              ${item.namesakes.length > 1 && item.actions?.includes('close')
                ? html`<input
                    type="radio"
                    name="namesake"
                    value=${person.handle}
                    .checked=${this._matchPerson === person.handle}
                    @change=${() => {
                      this._matchPerson = person.handle
                    }}
                  />`
                : nothing}
              <strong>${person.name}</strong>
              ${[person.birth_year, person.death_year]
                .filter(year => year != null)
                .join('–')}
            </label>
          </li>`
        )}
      </ul>
      ${item.unmatched?.length
        ? html`<p>
            ${this._('Same person leaves out these details.')}
            ${item.unmatched.map(key => this._(facts[key])).join(', ')}
          </p>`
        : nothing}
    `
  }

  _renderCheck({status, text}) {
    const [mark, label] = checkMarks[status] ?? checkMarks.unknown
    return html`<li>
      <span class="mark" data-status=${status} aria-hidden="true">${mark}</span>
      <span><strong>${this._(label)}</strong> · ${text}</span>
    </li>`
  }
}

customElements.define('grampsjs-companion-item', GrampsjsCompanionItem)
