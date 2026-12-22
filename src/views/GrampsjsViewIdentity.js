import {css, html} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {companionRequest} from '../companionApi.js'
import {renderCompanionState} from '../companionDisplay.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {fireEvent, objectDescription} from '../util.js'
import '../components/GrampsjsFormSelectObject.js'
import {GrampsjsView} from './GrampsjsView.js'

const relations = {
  spouse: 'Spouse',
  partner: 'Partner',
  widow: 'Widow',
  widower: 'Widower',
  child: 'Child',
  parent: 'Parent',
  sibling: 'Sibling',
  other: 'Other',
}

class GrampsjsViewIdentity extends GrampsjsView {
  static get styles() {
    return [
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

        grampsjs-form-select-object {
          --md-outlined-button-container-height: 44px;
          --md-filled-text-field-input-text-size: 16px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _matchedPerson: {state: true},
      _relative: {state: true},
      _busy: {state: true},
      _submitted: {state: true},
      _submitError: {state: true},
    }
  }

  firstUpdated() {
    super.firstUpdated()
    this.renderRoot.querySelector('h1')?.focus()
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
        <h1 tabindex="-1">${this._('Find yourself in the tree')}</h1>
        ${this._renderIdentity(identity, pending, verified)}
        <div class="actions">
          <md-text-button
            id="leave"
            ?disabled=${this._busy}
            @click=${this._done}
          >
            ${this._(pending || verified ? 'Browse the tree' : 'Not now')}
          </md-text-button>
        </div>
      </div>
    `
  }

  _renderIdentity(identity, pending, verified) {
    if (identity === undefined) {
      return html`<p role="status">${this._('Loading…')}</p>`
    }
    if (identity === null) {
      return html`
        <p role="status">${this._('Could not load identity matching.')}</p>
        <md-outlined-button @click=${() => fireEvent(this, 'identity:retry')}>
          ${this._('Try again')}
        </md-outlined-button>
      `
    }
    if (verified) {
      return html`<p role="status">
        ${this._('Your identity has been confirmed.')}
      </p>`
    }
    if (pending) {
      const writeInState = identity.writeInState ?? this._writeInState
      return html`<p role="status">
        ${writeInState === 'validated-needs-review'
          ? renderCompanionState({state: writeInState}, this._.bind(this))
          : ''}
        ${this._(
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
      ${identity.candidates?.length
        ? this._renderCandidates(identity.candidates)
        : ''}
      <section aria-labelledby="search-heading">
        <h2 id="search-heading">${this._('Search for yourself')}</h2>
        <grampsjs-form-select-object
          .appState=${this.appState}
          objectType="person"
          label=${this._('Search people')}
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
      </section>
      ${this._renderWriteIn()}
      ${this._submitError ? html`<p role="alert">${this._submitError}</p>` : ''}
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
    return html`
      <section aria-labelledby="write-in-heading">
        <h2 id="write-in-heading">
          ${this._('Connect yourself to a relative')}
        </h2>
        <form @submit=${this._writeIn} @keydown=${this._handleFormKeydown}>
          <div class="fields">
            <div>
              <grampsjs-form-select-object
                .appState=${this.appState}
                objectType="person"
                label=${this._('Choose a relative in the tree')}
                ?disabled=${this._busy}
                @select-object:changed=${({detail}) => {
                  this._relative = detail.objects[0]?.object
                  this._submitError = ''
                }}
              ></grampsjs-form-select-object>
              ${this._relative
                ? html`<p role="status">${this._personName(this._relative)}</p>`
                : ''}
            </div>
            <div class="field">
              <label for="relation">${this._('Relationship')}</label>
              <select
                id="relation"
                name="relation"
                required
                ?disabled=${this._busy}
              >
                <option value="">${this._('Choose your relationship')}</option>
                ${Object.entries(relations).map(
                  ([value, label]) => html`
                    <option value=${value}>${this._(label)}</option>
                  `
                )}
              </select>
            </div>
            <div class="field">
              <label for="name">${this._('Your name')}</label>
              <input
                id="name"
                name="name"
                autocomplete="name"
                required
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
                ?disabled=${this._busy}
              />
            </div>
            <div class="field">
              <label for="source">${this._('Source (optional)')}</label>
              <input id="source" name="source" ?disabled=${this._busy} />
            </div>
          </div>
          <div class="actions">
            <md-filled-button
              type="submit"
              ?disabled=${this._busy || !this._relative}
            >
              ${this._('Submit')}
            </md-filled-button>
          </div>
        </form>
      </section>
    `
  }

  _personName(person) {
    return objectDescription('person', person, this.appState.i18n.strings)
  }

  _handleFormKeydown(event) {
    if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
      event.preventDefault()
      event.currentTarget.requestSubmit()
    }
  }

  _claim(person) {
    this._submit('claim', {person})
  }

  _writeIn(event) {
    event.preventDefault()
    const {relation, name, born, source} = event.currentTarget.elements
    if (
      !this._relative?.handle ||
      !Object.hasOwn(relations, relation.value) ||
      !name.value.trim()
    ) {
      this._submitError = this._(
        'Choose a relative and relationship, then enter your name.'
      )
      return
    }
    const evidence = source.value.trim()
    this._submit('write-in', {
      person: this._relative.handle,
      relation: relation.value,
      name: name.value.trim(),
      ...(born.value ? {born: born.valueAsNumber} : {}),
      ...(evidence ? {source: evidence} : {}),
    })
  }

  async _submit(action, body) {
    if (this._busy || this._submitted) return
    this._busy = true
    this._submitError = ''
    const {auth} = this.appState
    const account = auth.claims?.sub
    try {
      const result = await companionRequest(auth, `/me/identity/${action}`, {
        method: 'POST',
        body,
      })
      if (
        !this.isConnected ||
        auth !== this.appState.auth ||
        account !== auth.claims?.sub
      )
        return
      let detail
      if (action === 'claim') {
        detail = {claim: result.claim}
      } else if (result.report) {
        detail = {report: result.report}
      } else {
        this._writeInState = result.item.state
        detail = {writeInId: result.item.id, writeInState: result.item.state}
      }
      this._submitted = true
      fireEvent(this, 'identity:submitted', detail)
      await this.updateComplete
      this.renderRoot.querySelector('h1')?.focus()
    } catch (error) {
      this._submitError =
        error.status === 422 && error.message
          ? error.message
          : this._('Could not submit your match. Try again.')
    } finally {
      this._busy = false
    }
  }

  _done() {
    if (!this._busy) fireEvent(this, 'identity:done')
  }
}

window.customElements.define('grampsjs-view-identity', GrampsjsViewIdentity)
