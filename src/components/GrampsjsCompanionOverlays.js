import {css, html, LitElement} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/dialog/dialog.js'
import '@material/web/button/text-button.js'

import {
  canShowFamilyPicture,
  companionAuthorName,
  companionKind,
  companionParentProposal,
  companionStyles,
  focusCompanionMessage,
  isFirstSignInEvidence,
  renderCompanionParentImpact,
  renderAwaitingNotice,
  renderCompanionState,
} from '../companionDisplay.js'
import {invitesKinConfirmation} from '../companionKin.js'
import {deciding, decidesOwnBirth} from '../birthDateReview.js'
import {monthBirthDates} from '../birthDates.js'
import {readFamilyDate} from '../familyDates.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import './GrampsjsCompanionActions.js'
import './GrampsjsCompanionItem.js'

const voting = ['agree', 'take_back']

const dateQualifier = {
  about: 'about %s',
  before: 'before %s',
  after: 'after %s',
  from: 'from %s',
  to: 'until %s',
}
const dateQuality = {estimated: 'estimated %s', calculated: 'calculated %s'}

export function companionFact(item) {
  const [field] = (item.field ?? '').toLowerCase().split('.')
  if (field === 'name') return 'name'
  if (['died', 'death'].includes(field) || item.kind === 'death') return 'death'
  if (['spouse', 'marriage'].includes(field) || item.kind === 'marriage')
    return 'marriage'
  if (field === 'children' || ['birth', 'adoption'].includes(item.kind))
    return 'children'
  if (['born', 'birth'].includes(field)) return 'birth'
  return 'name'
}

const factLabels = {
  name: 'Name',
  death: 'Death',
  birth: 'Birth',
  children: 'Children',
  marriage: 'Marriage',
}

class GrampsjsCompanionOverlays extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      items: {attribute: false},
      slotSummary: {type: Boolean, attribute: 'slot-summary', reflect: true},
      livingBirthday: {type: Boolean},
      kinConfirmation: {type: String},
      _reviewId: {state: true},
      _conflict: {state: true},
      _feedback: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
        }
        ul {
          list-style: none;
          padding: 0;
          margin: 4px 0 10px;
        }
        li {
          padding: 8px 10px;
          margin-bottom: 4px;
          border-inline-start: 3px solid var(--companion-accent);
          background: var(--companion-surface);
          overflow-wrap: anywhere;
        }
        :host([slot-summary]) li {
          padding: 0;
          border: 0;
          background: transparent;
        }
        p {
          margin: 4px 0;
        }
        grampsjs-companion-actions {
          flex: 1 1 auto;
          min-width: 0;
        }
        .controls {
          display: flex;
          align-items: start;
          flex-wrap: wrap;
          gap: 6px;
        }
        md-dialog {
          --md-dialog-container-max-inline-size: min(960px, calc(100vw - 24px));
          --md-dialog-container-min-inline-size: min(640px, calc(100vw - 24px));
        }
      `,
    ]
  }

  constructor() {
    super()
    this.items = []
    this._reviewId = ''
    this._conflict = null
  }

  render() {
    const items =
      this.appState.companionFeatures?.siblings === true
        ? this.items
        : this.items.filter(item => item.kind !== 'sibling')
    if (!items.length && !this._reviewId && !this._feedback) return ''
    return html`
      ${this._feedback
        ? html`<p id="vote-feedback" role="status" tabindex="-1">
            ${this._feedback}
          </p>`
        : ''}
      ${items.length
        ? html` <ul aria-label=${this._('Open suggestions')}>
            ${repeat(
              items,
              item => item.id,
              item => this._renderOverlay(item)
            )}
          </ul>`
        : ''}
      ${this._reviewId
        ? html`
            <md-dialog open @closed=${this._closeReview}>
              <div slot="headline">${this._('Review change')}</div>
              <div slot="content">
                <grampsjs-companion-item
                  .appState=${this.appState}
                  .itemId=${this._reviewId}
                ></grampsjs-companion-item>
              </div>
              <div slot="actions">
                <md-text-button @click=${this._dismissReview}
                  >${this._('Close')}</md-text-button
                >
              </div>
            </md-dialog>
          `
        : ''}
    `
  }

  _birthdaySummary(proposed) {
    if (typeof proposed !== 'string') return ''
    // The companion's authorized display uses an en dash between ISO dates.
    const range = proposed.split(' – ')
    const dashed = range.length === 2
    const {status, ambiguous, dateval, modifier, quality} = readFamilyDate(
      dashed ? `between ${range[0]} and ${range[1]}` : proposed
    )
    if (status !== 'ok' || ambiguous) return ''
    const [day, month, year, , lastDay, lastMonth, lastYear] = dateval
    const format = (month, year) => {
      if (!month) return String(year)
      const date = new Date(0)
      date.setUTCFullYear(year, month - 1, 1)
      return new Intl.DateTimeFormat(this.appState.i18n.lang || 'en', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(date)
    }
    const first = format(month, year)
    let summary = first
    if (lastYear) {
      const last = format(lastMonth, lastYear)
      if (first === last && (day || lastDay)) return ''
      summary = dashed
        ? this._('%s – %s', first, last)
        : this._(
            modifier === 'between' ? 'between %s and %s' : 'from %s to %s',
            first,
            last
          )
    } else if (modifier) {
      // Dropping a day from a bound could move it to a different month.
      if (day) return ''
      summary = this._(dateQualifier[modifier], first)
    }
    return quality ? this._(dateQuality[quality], summary) : summary
  }

  _birthdayQuestion(item, date) {
    return this._(
      '%s changed %s’s birthday to %s. Only close family can see the day. Does %s look right?',
      companionAuthorName(item.author, this._.bind(this)),
      item.person?.name ?? this._('Unknown'),
      date,
      date
    )
  }

  _renderOverlay(item) {
    const translate = this._.bind(this)
    const proposal = companionParentProposal(item, translate)
    const conflict = this._conflict?.id === item.id ? this._conflict : null
    const birthday =
      this.livingBirthday &&
      monthBirthDates(this.appState) &&
      item.field === 'birth.date' &&
      item.actions.includes('agree') &&
      !item.mine &&
      !this.appState.permissions.canEdit
    const date = birthday ? this._birthdaySummary(item.proposed) : ''
    const needsDateDetails = birthday && !date
    const voteActions = needsDateDetails ? ['take_back'] : voting
    const canVote = item.actions.some(action => voteActions.includes(action))
    const confirmation =
      this.kinConfirmation &&
      this.kinConfirmation === item.person?.handle &&
      canShowFamilyPicture(this.appState) &&
      invitesKinConfirmation(item)
    const label = ['parent', 'partner'].includes(item.kind)
      ? companionKind(item.kind)
      : factLabels[companionFact(item)]
    return html`
      <li>
        ${this.slotSummary
          ? ''
          : html`
              <p>
                <strong>${proposal || translate(label)}</strong>
                ${renderCompanionState(item, translate)}
              </p>
              <p>
                ${birthday
                  ? date
                    ? this._birthdayQuestion(item, date)
                    : this._('Only close family can see the day.')
                  : html`
                      ${proposal ? '' : html`${item.proposed} ·`}
                      ${this._(
                        'Suggested by %s',
                        companionAuthorName(item.author, this._.bind(this))
                      )}
                    `}
              </p>
            `}
        ${renderCompanionParentImpact(item, translate)}
        ${confirmation
          ? html`<p>
              ${this._(
                item.kind === 'death'
                  ? 'Can you confirm that %s has died?'
                  : 'Can you confirm this parent for %s?',
                item.person.name
              )}
            </p>`
          : renderAwaitingNotice(item, translate)}
        ${canVote &&
        !birthday &&
        item.source &&
        (this.appState.permissions.canEdit ||
          !isFirstSignInEvidence(item.source))
          ? html`<p>${translate('How they know: %s', item.source)}</p>`
          : ''}
        ${conflict
          ? html`<p role="alert" tabindex="-1">
              ${this._('Revision %s', conflict.revision)} · ${conflict.current}
              · ${this._('Review the current value and decide again.')}
            </p>`
          : ''}
        <div class="controls">
          ${canVote ||
          decidesOwnBirth(item) ||
          item.vote_refusal ||
          Number.isInteger(item.open_disagreements)
            ? html`
                <grampsjs-companion-actions
                  .item=${item}
                  .allowed=${decidesOwnBirth(item)
                    ? [...voteActions, ...deciding]
                    : voteActions}
                  .discussion=${true}
                  .kinConfirmation=${confirmation}
                  .externalSuccess=${true}
                  .appState=${this.appState}
                  @companion:item-updated=${this._showFeedback}
                  @companion:item-conflict=${this._showConflict}
                ></grampsjs-companion-actions>
              `
            : ''}
          ${needsDateDetails || this.appState.permissions.canEdit
            ? html`
                <md-text-button
                  @click=${event =>
                    this._openReview(item.id, event.currentTarget)}
                >
                  ${this._(
                    needsDateDetails
                      ? 'Open the details to see the date'
                      : 'Open review'
                  )}
                </md-text-button>
              `
            : ''}
        </div>
      </li>
    `
  }

  _openReview(id, trigger) {
    this._trigger = trigger
    this._reviewId = id
  }

  _dismissReview() {
    this.renderRoot.querySelector('md-dialog')?.close()
  }

  _closeReview() {
    this._reviewId = ''
    this._trigger?.focus()
  }

  _showConflict(event) {
    this._conflict = event.detail.item
    this._feedback = ''
    focusCompanionMessage(this, '[role="alert"]')
  }

  _showFeedback(event) {
    this._conflict = null
    this._feedback = event.detail.message
    focusCompanionMessage(this, '#vote-feedback')
  }
}

customElements.define('grampsjs-companion-overlays', GrampsjsCompanionOverlays)
