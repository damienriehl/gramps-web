import {css, html, nothing} from 'lit'
import {mdiCheck} from '@mdi/js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {companionRequest} from '../companionApi.js'
import {
  companionErrorMessage,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {
  introductionRelationships,
  relationshipsFor,
  wideRelationships,
} from '../companionIntroduction.js'
import {isGuestIdentity} from '../companionJoin.js'
import {CompanionStepHistory} from '../companionStepHistory.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {firstName} from '../firstName.js'
import {
  clearIdentityDraft,
  readIdentityDraft,
  saveIdentityDraft,
} from '../identityDraft.js'
import {joinNames, renderOwnName, splitNames} from '../nameFields.js'
import {fetchCurrentUser} from '../userPersonLink.js'
import {fireEvent} from '../util.js'
import '../components/GrampsjsGuestIdentity.js'
import '../components/GrampsjsIcon.js'
import '../components/GrampsjsPersonPicker.js'
import {GrampsjsView} from './GrampsjsView.js'

const claimErrors = {
  person_died:
    'The tree says that %s has died. Please choose somebody else, or tell us how you fit in.',
  already_linked: 'You already have your place in the tree.',
}

class GrampsjsViewIdentity extends GrampsjsView {
  static get styles() {
    return [
      companionStyles,
      companionOnboardingStyles,
      css`
        .onboarding {
          font-size: 17px;
          line-height: 1.45;
        }

        h1 {
          font-size: clamp(26px, 7vw, 32px);
          line-height: 1.2;
        }

        h1:focus,
        p:focus {
          outline: none;
        }

        .others {
          display: grid;
          justify-items: start;
          gap: 8px;
          margin-block-start: 24px;
        }

        md-filled-button,
        md-outlined-button,
        md-text-button {
          --md-filled-button-container-height: 48px;
          --md-outlined-button-container-height: 48px;
          --md-text-button-container-height: 48px;
          --md-filled-button-label-text-size: 16px;
          --md-outlined-button-label-text-size: 16px;
          --md-text-button-label-text-size: 16px;
        }

        .note {
          padding: 12px 16px;
          border-radius: 12px;
          background: var(--md-sys-color-secondary-container);
          color: var(--md-sys-color-on-secondary-container);
        }

        fieldset {
          min-inline-size: 0;
          margin: 0 0 24px;
          padding: 0;
          border: 0;
        }

        legend {
          margin-block-end: 12px;
          padding: 0;
          font-size: 20px;
          font-weight: var(--grampsjs-font-weight-medium);
          overflow-wrap: anywhere;
        }

        .chips {
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
        }

        .chips label {
          position: relative;
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          min-height: 48px;
          padding-inline: 28px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 24px;
          cursor: pointer;
        }

        .chips input {
          appearance: none;
          position: absolute;
          inset: 0;
          margin: 0;
          opacity: 0;
          cursor: inherit;
        }

        .chips label:has(input:checked) {
          border-color: var(--md-sys-color-primary);
          background: var(--md-sys-color-primary-container);
          color: var(--md-sys-color-on-primary-container);
        }

        .chips label:has(input:focus-visible) {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        /* The check stands in the margin, so no chip moves when one is tapped */
        .chips grampsjs-icon {
          position: absolute;
          inset-inline-start: 7px;
          line-height: 0;
        }

        .chips label:not(:has(input:checked)) grampsjs-icon {
          visibility: hidden;
        }

        .line {
          margin-block-end: 24px;
        }

        .field input {
          min-height: 52px;
          border-radius: 12px;
          font-size: 18px;
        }

        #identity-error {
          color: var(--md-sys-color-error);
        }
      `,
    ]
  }

  static get properties() {
    return {
      _step: {state: true},
      _find: {state: true},
      _selected: {state: true},
      _findRelative: {state: true},
      _relative: {state: true},
      _relation: {state: true},
      _wide: {state: true},
      _line: {state: true},
      _names: {state: true},
      _introduction: {state: true},
      _claim: {state: true},
      _again: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _invalid: {state: true},
    }
  }

  constructor() {
    super()
    this._reset()
    this._history = new CompanionStepHistory(this, step => {
      this._step = step
      this._error = ''
      this._invalid = null
      this._save()
      focusCompanionMessage(this, 'h1')
    })
  }

  _reset() {
    this._step = null
    this._find = ''
    this._selected = null
    this._findRelative = ''
    this._relative = null
    this._relation = null
    this._wide = null
    this._line = ''
    this._names = null
    this._error = ''
  }

  firstUpdated() {
    super.firstUpdated()
    this.renderRoot.querySelector('h1')?.focus()
  }

  willUpdate(changed) {
    const {auth, identity} = this.appState
    const account = auth?.claims?.sub
    if (account !== this._account) {
      this._account = account
      this._reset()
      this._restore(auth)
    }
    // Somebody who left by a link comes back without the history of these steps.
    if (this.active && changed.has('active') && this._step) {
      if (this._history.step() === null) {
        this._restoredStep = this._step
        this._step = null
      }
    }
    if (
      changed.has('appState') &&
      identity?.introduction?.state === 'done' &&
      this._introduction?.id === identity.introduction.id
    ) {
      this._introduction = null
    }
  }

  updated(changed) {
    super.updated(changed)
    if (this.active && this._restoredStep && !this._isSettled) this._resume()
    if (this._retrying && changed.has('appState')) {
      this._retrying = false
      focusCompanionMessage(
        this,
        this.appState.identity ? 'h1' : '#identity-load-error'
      )
    }
  }

  // Words from before a reload or a visit elsewhere. The steps become history
  // entries again, so that Back still goes one step back.
  _restore(auth) {
    const draft = readIdentityDraft(auth)
    this._find = draft.find ?? ''
    this._selected = draft.selected ?? null
    this._findRelative = draft.findRelative ?? ''
    this._relative = draft.relative ?? null
    this._relation = draft.relation ?? null
    this._wide = draft.wide ?? null
    this._line = draft.line ?? ''
    this._names = draft.names ?? null
    this._restoredStep = draft.step
  }

  _resume() {
    const step = this._restoredStep
    this._restoredStep = null
    this._loadName()
    this._history.push('relative')
    if (step === 'details' && this._relative) this._history.push('details')
  }

  _save() {
    if (!this._account || this._done) return
    saveIdentityDraft(this.appState.auth, {
      step: this._step,
      find: this._find,
      selected: this._selected,
      findRelative: this._findRelative,
      relative: this._relative,
      relation: this._relation,
      wide: this._wide,
      line: this._line,
      names: this._names,
    })
  }

  // The server's last word, or what this page heard since
  get _waitingClaim() {
    const claim = this._claim ?? this.appState.identity?.claim
    return claim?.state === 'claimed' && !claim.linked ? claim : null
  }

  get _isSettled() {
    if (this._again) return false
    const {identity} = this.appState
    const introduction = this._introduction ?? identity?.introduction
    return Boolean(
      !identity ||
        identity.verified_link ||
        this._claim?.linked ||
        this._waitingClaim ||
        introduction?.state === 'open' ||
        identity.writeInPending ||
        identity.report
    )
  }

  renderContent() {
    if (isGuestIdentity(this.appState)) {
      return html`<grampsjs-guest-identity
        .appState=${this.appState}
      ></grampsjs-guest-identity>`
    }
    return html`<div class="onboarding" aria-busy=${!!this._busy}>
      ${this._renderPage(this.appState.identity)}
    </div>`
  }

  _renderPage(identity) {
    if (identity?.reading && identity.confirmed) return nothing
    if (this._claim?.linked || identity?.verified_link) {
      const id = this.appState.linkedPerson?.gramps_id
      return html`${this._renderHeading("You're all set.")}
      ${id
        ? html`<md-filled-button href="/person/${encodeURIComponent(id)}"
            >${this._('Open my page')}</md-filled-button
          >`
        : nothing}`
    }
    if (identity === undefined) {
      return html`${this._renderHeading('Which one is you?')}
        <p role="status">${this._('Loading…')}</p>
        ${this._renderSkip()}`
    }
    if (identity === null) {
      return html`${this._renderHeading('Which one is you?')}
        <p id="identity-load-error" role="alert" tabindex="-1">
          ${this._('Could not load identity matching.')}
        </p>
        <md-outlined-button @click=${this._retryIdentity}>
          ${this._('Try again')}
        </md-outlined-button>
        ${this._renderSkip()}`
    }
    if (this._isSettled) return this._renderSettled(identity)
    if (this._step === 'details' && this._relative) return this._renderDetails()
    if (this._step) return this._renderRelative()
    return this._renderWhich(identity)
  }

  _renderHeading(text, ...values) {
    return html`<h1 tabindex="-1">${this._(text, ...values)}</h1>`
  }

  _renderWhich(identity) {
    const {declined} = identity
    return html`
      ${this._renderHeading('Which one is you?')}
      ${declined
        ? html`<p class="note">
            ${declined.name
              ? this._(
                  'It turns out that %s is somebody else. Could you look once more?',
                  declined.name
                )
              : this._(
                  'It turns out that this was somebody else. Could you look once more?'
                )}
          </p>`
        : nothing}
      ${this._renderError()}
      <grampsjs-person-picker
        .appState=${this.appState}
        who="me"
        searchLabel=${this._('Look for your name')}
        confirmLabel=${this._('This is me')}
        .find=${this._find}
        .selected=${this._selected}
        ?busy=${this._busy}
        @person-picker:changed=${({detail}) => {
          if ('find' in detail) this._find = detail.find
          if ('selected' in detail) this._selected = detail.selected
          this._save()
        }}
        @person-picker:picked=${({detail}) => this._sayIAm(detail.person)}
      ></grampsjs-person-picker>
      <div class="others">
        <md-outlined-button
          id="not-there"
          ?disabled=${this._busy}
          @click=${this._startIntroduction}
          >${this._("I don't see myself")}</md-outlined-button
        >
        ${this._renderSkip()}
      </div>
    `
  }

  _renderSkip() {
    return html`<md-text-button
      id="leave"
      ?disabled=${this._busy}
      @click=${this._leave}
      >${this._('Skip for now')}</md-text-button
    >`
  }

  _renderRelative() {
    return html`
      ${this._renderHeading('Who is your closest relative here?')}
      <p>${this._("Pick one, and we'll add you beside them.")}</p>
      <grampsjs-person-picker
        .appState=${this.appState}
        who="relative"
        searchLabel=${this._('Look for a parent, brother, sister or partner')}
        .find=${this._findRelative}
        @person-picker:changed=${({detail}) => {
          if ('find' in detail) this._findRelative = detail.find
          this._save()
        }}
        @person-picker:picked=${({detail}) =>
          this._chooseRelative(detail.person)}
      ></grampsjs-person-picker>
      <div class="others">
        <md-text-button id="back" @click=${() => this._history.back()}
          >${this._('Go back')}</md-text-button
        >
        ${this._renderSkip()}
      </div>
    `
  }

  _renderDetails() {
    const {name, gender} = this._relative
    return html`
      ${this._renderHeading('Tell us how you fit in')}
      <form novalidate @submit=${this._send} @input=${this._edited}>
        <fieldset
          aria-describedby=${this._invalid === 'relation'
            ? 'identity-error'
            : nothing}
        >
          <legend>${this._('%s is my', name)}</legend>
          <div class="chips">
            ${relationshipsFor(gender).map(value =>
              this._renderChip(
                'relation',
                value,
                introductionRelationships[value].label,
                this._relation === value,
                () => {
                  this._relation = value
                }
              )
            )}
          </div>
        </fieldset>
        ${this._relation === 'other'
          ? html`<fieldset>
                <legend>${this._('How exactly?')}</legend>
                <div class="chips">
                  ${wideRelationships.map(value =>
                    this._renderChip(
                      'wide',
                      value,
                      value,
                      this._wide === value,
                      () => {
                        this._wide = value
                      }
                    )
                  )}
                </div>
              </fieldset>
              <div class="field line">
                <label for="line"
                  >${this._('Anything that helps us? (optional)')}</label
                >
                <input
                  id="line"
                  name="line"
                  maxlength="300"
                  .value=${this._line}
                  ?disabled=${this._busy}
                />
              </div>`
          : nothing}
        ${renderOwnName(this._.bind(this), {
          id: 'name',
          names: this._names ?? undefined,
          disabled: this._busy,
          invalid: this._invalid === '#name',
        })}
        ${this._renderError()}
        <div class="actions">
          <md-filled-button type="submit" ?disabled=${this._busy}
            >${this._('Add me')}</md-filled-button
          >
          <md-text-button
            id="back"
            type="button"
            ?disabled=${this._busy}
            @click=${() => this._history.back()}
            >${this._('Change relative')}</md-text-button
          >
        </div>
      </form>
    `
  }

  _renderChip(name, value, label, checked, choose) {
    return html`<label>
      <input
        type="radio"
        name=${name}
        value=${value}
        .checked=${checked}
        ?disabled=${this._busy}
        @change=${() => {
          choose()
          this._save()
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
    </label>`
  }

  _renderSettled(identity) {
    const waiting = this._waitingClaim
    const claimed = waiting?.person?.name
    const introduction = this._introduction ?? identity.introduction
    if (waiting?.waits_for === 'help') {
      return html`${this._renderHeading('Let us help you find your place.')}
        <p id="identity-result">
          ${this._("We'll be in touch today.")}
          ${this._('You can look around now.')}
        </p>
        ${this._renderOnward('Choose somebody else')}`
    }
    if (waiting) {
      return html`${this._renderHeading("We'll sort it out.")}
        <p id="identity-result">
          ${waiting.waits_for === 'declined'
            ? this._("We'll ask in the family about %s.", claimed)
            : this._('Somebody already signed in as %s.', claimed)}
          ${this._('You can look around now.')}
        </p>
        ${this._renderOnward('Choose somebody else')}`
    }
    const relative = introduction?.relative
    const name = firstName(
      introduction?.name ?? joinNames(...(this._names ?? []))
    )
    return html`${name
        ? this._renderHeading('Thank you, %s!', name)
        : this._renderHeading('Thank you!')}
      <p id="identity-result">
        ${relative
          ? this._("We'll add you beside %s.", relative.name)
          : this._("We'll add you to the tree.")}
        ${this._('You can look around now.')}
      </p>
      ${this._renderOnward('Look for myself again', this._sentTo)}`
  }

  _renderOnward(again, person) {
    return html`<div class="others">
      <md-filled-button id="leave" @click=${this._leave}
        >${this._('Look around')}</md-filled-button
      >
      ${person?.gramps_id
        ? html`<md-outlined-button
            href="/person/${encodeURIComponent(person.gramps_id)}"
            >${this._('Open the page of %s', person.name)}</md-outlined-button
          >`
        : nothing}
      <md-text-button
        id="again"
        @click=${() => {
          this._again = true
          this._claim = null
          focusCompanionMessage(this, 'h1')
        }}
        >${this._(again)}</md-text-button
      >
    </div>`
  }

  _renderError() {
    return this._error
      ? html`<p id="identity-error" role="alert" tabindex="-1">
          ${this._error}
        </p>`
      : nothing
  }

  _retryIdentity() {
    this._retrying = true
    fireEvent(this, 'identity:retry')
  }

  _startIntroduction() {
    this._loadName()
    this._history.push('relative')
  }

  // The account knows the name already.
  async _loadName() {
    if (this._names) return
    const {auth} = this.appState
    try {
      const profile = await fetchCurrentUser(this.appState)
      if (this.isConnected && auth === this.appState.auth && !this._names) {
        const name = profile?.data?.full_name?.trim() ?? ''
        this._names = splitNames([...name].slice(0, 200).join(''))
      }
    } catch {
      // The relative can type their name if the profile is unavailable.
    }
  }

  _chooseRelative(person) {
    if (person.handle !== this._relative?.handle) {
      this._relation = null
      this._wide = null
    }
    this._relative = person
    this._history.push('details')
  }

  _edited({currentTarget: form}) {
    this._names = [form.elements.name.value, form.elements.last_name.value]
    this._line = form.elements.line?.value ?? this._line
    if (this._invalid) this._error = ''
    this._invalid = null
    this._save()
  }

  async _sayIAm(person) {
    const result = await this._post('/me/identity/claim', {
      person: person.handle,
    })
    if (!result) return
    this._claim = {...result.claim, person: result.claim.person ?? person}
    this._again = false
    this._finish()
    fireEvent(this, 'identity:submitted', {...result, person})
    focusCompanionMessage(this, 'h1')
  }

  async _send(event) {
    event.preventDefault()
    if (this._busy) return
    const form = event.currentTarget
    const relation = form.querySelector('[name="relation"]:checked')?.value
    this._names = [form.elements.name.value, form.elements.last_name.value]
    const name = joinNames(...this._names)
    if (!Object.hasOwn(introductionRelationships, relation ?? '')) {
      this._showMissing('relation', 'Tap how you are related.')
      return
    }
    if (!name) {
      this._showMissing('#name', 'Please type your name.')
      return
    }
    if ([...name].length > 200) {
      this._showMissing('#name', 'Enter a name of 200 characters or fewer.')
      return
    }
    const relative = this._relative
    const result = await this._post('/me/introductions', {
      relative: relative.handle,
      relation,
      name,
      birth_year: null,
      note: relation === 'other' ? this._note : null,
    })
    if (!result) return
    this._sentTo = relative
    this._introduction = result.introduction
    this._again = false
    this._finish()
    fireEvent(this, 'identity:submitted', result)
    focusCompanionMessage(this, 'h1')
  }

  // For the admins, in one line
  get _note() {
    const parts = [this._wide, this._line.trim()].filter(Boolean)
    return parts.length ? parts.join('. ') : null
  }

  // Nothing is left to keep. A later visit starts afresh.
  _finish() {
    clearIdentityDraft(this.appState.auth)
    const names = this._names
    this._reset()
    this._names = names
    if (this._history.step()) this._history.push(null, true)
    clearIdentityDraft(this.appState.auth)
  }

  _showMissing(field, message) {
    this._invalid = field
    this._error = this._(message)
    focusCompanionMessage(this, '#identity-error')
  }

  async _post(path, body) {
    if (this._busy) return null
    this._busy = true
    this._error = ''
    this._invalid = null
    const {auth} = this.appState
    const account = auth.claims?.sub
    const isCurrent = () =>
      this.isConnected &&
      auth === this.appState.auth &&
      account === auth.claims?.sub
    try {
      const result = await companionRequest(auth, path, {method: 'POST', body})
      return isCurrent() ? result : null
    } catch (error) {
      if (!isCurrent()) return null
      if (claimErrors[error.code]) {
        this._error = this._(claimErrors[error.code], this._selected?.name)
      } else if ([401, 429].includes(error.status)) {
        this._error = companionErrorMessage(error, this._.bind(this))
      } else {
        this._error = this._(
          "That didn't work. Nothing is lost. Please try again."
        )
      }
      focusCompanionMessage(this, '#identity-error')
      return null
    } finally {
      this._busy = false
    }
  }

  _leave() {
    if (!this._busy) fireEvent(this, 'identity:done')
  }
}

window.customElements.define('grampsjs-view-identity', GrampsjsViewIdentity)
