import {css, html, LitElement, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'

import {
  closeMatches,
  knownName,
  namedRelative,
  namedRelatives,
  namesakeYears,
  omittedFacts,
  reviewCard,
  reviewPlace,
} from '../reviewCard.js'
import {personProfileName} from '../personName.js'
import {matchStyles, namesakeChoices, renderChoice} from './companionMatches.js'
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
  failed: ['!', 'Failed'],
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
      _personLinks: {state: true},
      _error: {state: true},
      _stale: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      matchStyles,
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
          margin: 16px 0;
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
        .change p {
          margin: 0 0 16px;
        }
        .namesake a {
          color: var(--companion-accent);
        }
        .namesake summary,
        .namesake-links a,
        .family-link {
          min-height: 44px;
          min-width: 44px;
        }
        .namesake summary {
          cursor: pointer;
          line-height: 1.5;
          padding-block: 10px;
          box-sizing: border-box;
        }
        .namesake-links a,
        .family-link {
          display: flex;
          align-items: center;
          width: fit-content;
          color: var(--companion-accent);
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
        .checks li,
        .notes li {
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
      this._personLinks = null
      this._stale = false
      this._load(true)
    }
  }

  refresh() {
    this._load()
  }

  async _load(focusError = false, conflictItem) {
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
        // A match can change without a new revision. Keep the decision data
        // from the 409 while reloading the family picture and checks.
        if (conflictItem && detail.item.revision === conflictItem.revision)
          detail.item = conflictItem
        this._matchConflict = null
        this._detail = detail
        this._loadPersonLinks(detail.item)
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

  async _loadPersonLinks(item) {
    const {apiGet, auth} = this.appState
    if (
      !apiGet ||
      !this.appState.permissions?.canEdit ||
      !item.namesakes?.length
    )
      return
    const people = [...item.namesakes]
    const choices =
      item.actions?.includes('close') && closeMatches(item).length > 1
    if (item.namesakes_total > 5) people.push(item.person)
    const links = new Map()
    this._personLinks = links
    await Promise.all(
      people.map(async ({handle, can_close: canClose, can_use: canUse}) => {
        try {
          const fields =
            (choices && canClose) || (canUse && people.length > 1)
              ? 'profile=all&keys=gramps_id,profile'
              : 'keys=gramps_id'
          const {data} = await apiGet(
            `/api/people/${encodeURIComponent(handle)}?${fields}`,
            {background: true}
          )
          const {father, mother} = data?.profile?.primary_parent_family ?? {}
          const parents = [father, mother]
            .map(parent => personProfileName(parent, {unnamed: ''}))
            .filter(Boolean)
          const href =
            data?.gramps_id && '/person/' + encodeURIComponent(data.gramps_id)
          const spouse = data?.profile?.families
            ?.flatMap(family => [family.father, family.mother])
            .find(partner => partner?.handle && partner.handle !== handle)
          links.set(handle, {
            href,
            parents,
            gramps_id: data?.gramps_id,
            spouse: personProfileName(spouse, {unnamed: ''}).trim(),
          })
        } catch {
          // A record that cannot be read still has its review label.
        }
      })
    )
    if (this._personLinks === links && this.appState.auth === auth)
      this.requestUpdate()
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
    if (matchConflict) this._loadPersonLinks(item)
    if (this._stale && !placementConflict)
      focusCompanionMessage(this, '.conflict')
    if (this.hideHeading) fireEvent(this, 'companion:review-detail', {item})
    this._load(false, matchConflict ? item : undefined)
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
    const review = this.appState.permissions?.canEdit
    const value = side =>
      (review && item[side] === 'Nothing recorded'
        ? null
        : describeValue(item.field, item[side])?.text) ??
      this._(review ? 'Nothing yet' : 'Nothing recorded')
    const {agreements} = item
    const card = review && reviewCard(item, translate)
    const place = review && reviewPlace(item)
    const quiet = check =>
      ['ok', 'information', 'unknown'].includes(check.status)
    const passed = review && checks?.filter(quiet)
    const author = companionAuthorName(item.author, translate)
    const visible = review ? checks?.filter(check => !quiet(check)) : checks
    return html`
      <div class="item-layout">
        <section class="change">
          ${!this.hideHeading
            ? html`<h2>${card?.question ?? item.person?.name}</h2>`
            : nothing}
          ${review
            ? html`
                ${place?.unlisted
                  ? html`<p>
                      ${this._("This place isn't in the place list.")}
                    </p>`
                  : nothing}
                ${card.explanation ? html`<p>${card.explanation}</p>` : nothing}
                ${card.namesake ? this._renderNamesakes(item) : nothing}
                ${card.outcome ? html`<p>${card.outcome}</p>` : nothing}
                ${card.saidDifferent.map(line => html`<p>${line}</p>`)}
                ${item.state === 'unapplicable'
                  ? renderCompanionState(item, translate)
                  : nothing}
              `
            : html`
                <p class="meta">
                  ${proposal ? '' : html`${this._(companionKind(item.kind))} ·`}
                  ${this._('Revision %s', item.revision)}
                </p>
                ${renderCompanionState(item, translate)}
              `}
          ${card?.namesake
            ? nothing
            : html`<p>
                ${this._('Suggested by %s', author)}
                ${item.author?.relation ? html` · ${item.author.relation}` : ''}
              </p>`}
          ${!this._matchConflict &&
          !card?.exact &&
          !card?.namesake &&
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
                        ${this._('The tree changed after this was suggested.')}
                        ${this._stale
                          ? this._('Review the current value and decide again.')
                          : ''}
                      `}
                </p>
              `
            : ''}
          ${card?.exact ||
          card?.death ||
          card?.namesake ||
          (review && !proposal && value('current') === value('proposed'))
            ? nothing
            : html`<dl class="comparison">
                <div>
                  <dt>${this._(review ? 'The tree says' : 'Current value')}</dt>
                  <dd>${value('current')}</dd>
                </div>
                <div class="proposed">
                  <dt>
                    ${review
                      ? this._('%s suggests', author)
                      : this._('Proposed value')}
                  </dt>
                  <dd>${proposal || place?.name || value('proposed')}</dd>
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
          ${!agreements || (review && !card.showAgreements)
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
                .personLinks=${this._personLinks}
                .matchPerson=${this._matchPerson}
                .externalSuccess=${review && this.hideHeading}
                .passedChecks=${passed?.length
                  ? html`${visible?.length
                        ? nothing
                        : html`<h3>${this._('Checks')}</h3>`}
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
    const translate = this._.bind(this)
    const matches = closeMatches(item)
    const canClose = item.actions?.includes('close') && matches.length
    const family = this._personLinks?.get(item.person?.handle)?.href
    const author = companionAuthorName(item.author, translate)
    const descriptions = {
      child: [
        namedRelative.child,
        '%s suggests adding a child with this name.',
      ],
      parent: [
        namedRelative.parent,
        '%s suggests adding a parent with this name.',
      ],
      spouse: [
        namedRelative.spouse,
        '%s suggests adding a spouse with this name.',
      ],
      sibling: [
        namedRelative.sibling,
        '%s suggests adding a sibling with this name.',
      ],
      other_parent: [
        'The other parent has the same name as',
        '%s suggests adding %s as a child.',
      ],
    }
    const life = person => namesakeYears(person, translate)
    const subject = knownName(item.person?.name, translate)
    const link = person => {
      const name = knownName(person.name, translate)
      const href = this._personLinks?.get(person.handle)?.href
      return href
        ? html`<a href=${href}>${name}</a>`
        : html`<strong>${name}</strong>`
    }
    const render = person => {
      const [existing, suggested] = descriptions[person.role] ?? []
      const years = life(person)
      return html`<p class="namesake">
        ${existing ? translate(existing, subject) : ''}
        ${link(person)}${years ? ', ' + years : ''}.${suggested
          ? ' ' +
            translate(
              suggested,
              author,
              knownName(item.proposed_name, translate)
            )
          : ''}
      </p>`
    }
    const choices = canClose && matches.length > 1
    const others = choices
      ? item.namesakes.filter(person => !matches.includes(person))
      : item.namesakes
    const count = others.length ? matches.length : item.namesakes_total
    const linked =
      choices &&
      matches.filter(person => this._personLinks?.get(person.handle)?.href)
    return html`
      ${item.namesakes_total > 5
        ? html`<p>
            ${translate(
              'There are %s people with this name in the family.',
              item.namesakes_total
            )}
            ${family
              ? html`<a class="family-link" href=${family}
                  >${translate('Look at the family first.')}</a
                >`
              : translate('Look at the family first.')}
          </p>`
        : nothing}
      ${choices
        ? html`
            <p class="namesake">
              ${translate(
                namedRelatives[matches[0].role],
                subject,
                count,
                knownName(
                  item.proposed_name?.trim() || matches[0].name,
                  translate
                )
              )}
              ${translate('%s suggests adding another.', author)}
            </p>
            <ul class="matches">
              ${namesakeChoices(matches, translate, this._personLinks).map(
                person =>
                  renderChoice(this, person, {
                    life: person.life,
                    more: person.detail,
                    enabled: true,
                    checked: this._matchPerson === person.handle,
                    choose: () => {
                      this._matchPerson = person.handle
                    },
                  })
              )}
            </ul>
            ${linked.length
              ? html`<details class="namesake namesake-links">
                  <summary>${translate('View people')}</summary>
                  ${linked.map(
                    person => html`<a
                      href=${this._personLinks.get(person.handle).href}
                    >
                      ${knownName(person.name, translate)}${life(person)
                        ? ', ' + life(person)
                        : ''}
                    </a>`
                  )}
                </details>`
              : nothing}
          `
        : nothing}
      ${others.map(render)}
      ${canClose && item.unmatched?.length
        ? html`<p>
            ${translate(
              "If you choose Same person, this isn't added: %s.",
              omittedFacts(item, translate)
            )}
          </p>`
        : nothing}
    `
  }

  _renderCheck({status, text}) {
    const [mark, label] = checkMarks[status] ?? checkMarks.failed
    return html`<li>
      <span class="mark" data-status=${status} aria-hidden="true">${mark}</span>
      <span><strong>${this._(label)}</strong> · ${text}</span>
    </li>`
  }
}

customElements.define('grampsjs-companion-item', GrampsjsCompanionItem)
