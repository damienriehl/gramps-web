import {css, html, nothing} from 'lit'
import {mdiCheck, mdiMagnify} from '@mdi/js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {companionRequest} from '../companionApi.js'
import {
  companionPlacement,
  companionStyles,
  focusCompanionMessage,
  renderCompanionPlacement,
  renderCompanionPlacementGuidance,
  renderCompanionState,
  suggestionConfirmation,
} from '../companionDisplay.js'
import {CompanionStepHistory} from '../companionStepHistory.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {fireEvent, objectDescription} from '../util.js'
import '../components/GrampsjsFormSelectObject.js'
import '../components/GrampsjsIcon.js'
import {GrampsjsView} from './GrampsjsView.js'

// The choice describes the selected person. The wire value describes the
// signed-in person, as expected by the companion's existing write-in route.
const relationships = {
  mother: {label: 'Mother', sentence: '%s is my mother.', relation: 'child'},
  father: {label: 'Father', sentence: '%s is my father.', relation: 'child'},
  son: {label: 'Son', sentence: '%s is my son.', relation: 'parent'},
  daughter: {
    label: 'Daughter',
    sentence: '%s is my daughter.',
    relation: 'parent',
  },
  husband: {
    label: 'Husband',
    sentence: '%s is my husband.',
    relation: 'spouse',
  },
  wife: {label: 'Wife', sentence: '%s is my wife.', relation: 'spouse'},
  brother: {
    label: 'Brother',
    sentence: '%s is my brother.',
    relation: 'sibling',
  },
  sister: {label: 'Sister', sentence: '%s is my sister.', relation: 'sibling'},
  other: {
    label: 'Other relative',
    sentence: '%s is a relative of mine.',
    relation: 'other',
  },
}

class GrampsjsViewIdentity extends GrampsjsView {
  static get styles() {
    return [
      companionStyles,
      companionOnboardingStyles,
      css`
        .candidates {
          display: grid;
          gap: 8px;
          margin-block: 0 20px;
          padding: 0;
          list-style: none;
        }

        .candidate {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 8px 12px;
          border: 1px solid var(--md-sys-color-outline-variant);
          border-radius: 4px;
        }

        section {
          margin-block: 20px;
        }

        fieldset {
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 4px;
        }

        .radio-choices {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          min-inline-size: 0;
        }

        .radio-choices label {
          position: relative;
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          min-height: 44px;
          min-width: 44px;
          padding-inline: 14px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 22px;
          color: var(--md-sys-color-on-surface);
          cursor: pointer;
        }

        .radio-choices input {
          appearance: none;
          position: absolute;
          inset: 0;
          margin: 0;
          opacity: 0;
          cursor: inherit;
        }

        .radio-choices label:has(input:checked) {
          background: var(--md-sys-color-primary-container);
          color: var(--md-sys-color-on-primary-container);
        }

        .radio-choices label:has(input:focus-visible) {
          outline: 3px solid var(--companion-accent);
          outline-offset: 2px;
        }

        .radio-choices label:not(:has(input:checked)) grampsjs-icon {
          display: none;
        }

        .radio-choices label:has(input:disabled) {
          cursor: default;
        }

        [aria-invalid='true'],
        fieldset[aria-describedby='identity-error'] {
          border-color: var(--md-sys-color-error);
        }

        grampsjs-form-select-object {
          --md-filled-button-container-height: 44px;
          --md-outlined-button-container-height: 44px;
          --md-filled-text-field-input-text-size: 16px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _matchedPerson: {state: true},
      _step: {state: true},
      _draft: {state: true},
      _relative: {state: true},
      _relation: {state: true},
      _placement: {state: true},
      _busy: {state: true},
      _submitted: {state: true},
      _submitError: {state: true},
      _invalidInput: {state: true},
      _confirmation: {state: true},
    }
  }

  constructor() {
    super()
    this._history = new CompanionStepHistory(this, step => {
      this._step = step
      this._submitError = ''
      this._invalidInput = null
      this._placement = null
      if (!step) {
        this._draft = null
        this._relative = null
        this._relation = null
      }
      const target = {
        confirm: this._draft
          ? '#relationship-confirmation'
          : '#relationship-heading',
        relationship: '#relationship-heading',
        'write-in': '#write-in-heading',
      }[step]
      focusCompanionMessage(this, target ?? '#search-heading')
    })
  }

  firstUpdated() {
    super.firstUpdated()
    this.renderRoot.querySelector('h1')?.focus()
  }

  updated(changed) {
    super.updated(changed)
    if (this._retrying && changed.has('appState')) {
      this._retrying = false
      focusCompanionMessage(
        this,
        '#identity-load-error, #identity-result, #search-heading'
      )
    }
  }

  renderContent() {
    const {identity} = this.appState
    const pending =
      this._submitted ||
      identity?.writeInPending ||
      identity?.report ||
      identity?.claim?.state === 'claimed'
    const verified =
      identity?.verified_link || identity?.claim?.state === 'confirmed'
    return html`
      <div class="onboarding" aria-busy=${!!this._busy}>
        <h1 tabindex="-1">${this._("Let's find you in the tree.")}</h1>
        ${this._renderIdentity(identity, pending, verified)}
        <div class="actions">
          <md-text-button
            id="leave"
            aria-describedby=${pending || verified
              ? nothing
              : 'skip-explanation'}
            ?disabled=${this._busy}
            @click=${this._done}
          >
            ${this._(pending || verified ? 'Browse the tree' : 'Skip for now')}
          </md-text-button>
        </div>
        ${pending || verified
          ? ''
          : html`<p id="skip-explanation">
              ${this._('You can look around now and do this later.')}
            </p>`}
      </div>
    `
  }

  _renderIdentity(identity, pending, verified) {
    if (identity === undefined) {
      return html`<p role="status">${this._('Loading…')}</p>`
    }
    if (identity === null) {
      return html`
        <p id="identity-load-error" role="alert" tabindex="-1">
          ${this._('Could not load identity matching.')}
        </p>
        <md-outlined-button @click=${this._retryIdentity}>
          ${this._('Try again')}
        </md-outlined-button>
      `
    }
    if (verified) {
      return html`<p id="identity-result" role="status" tabindex="-1">
        ${this._('Your identity has been confirmed.')}
      </p>`
    }
    if (pending) {
      const writeInState = identity.writeInState ?? this._writeInState
      return html` ${this._confirmation
          ? html`
              <p id="identity-confirmation" role="status" tabindex="-1">
                ${this._confirmation}
              </p>
              <md-text-button @click=${this._dismissConfirmation}
                >${this._('Dismiss')}</md-text-button
              >
            `
          : ''}
        <p
          id="identity-result"
          role=${this._confirmation ? nothing : 'status'}
          tabindex="-1"
        >
          ${['applied', 'validated-needs-review'].includes(writeInState)
            ? renderCompanionState({state: writeInState}, this._.bind(this))
            : ''}
          ${writeInState === 'applied'
            ? ''
            : this._(
                identity.report
                  ? 'We received your relationship report. A reviewer will place you in the tree. You can browse the tree while you wait.'
                  : 'We received your match. It is waiting for confirmation. You can browse the tree while you wait.'
              )}
        </p>`
    }

    return html`
      ${identity.claim?.state === 'rejected'
        ? html`<p role="status">
            ${this._(
              'Your previous match was rejected. You can submit a different match.'
            )}
          </p>`
        : ''}
      ${this._step ? this._renderWriteIn() : this._renderSearch(identity)}
      ${this._submitError && !this._step ? this._renderSubmitError() : ''}
    `
  }

  _renderSearch(identity) {
    return html`
      <section aria-labelledby="search-heading">
        <h2 id="search-heading" tabindex="-1">
          ${this._('Search for your name')}
        </h2>
        <grampsjs-form-select-object
          .appState=${this.appState}
          objectType="person"
          label=${this._('Search')}
          .iconPath=${mdiMagnify}
          primary
          ?disabled=${this._busy}
          @select-object:changed=${({detail}) => {
            this._matchedPerson = detail.objects[0]?.object
            this._submitError = ''
          }}
        ></grampsjs-form-select-object>
        ${this._matchedPerson
          ? html`<div class="actions">
              <span id="search-person"
                >${this._personName(this._matchedPerson)}</span
              >
              <md-filled-button
                aria-describedby="search-person"
                ?disabled=${this._busy}
                @click=${() => this._claim(this._matchedPerson.handle)}
                >${this._('This is me')}</md-filled-button
              >
            </div>`
          : ''}
        ${identity.candidates?.length
          ? this._renderCandidates(identity.candidates)
          : ''}
        <md-text-button
          id="not-there"
          ?disabled=${this._busy}
          @click=${() => this._history.push('write-in')}
        >
          ${this._("I'm not there")}
        </md-text-button>
      </section>
    `
  }

  _renderCandidates(candidates) {
    return html`
      <ul class="candidates" aria-label=${this._('Suggested matches')}>
        ${candidates.map(
          (person, index) => html` <li class="candidate">
            <div id="candidate-${index}">
              <strong>${person.name}</strong>
              ${person.years ? html`<span>${person.years}</span>` : ''}
            </div>
            <md-filled-button
              aria-describedby="candidate-${index}"
              ?disabled=${this._busy}
              @click=${() => this._claim(person.handle)}
              >${this._('This is me')}</md-filled-button
            >
          </li>`
        )}
      </ul>
    `
  }

  _renderWriteIn() {
    const confirm = this._step === 'confirm' && this._draft
    const choosingRelative = this._step === 'write-in'
    const name = this._relative && this._personName(this._relative)
    return html`
      <section aria-labelledby="write-in-heading" ?hidden=${!choosingRelative}>
        <h2 id="write-in-heading" tabindex="-1">
          ${this._('Who in the tree are you related to?')}
        </h2>
        <grampsjs-form-select-object
          .appState=${this.appState}
          objectType="person"
          label=${this._('Choose a relative in the tree')}
          ?disabled=${this._busy}
          @select-object:changed=${({detail}) =>
            this._chooseRelative(detail.objects[0]?.object)}
        ></grampsjs-form-select-object>
        <div class="actions">
          ${name
            ? html`<md-filled-button
                ?disabled=${this._busy}
                aria-describedby="chosen-relative"
                @click=${() => this._history.push('relationship')}
                >${this._('Continue')}</md-filled-button
              >`
            : ''}
          <md-text-button
            id="back-to-search"
            ?disabled=${this._busy}
            @click=${() => this._history.back()}
          >
            ${this._('Back to name search')}
          </md-text-button>
        </div>
        ${name ? html`<p id="chosen-relative">${name}</p>` : ''}
      </section>
      ${this._relative
        ? html` <section
            aria-labelledby="relationship-heading"
            ?hidden=${choosingRelative || Boolean(confirm)}
          >
            <form
              novalidate
              @submit=${this._writeIn}
              @input=${this._draftChanged}
              @keydown=${this._handleFormKeydown}
            >
              <div class="fields">${this._renderRelationshipFields(name)}</div>
              ${confirm || choosingRelative ? '' : this._renderSubmitError()}
              <div class="actions">
                <md-filled-button type="submit" ?disabled=${this._busy}>
                  ${this._('Continue')}
                </md-filled-button>
                <md-text-button
                  id="back-to-relative"
                  ?disabled=${this._busy}
                  @click=${() => this._history.back()}
                >
                  ${this._('Go back')}
                </md-text-button>
              </div>
            </form>
          </section>`
        : ''}
      ${confirm ? this._renderRelationshipConfirmation(name) : ''}
    `
  }

  _chooseRelative(person) {
    if (this._busy) return
    if (person?.handle !== this._relative?.handle) {
      this._relative = person
      this._relation = null
      this._draftChanged()
    }
    if (person && this._step === 'write-in') {
      this._history.push('relationship')
    }
  }

  _renderRelationshipFields(name) {
    return html`
      <fieldset
        class="radio-choices"
        aria-describedby=${this._invalidInput === 'relation'
          ? 'identity-error'
          : nothing}
      >
        <legend id="relationship-heading" tabindex="-1">
          ${this._('%s is my:', name)}
        </legend>
        ${Object.entries(relationships).map(
          ([value, {label}]) => html`
            <label>
              <input
                type="radio"
                name="relation"
                value=${value}
                .checked=${this._relation === value}
                ?disabled=${this._busy}
                @change=${() => {
                  this._relation = value
                }}
              />
              <grampsjs-icon
                aria-hidden="true"
                path=${mdiCheck}
                color="currentColor"
                width="18"
                height="18"
              ></grampsjs-icon>
              ${this._(label)}
            </label>
          `
        )}
      </fieldset>
      <div class="field">
        <label for="name">${this._('Your name')}</label>
        <input
          id="name"
          name="name"
          autocomplete="name"
          required
          aria-invalid=${this._invalidInput === '#name'}
          ?disabled=${this._busy}
        />
      </div>
      <div class="field">
        <label for="born">${this._('Birth year (optional)')}</label>
        <input
          id="born"
          name="born"
          type="number"
          inputmode="numeric"
          min="1"
          step="1"
          autocomplete="bday-year"
          aria-invalid=${this._invalidInput === '#born'}
          ?disabled=${this._busy}
        />
      </div>
      <div class="field">
        <label for="source">${this._('Source (optional)')}</label>
        <input id="source" name="source" ?disabled=${this._busy} />
      </div>
    `
  }

  _renderRelationshipConfirmation(name) {
    const placement = this._placement
    return html`
      <section aria-labelledby="relationship-confirmation">
        <h2 id="relationship-confirmation" tabindex="-1">
          ${this._(relationships[this._relation].sentence, name)}
        </h2>
        ${this._renderSubmitError()}
        ${placement
          ? html`<div id="shared-family" role="status" tabindex="-1">
              ${renderCompanionPlacement(placement, this._.bind(this))}
            </div>`
          : ''}
        <div class="actions">
          ${placement
            ? html`<md-filled-button
                  id="confirm-family"
                  aria-describedby="shared-family"
                  ?disabled=${this._busy}
                  @click=${() =>
                    this._submit('write-in', this._draft, placement.token)}
                  >${this._('Yes, send suggestion')}</md-filled-button
                >
                <md-text-button
                  ?disabled=${this._busy}
                  @click=${() => this._history.back()}
                  >${this._('Cancel')}</md-text-button
                >`
            : html`<md-filled-button
                  id="confirm-relationship"
                  ?disabled=${this._busy}
                  @click=${() => this._submit('write-in', this._draft)}
                  >${this._("Yes, that's right")}</md-filled-button
                >
                <md-outlined-button
                  id="change-relationship"
                  ?disabled=${this._busy}
                  @click=${() => this._history.back()}
                  >${this._('Change')}</md-outlined-button
                >`}
        </div>
        ${renderCompanionPlacementGuidance(placement, this._.bind(this))}
      </section>
    `
  }

  _renderSubmitError() {
    return this._submitError
      ? html`<p id="identity-error" role="alert" tabindex="-1">
          ${this._submitError}
        </p>`
      : ''
  }

  _retryIdentity() {
    this._retrying = true
    fireEvent(this, 'identity:retry')
  }

  async _dismissConfirmation() {
    this._confirmation = ''
    await this.updateComplete
    this.renderRoot.querySelector('#leave')?.focus()
  }

  _personName(person) {
    return objectDescription('person', person, this.appState.i18n.strings)
  }

  _handleFormKeydown(event) {
    if (
      event.key === 'Enter' &&
      event.target.tagName === 'INPUT' &&
      event.target.type !== 'radio'
    ) {
      event.preventDefault()
      event.currentTarget.requestSubmit()
    }
  }

  _claim(person) {
    this._submit('claim', {person})
  }

  _writeIn(event) {
    event.preventDefault()
    if (
      this._busy ||
      !this._relative ||
      this._step === 'write-in' ||
      (this._step === 'confirm' && this._draft)
    )
      return
    const relative = this._relative?.handle
    const selected = event.currentTarget.querySelector(
      '[name="relation"]:checked'
    )?.value
    if (!relative || !Object.hasOwn(relationships, selected)) {
      this._showMissing('relation', 'Choose your relationship')
      return
    }
    const {name, born, source} = event.currentTarget.elements
    if (!name.value.trim()) {
      this._showMissing('#name', 'Enter your name.')
      return
    }
    if (!born.validity.valid) {
      this._showMissing('#born', 'Enter a valid birth year.')
      return
    }
    const evidence = source.value.trim()
    this._relation = selected
    this._draft = {
      person: relative,
      relation: relationships[selected].relation,
      name: name.value.trim(),
      ...(born.value ? {born: born.valueAsNumber} : {}),
      ...(evidence ? {source: evidence} : {}),
    }
    this._history.push('confirm', this._step === 'confirm')
  }

  _draftChanged() {
    this._draft = null
    if (this._invalidInput) this._submitError = ''
    this._invalidInput = null
  }

  _showMissing(field, message) {
    this._invalidInput = field
    this._submitError = this._(message)
    focusCompanionMessage(this, '#identity-error')
  }

  async _submit(action, body, placementToken) {
    if (this._busy || this._submitted) return
    this._busy = true
    this._submitError = ''
    this._invalidInput = null
    const {auth} = this.appState
    const account = auth.claims?.sub
    const isCurrent = () =>
      this.isConnected &&
      auth === this.appState.auth &&
      account === auth.claims?.sub
    try {
      const result = await companionRequest(auth, `/me/identity/${action}`, {
        method: 'POST',
        body: placementToken
          ? {...body, placement_token: placementToken}
          : body,
      })
      if (!isCurrent()) return
      this._placement = null
      let detail
      if (action === 'claim') {
        detail = {claim: result.claim}
      } else if (result.report) {
        detail = {report: result.report}
      } else {
        this._writeInState = result.item.state
        detail = {writeInId: result.item.id, writeInState: result.item.state}
        this._confirmation = suggestionConfirmation(
          result.applied || this._writeInState === 'applied',
          this._.bind(this)
        )
      }
      this._submitted = true
      fireEvent(this, 'identity:submitted', detail)
      focusCompanionMessage(
        this,
        this._confirmation ? '#identity-confirmation' : '#identity-result'
      )
    } catch (error) {
      if (!isCurrent() || (action === 'write-in' && this._draft !== body))
        return
      const placement = body.relation === 'parent' && companionPlacement(error)
      if (placement) {
        this._placement = placement
        focusCompanionMessage(this, '#shared-family')
      } else {
        if ([409, 422].includes(error.status)) this._placement = null
        this._submitError =
          error.status === 422 && error.message
            ? error.message
            : this._('Could not submit your match. Try again.')
        focusCompanionMessage(this, '#identity-error')
      }
    } finally {
      this._busy = false
    }
  }

  _done() {
    if (!this._busy) fireEvent(this, 'identity:done')
  }
}

window.customElements.define('grampsjs-view-identity', GrampsjsViewIdentity)
