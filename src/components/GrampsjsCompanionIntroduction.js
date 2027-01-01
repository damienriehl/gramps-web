import {css, html, LitElement, nothing} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/text-button.js'

import {matchStyles, renderMatch, renderAddLink} from './companionMatches.js'
import {reviewerSuggestions, suggestionReasons} from '../companionJoin.js'
import {renderPersonSuggestion} from './GrampsjsCompanionSuggest.js'
import {companionRequest} from '../companionApi.js'
import {
  companionErrorMessage,
  companionStyles,
  focusCompanionMessage,
  guardsFamilyPlacement,
} from '../companionDisplay.js'
import {
  introductionRelationships,
  isIntroduction,
} from '../companionIntroduction.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent, objectDescription} from '../util.js'
import './GrampsjsFormSelectObject.js'

class GrampsjsCompanionIntroduction extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      entry: {attribute: false},
      _relativeHref: {state: true},
      _likely: {state: true},
      _adding: {state: true},
      _receipt: {state: true},
      _waiting: {state: true},
      _linking: {state: true},
      _confirmingDone: {state: true},
      _person: {state: true},
      _busy: {state: true},
      _error: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      companionOnboardingStyles,
      matchStyles,
      css`
        article {
          max-width: 40rem;
          overflow-wrap: anywhere;
        }

        .note {
          white-space: pre-wrap;
        }

        .pick-person {
          margin-top: 16px;
        }

        a {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
          min-width: 44px;
          color: var(--companion-accent);
        }
      `,
    ]
  }

  willUpdate(changed) {
    const previous = changed.get('appState')
    if (
      changed.has('entry') ||
      (changed.has('appState') && previous?.auth !== this.appState.auth)
    ) {
      this._linking = false
      this._confirmingDone = false
      this._person = null
      this._error = ''
      this._relativeHref = ''
      this._likely = undefined
      this._request = (this._request ?? 0) + 1
      this._adding = null
      this._receipt = ''
      this._waiting = null
      this._include = null
      if (this.entry && isIntroduction(this.entry)) {
        this._loadRelative()
        if (this.entry.state !== 'done' && this.appState.permissions?.canEdit)
          this._loadLikely()
      }
    }
  }

  async _loadLikely() {
    const {entry} = this
    const {auth} = this.appState
    const request = ++this._request
    this._likely = undefined
    const include = this._include
      ? '?include=' + encodeURIComponent(this._include)
      : ''
    try {
      const {people} = await companionRequest(
        auth,
        `/introductions/${encodeURIComponent(entry.id)}/likely${include}`
      )
      if (
        request !== this._request ||
        entry !== this.entry ||
        auth !== this.appState.auth
      )
        return
      this._likely = reviewerSuggestions({
        suggestions: people.map(row =>
          row.person
            ? row
            : {person: row, taken: row.taken, reasons: row.reasons}
        ),
      }).people.slice(0, 5)
    } catch (error) {
      if (
        request === this._request &&
        entry === this.entry &&
        auth === this.appState.auth
      )
        this._likely = error.status === 404 ? undefined : null
    }
  }

  _choose(person) {
    this._person = person
    this._error = ''
    this._linking = false
    focusCompanionMessage(this, '#confirm-link')
  }

  get _taken() {
    return this._likely?.some(
      ({person, taken}) => taken && person.handle === this._person?.handle
    )
  }

  _renderLikely() {
    if (!isIntroduction(this.entry)) return nothing
    const {relative, relation} = this.entry
    const add = {
      mother: 'child',
      father: 'child',
      husband: 'spouse',
      wife: 'spouse',
      son: 'parent',
      daughter: 'parent',
    }[relation]
    return html`
      ${this._receipt
        ? html`<p role="status" tabindex="-1" id="add-result">
            ${this._receipt}
            ${this._waiting
              ? html`<a href="/review/${encodeURIComponent(this._waiting)}"
                  >${this._('Review the suggestion')}</a
                >`
              : nothing}
          </p>`
        : nothing}
      ${this._likely?.length
        ? html`<ul class="matches">
            ${this._likely.map(({person, reasons, taken}) =>
              renderMatch(
                this,
                person,
                [
                  ...reasons.map(reason => this._(suggestionReasons[reason])),
                  taken && this._('This person already has an account.'),
                ],
                !taken && !this._busy
              )
            )}
          </ul>`
        : nothing}
      ${this._person && !this._linking && !this._taken
        ? html`<md-filled-button
            id="confirm-link"
            ?disabled=${this._busy}
            @click=${() => this._done(this._person.handle)}
            >${this._('Link to %s', this._person.name)}</md-filled-button
          >`
        : nothing}
      ${this._likely === null
        ? html`<p role="status">
              ${this._('Suggestions could not be loaded.')}
            </p>
            <md-text-button id="retry-likely" @click=${this._loadLikely}
              >${this._('Try again')}</md-text-button
            >`
        : nothing}
      ${this._likely?.length === 0
        ? html`<p role="status">${this._('No likely match in the tree.')}</p>`
        : nothing}
      ${add &&
      (add !== 'parent' || guardsFamilyPlacement(this.appState)) &&
      this._relativeHref &&
      this._likely &&
      !this._receipt
        ? renderAddLink(
            this,
            {
              name: relative.name,
              grampsId: decodeURIComponent(this._relativeHref.split('/').pop()),
            },
            add,
            this._prepare,
            this._likely.length === 0 && !this._linking && !this._person
          )
        : nothing}
    `
  }

  async _prepare(event) {
    event.preventDefault()
    const {entry} = this
    const {auth, apiGet} = this.appState
    if (this._busy) return
    this._error = ''
    this._busy = true
    try {
      const {data} = await apiGet(
        `/api/people/${encodeURIComponent(entry.relative.handle)}?profile=all`,
        {background: true}
      )
      if (entry !== this.entry || auth !== this.appState.auth) return
      if (data?.handle !== entry.relative.handle) throw new Error()
      this._adding = data
      focusCompanionMessage(this, '#add-heading')
    } catch {
      if (entry === this.entry && auth === this.appState.auth) {
        this._error = this._('Could not load this person. Try again.')
        focusCompanionMessage(this, '#introduction-error')
      }
    } finally {
      this._busy = false
    }
  }

  _returnFromAdd({detail}) {
    this._adding = null
    if (!detail) {
      focusCompanionMessage(this, '#add-person')
      return
    }
    const {result, message} = detail
    this._receipt = message
    this._waiting = result.waiting ? result.item.id : null
    if (result.applied || result.item.state === 'applied') {
      this._include =
        'created' in result
          ? result.created
          : result.person?.handle ??
            result.item.new_person?.handle ??
            result.item.already?.person?.handle
      this._loadLikely()
    }
    focusCompanionMessage(this, '#add-result')
  }

  async _loadRelative() {
    const {entry} = this
    const {auth, apiGet} = this.appState
    const handle = entry.relative?.handle
    if (!handle) return
    try {
      const result = await apiGet(
        `/api/people/${encodeURIComponent(handle)}?keys=gramps_id`,
        {background: true}
      )
      const id = result.data?.gramps_id
      if (id && this.entry === entry && this.appState.auth === auth) {
        this._relativeHref = `/person/${encodeURIComponent(id)}`
      }
    } catch {
      // A relative whose record is no longer readable has no page link.
    }
  }

  _renderMessage({name, relative, relation, birth_year: year, note}) {
    const relativeName = relative?.name ?? this._('Unknown')
    const sentence = introductionRelationships[relation]?.sentence
    return html`
      <p>${this._('%s says:', name)} ${this._(sentence, relativeName)}</p>
      ${this._relativeHref
        ? html`<a href=${this._relativeHref}
            >${this._('View %s', relativeName)}</a
          >`
        : nothing}
      ${year == null ? nothing : html`<p>${this._('Born %s.', year)}</p>`}
      ${note ? html`<p class="note">${this._('Note: %s', note)}</p>` : nothing}
    `
  }

  render() {
    const {entry} = this
    if (!entry) return nothing
    return html`
      <article aria-busy=${Boolean(this._busy)}>
        ${isIntroduction(entry) ? this._renderMessage(entry) : nothing}
        ${this._error
          ? html`<p id="introduction-error" role="alert" tabindex="-1">
              ${this._error}
            </p>`
          : nothing}
        ${entry.state !== 'done' && this.appState.permissions?.canEdit
          ? this._renderActions()
          : nothing}
      </article>
    `
  }

  _renderActions() {
    if (this._adding)
      return html` <h3 id="add-heading" tabindex="-1">
          ${this._('Add %s', this.entry.name)}
        </h3>
        <div
          @companion:add-finished=${this._returnFromAdd}
          @companion:add-cancelled=${this._returnFromAdd}
        >
          ${renderPersonSuggestion(this.appState, this._adding, this.entry)}
        </div>`
    if (this._confirmingDone) {
      const name =
        this.entry.name || this.entry.display_name || this._('Unknown')
      return html`
        <p id="finish-without-link" tabindex="-1">
          ${this._(
            'Finish without linking %s? They will be asked to search again.',
            name
          )}
        </p>
        <div class="actions">
          <md-filled-button
            id="confirm-done"
            aria-describedby="finish-without-link"
            ?disabled=${this._busy}
            @click=${() => this._done(null)}
            >${this._('Finish without linking')}</md-filled-button
          >
          <md-text-button
            id="cancel-done"
            ?disabled=${this._busy}
            @click=${() => {
              this._confirmingDone = false
              this._error = ''
              focusCompanionMessage(this, '#mark-done')
            }}
            >${this._('Cancel')}</md-text-button
          >
        </div>
      `
    }
    if (this._linking) {
      return html`
        ${this._renderLikely()}
        <div class="pick-person">
          <h3 id="link-heading" tabindex="-1">
            ${this._(
              isIntroduction(this.entry)
                ? 'Search the tree'
                : 'Link to a person'
            )}
          </h3>
          <grampsjs-form-select-object
            .appState=${this.appState}
            objectType="person"
            label=${this._('Choose a person')}
            ?disabled=${this._busy}
            @select-object:changed=${({detail}) => {
              this._person = detail.objects[0]?.object
              this._error = ''
            }}
          ></grampsjs-form-select-object>
          ${this._taken
            ? html`<p role="status">
                ${this._('This person already has an account.')}
              </p>`
            : this._person
            ? html`<p id="link-person-name">
                ${this._(
                  'Link this account to %s?',
                  this._person.name ||
                    objectDescription(
                      'person',
                      this._person,
                      this.appState.i18n.strings
                    )
                )}
              </p>`
            : nothing}
          <div class="actions">
            <md-filled-button
              id="confirm-link"
              aria-describedby=${this._person ? 'link-person-name' : nothing}
              ?disabled=${this._busy || !this._person?.handle || this._taken}
              @click=${() => this._done(this._person?.handle)}
              >${this._('Confirm')}</md-filled-button
            >
            <md-text-button
              ?disabled=${this._busy}
              @click=${() => {
                this._linking = false
                this._person = null
                this._error = ''
                focusCompanionMessage(this, '#link-person')
              }}
              >${this._('Cancel')}</md-text-button
            >
          </div>
        </div>
      `
    }
    return html`
      ${this._renderLikely()}
      <div class="actions">
        <md-text-button
          id="link-person"
          ?disabled=${this._busy}
          @click=${() => {
            this._linking = true
            this._person = null
            this._error = ''
            focusCompanionMessage(this, '#link-heading')
          }}
          >${this._(
            isIntroduction(this.entry) ? 'Search the tree' : 'Link to a person'
          )}</md-text-button
        >
        <md-text-button
          id="mark-done"
          ?disabled=${this._busy}
          @click=${() => {
            if (!isIntroduction(this.entry)) {
              this._done(null)
              return
            }
            this._confirmingDone = true
            this._error = ''
            focusCompanionMessage(this, '#finish-without-link')
          }}
          >${this._(
            isIntroduction(this.entry) ? 'Finish without linking' : 'Mark done'
          )}</md-text-button
        >
      </div>
    `
  }

  async _done(person) {
    const {entry} = this
    const {auth, permissions} = this.appState
    if (
      !permissions?.canEdit ||
      this._busy ||
      !entry ||
      entry.state === 'done' ||
      person === undefined ||
      (person && this._taken)
    )
      return
    const session = auth?.session
    const isCurrent = () =>
      this.isConnected &&
      this.entry === entry &&
      this.appState.auth === auth &&
      auth?.session === session
    this._busy = true
    this._error = ''
    try {
      await companionRequest(
        auth,
        `/introductions/${encodeURIComponent(entry.id)}/done`,
        {
          method: 'POST',
          body: {person},
        }
      )
      if (isCurrent()) {
        const name =
          entry.name ||
          entry.display_name ||
          entry.person?.name ||
          this._('A relative')
        const linked =
          this._person?.name ||
          (this._person &&
            objectDescription(
              'person',
              this._person,
              this.appState.i18n.strings
            ))
        const message = person
          ? this._("You linked %s's sign-in to %s.", name, linked)
          : this._('You finished the review for %s.', name)
        fireEvent(this, 'companion:introduction-done', {message})
      }
    } catch (error) {
      if (!isCurrent()) return
      this._error =
        error.status === 409 && person
          ? this._(
              'Could not link this account to that person. Check for an existing link or choose a different person.'
            )
          : companionErrorMessage(error, this._.bind(this))
      focusCompanionMessage(this, '#introduction-error')
    } finally {
      this._busy = false
    }
  }
}

customElements.define(
  'grampsjs-companion-introduction',
  GrampsjsCompanionIntroduction
)
