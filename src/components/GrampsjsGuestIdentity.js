import {LitElement, css, html, nothing} from 'lit'
import {mdiCheck} from '@mdi/js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {CompanionError, companionRequest} from '../companionApi.js'
import {
  anchorsBySide,
  branchAnswers,
  branchQuestion,
  guestAnchors,
  guestClaimLabels,
  guestClaimStatus,
  joinAccountKey,
  joinErrorMessage,
  joinTextLimit,
  rememberStart,
  rememberedStart,
  textLength,
  validJoinName,
  validJoinText,
} from '../companionJoin.js'
import {companionStyles} from '../companionDisplay.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {joinNames, renderOwnName} from '../nameFields.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import './GrampsjsIcon.js'

const editableStates = ['draft', 'withdrawn', 'rejected']
const statusLabels = {
  open: guestClaimLabels.open,
  approving: guestClaimLabels.open,
  withdrawn: 'Request withdrawn',
  rejected: guestClaimLabels.rejected,
  confirmed: guestClaimLabels.confirmed,
}
const submitted =
  "Thanks! A family admin will confirm you soon. We'll email you."

class GrampsjsGuestIdentity extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      companionStyles,
      companionOnboardingStyles,
      css`
        /* The heading takes focus for screen readers but is not a control. */
        h1:focus-visible {
          outline: none;
        }

        .intro-choice {
          min-height: 44px;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .intro-choice input {
          width: 1.125rem;
          height: 1.125rem;
        }

        fieldset {
          min-inline-size: 0;
          margin: 0;
          border: 0;
          padding: 0;
        }

        legend {
          padding: 0;
          margin-block-end: 8px;
        }

        .choices {
          display: grid;
          grid-template-columns: repeat(
            auto-fill,
            minmax(min(100%, 10.25rem), 1fr)
          );
          gap: 8px;
        }

        .side {
          margin-block: 12px 8px;
          font-weight: 500;
          color: var(--md-sys-color-on-surface-variant);
        }

        .choices.none {
          grid-template-columns: max-content;
          margin-block-start: 8px;
        }

        #branches legend {
          /* In the flow, so the line beside the question starts at its top */
          float: inline-start;
          inline-size: 100%;
        }

        #branches .choices {
          clear: both;
        }

        #branches {
          border-inline-start: 4px solid var(--md-sys-color-primary);
          padding-inline-start: 16px;
          scroll-margin-block: 24px;
        }

        legend {
          font-weight: 500;
        }

        .choices label {
          position: relative;
          box-sizing: border-box;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          min-height: 48px;
          padding: 8px 14px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 8px;
          color: var(--md-sys-color-on-surface);
          cursor: pointer;
        }

        /* The whole card is the control. */
        .choices input {
          appearance: none;
          position: absolute;
          inset: 0;
          margin: 0;
          opacity: 0;
          cursor: inherit;
        }

        .choices label:has(input:checked) {
          border-color: var(--md-sys-color-primary);
          background: var(--md-sys-color-primary-container);
          color: var(--md-sys-color-on-primary-container);
        }

        .choices label:has(input:focus-visible) {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .choices label:not(:has(input:checked)) grampsjs-icon {
          visibility: hidden;
        }

        .choices label:has(input:disabled) {
          cursor: default;
        }

        .hint {
          font-size: 0.875em;
          margin: 0;
        }

        .field[hidden] {
          display: none;
        }

        textarea {
          resize: vertical;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _claim: {state: true},
      _anchors: {state: true},
      _anchorError: {state: true},
      _error: {state: true},
      _invalid: {state: true},
      _stale: {state: true},
      _busy: {state: true},
      _count: {state: true},
      _useIntro: {state: true},
      _choice: {state: true},
      _branch: {state: true},
      _editing: {state: true},
    }
  }

  constructor() {
    super()
    this._generation = 0
    this._count = 0
    this._choice = ''
    this._branch = ''
    this._editing = false
    this._invalid = {}
  }

  willUpdate() {
    const {auth, identity} = this.appState
    const account = joinAccountKey(auth)
    const next = identity?.guest_claim
    // The app reports back what this form just did, or checks again whether a
    // reviewer has decided. Keep the form as it is.
    if (
      account === this._account &&
      auth === this._auth &&
      next &&
      (next === this._reported ||
        (this._editing &&
          ['id', 'version', 'state'].every(
            key => next[key] === this._claim?.[key]
          )))
    ) {
      this._identity = identity
    }
    if (
      account !== this._account ||
      auth !== this._auth ||
      identity !== this._identity
    ) {
      this._auth = auth
      this._account = account
      this._identity = identity
      this._claim = guestClaimStatus(identity?.guest_claim)
      this._busy = false
      this._count = 0
      this._useIntro = false
      this._choice = ''
      this._branch = ''
      this._editing = false
      this._invalid = {}
      this._error = ''
      this._stale = false
      this._anchorError = ''
      this._anchors = undefined
      this._generation += 1
      if (this._canSubmit()) this._loadAnchors()
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    this._generation += 1
    this._auth = undefined
  }

  updated(changed) {
    if (changed.has('_claim')) this.renderRoot.querySelector('h1')?.focus()
  }

  _canSubmit() {
    const {identity} = this.appState
    return (
      identity?.verified_link === false &&
      this._claim?.state !== 'confirmed' &&
      (this._claim
        ? editableStates.includes(this._claim.state) || this._isChanging()
        : !identity.guest_claim)
    )
  }

  // The server holds the name from the sign-up and never sends it back.
  get _keepsName() {
    return ['draft', 'open'].includes(this._claim?.state)
  }

  _isChanging() {
    return this._editing && this._claim?.state === 'open'
  }

  // The reviewers keep the request while its author changes it.
  _change() {
    this._editing = true
    // Sent as it is unless its author writes a new answer.
    this._useIntro = true
    this._loadAnchors()
  }

  async _loadAnchors() {
    const current = this._capture()
    this._anchorError = ''
    this._anchors = undefined
    try {
      const data = await companionRequest(this._auth, '/me/identity/anchors')
      if (!current()) return
      if (!Array.isArray(data?.anchors)) throw new CompanionError(503)
      this._anchors = guestAnchors(data)
      const start = rememberedStart(this._auth, this._anchors)
      if (start && !this._choice) {
        this._choice = start.choice
        this._branch = start.branch
      }
    } catch (error) {
      if (current()) this._anchorError = this._(joinErrorMessage(error))
    }
  }

  render() {
    const {identity} = this.appState
    const claim = this._claim
    return html`
      <section class="onboarding" aria-busy=${!!this._busy}>
        <h1 tabindex="-1">${this._('Find yourself in the tree')}</h1>
        <p>${this._('You can browse deceased relatives now.')}</p>
        ${identity === undefined
          ? html`<p role="status">${this._('Loading…')}</p>`
          : nothing}
        ${identity === null
          ? html`
              <p role="alert">${this._('Could not load identity matching.')}</p>
              <md-outlined-button
                @click=${() => fireEvent(this, 'identity:retry')}
                >${this._('Try again')}</md-outlined-button
              >
            `
          : nothing}
        ${identity?.signInRequired
          ? html`<p role="alert">${this._('Please sign in again.')}</p>`
          : nothing}
        ${claim && statusLabels[claim.state]
          ? html`<p role="status">
              ${this._(
                claim.state === 'open' && claim.id === this._submittedId
                  ? submitted
                  : statusLabels[claim.state]
              )}
            </p>`
          : nothing}
        ${this._canSubmit() ? this._renderForm() : nothing}
        ${claim?.state === 'open' && !this._editing
          ? html`<div class="actions">
              <md-outlined-button
                id="change"
                ?disabled=${this._busy || this._stale}
                @click=${this._change}
                >${this._('Change my answer')}</md-outlined-button
              >
              <md-outlined-button
                id="withdraw"
                ?disabled=${this._busy || this._stale}
                @click=${this._withdraw}
                >${this._('Withdraw')}</md-outlined-button
              >
            </div>`
          : nothing}
        ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}
        ${this._stale || claim?.state === 'approving'
          ? html`<md-text-button
              @click=${() => fireEvent(this, 'identity:retry')}
              >${this._('Refresh')}</md-text-button
            >`
          : nothing}
        <div class="actions">
          <md-text-button
            id="leave"
            @click=${() => fireEvent(this, 'identity:done')}
            >${this._('Browse now')}</md-text-button
          >
        </div>
      </section>
    `
  }

  _renderForm() {
    return html`
      ${this._anchorError
        ? html`
            <p role="alert">${this._anchorError}</p>
            <md-outlined-button
              @click=${this._loadAnchors}
              ?disabled=${this._busy}
              >${this._('Try again')}</md-outlined-button
            >
          `
        : nothing}
      <form
        novalidate
        @submit=${this._submit}
        @keydown=${this._handleFormKeydown}
      >
        <div class="fields">
          <div class="field">
            ${renderOwnName(this._.bind(this), {
              id: 'name',
              disabled: this._busy,
              invalid: this._invalid.name,
              hint: 'name-hint name-error',
              required: !this._keepsName,
            })}
            ${this._keepsName
              ? html`<p class="hint" id="name-hint">
                  ${this._('Leave both empty to keep the name you gave us.')}
                </p>`
              : nothing}
            ${this._fieldError('name')}
          </div>
          ${this._anchors?.length
            ? html`
                <fieldset>
                  <legend>${this._('Choose a deceased ancestor')}</legend>
                  ${anchorsBySide(this._anchors).map(
                    ({side, named, anchors}, index, {length}) => html`
                      ${side
                        ? html`<p class="side" id="side-${index}">
                            ${named ? side : this._(side)}
                          </p>`
                        : nothing}
                      <div
                        class="choices"
                        role=${side ? 'group' : nothing}
                        aria-labelledby=${side ? `side-${index}` : nothing}
                      >
                        ${anchors.map(({id, name}) =>
                          this._renderChoice('choice', id, name)
                        )}
                        ${side || index < length - 1
                          ? nothing
                          : this._renderNone()}
                      </div>
                      ${side && index === length - 1
                        ? html`<div class="choices none">
                            ${this._renderNone()}
                          </div>`
                        : nothing}
                    `
                  )}
                </fieldset>
                ${this._branches.length ? this._renderBranches() : nothing}
              `
            : nothing}
          ${this._anchors?.length === 0
            ? html`<p class="hint">
                ${this._('Write how you fit in instead.')}
              </p>`
            : nothing}
          <div class="field" ?hidden=${this._useIntro}>
            <label for="note"
              >${this._(
                this._choice
                  ? "Your parents' names (optional)"
                  : 'Tell reviewers how you fit in'
              )}</label
            >
            <textarea
              id="note"
              name="note"
              rows=${this._choice ? 2 : 3}
              ?disabled=${this._busy || this._useIntro}
              aria-invalid=${!!this._invalid.note}
              aria-describedby="note-count note-error"
              @input=${event => {
                this._count = textLength(event.target.value)
              }}
            ></textarea>
            <p class="hint" id="note-count">
              ${this._('%s of %s characters', this._count, joinTextLimit)}
            </p>
            ${this._fieldError('note')}
          </div>
          ${this._isChanging()
            ? html`<label class="intro-choice">
                <input
                  type="checkbox"
                  name="use_intro"
                  .checked=${!!this._useIntro}
                  ?disabled=${this._busy}
                  @change=${event => {
                    this._useIntro = event.target.checked
                  }}
                />
                ${this._('Keep what I wrote before')}
              </label>`
            : nothing}
        </div>
        <div class="actions">
          <md-filled-button type="submit" ?disabled=${this._busy || this._stale}
            >${this._('Submit for review')}</md-filled-button
          >
        </div>
      </form>
    `
  }

  // The children of the chosen ancestor who can stand for a branch
  get _branches() {
    return this._anchors?.find(({id}) => id === this._choice)?.branches ?? []
  }

  _renderNone() {
    return this._renderChoice('choice', '', this._('None of these'))
  }

  _renderBranches() {
    return html`<fieldset id="branches">
      <legend>${this._(branchQuestion)}</legend>
      <div class="choices">
        ${this._branches.map(({id, name}) =>
          this._renderChoice('branch', id, name)
        )}
        ${Object.entries(branchAnswers).map(([id, label]) =>
          this._renderChoice('branch', id, this._(label))
        )}
      </div>
    </fieldset>`
  }

  _renderChoice(field, id, name) {
    return html`<label>
      ${name}
      <input
        type="radio"
        name=${field}
        value=${id}
        .checked=${this[`_${field}`] === id}
        ?disabled=${this._busy}
        @change=${event => this._choose(field, id, event.target)}
      />
      <grampsjs-icon
        aria-hidden="true"
        path=${mdiCheck}
        color="currentColor"
        width="20"
        height="20"
      ></grampsjs-icon>
    </label>`
  }

  async _choose(field, id, input) {
    this[`_${field}`] = id
    if (field !== 'choice') return
    this._branch = ''
    await this.updateComplete
    // After a tap the next question comes into view. Arrow keys move through
    // the cards one by one, so the page stays still for them.
    if (!input.matches(':focus-visible'))
      this.renderRoot
        .querySelector('#branches')
        ?.scrollIntoView({block: 'nearest'})
  }

  _fieldError(field) {
    const error = this._invalid[field]
    return html`<span id="${field}-error" ?hidden=${!error} role="alert"
      >${error ? this._(error) : nothing}</span
    >`
  }

  _handleFormKeydown(event) {
    if (
      event.key === 'Enter' &&
      !event.isComposing &&
      event.target.type === 'text'
    ) {
      event.preventDefault()
      event.currentTarget.requestSubmit()
    }
  }

  async _submit(event) {
    event.preventDefault()
    if (this._busy || this._stale || !this._canSubmit()) return
    this._error = ''
    const fields = event.currentTarget.elements
    const names = [fields.name.value, fields.last_name.value]
    const name = joinNames(...names)
    const {_choice: choice, _branch: branch} = this
    const useIntro = fields.use_intro?.checked ?? false
    const note = useIntro ? '' : fields.note.value
    const invalid = {}
    if (
      (name || !this._keepsName) &&
      (!names.every(part => part.trim()) || !validJoinName(name))
    )
      invalid.name = 'Enter your first and last name.'
    if (!validJoinText(note)) invalid.note = 'Use 500 characters or fewer.'
    this._invalid = invalid
    if (Object.keys(invalid).length) {
      await this.updateComplete
      this.renderRoot.getElementById(Object.keys(invalid)[0])?.focus()
      return
    }
    if (
      (!choice && !useIntro && !note.trim()) ||
      (choice && !this._anchors?.some(anchor => anchor.id === choice))
    ) {
      this._error = this._(joinErrorMessage({status: 422}))
      if (!choice) fields.note.focus()
      return
    }
    await this._mutate(
      '/me/identity/guest-claim',
      {
        ...(name ? {name} : {}),
        ...(choice ? this._answer(choice, branch) : {}),
        ...(note.trim() ? {note} : {}),
        use_intro: useIntro,
      },
      'open'
    )
  }

  // A child's card stands for the branch. The other answers go with the
  // ancestor.
  _answer(choice, branch) {
    if (Object.hasOwn(branchAnswers, branch)) return {choice_id: choice, branch}
    return {
      choice_id: this._branches.some(({id}) => id === branch) ? branch : choice,
    }
  }

  _withdraw() {
    const {id, version, state} = this._claim ?? {}
    if (state === 'open') {
      this._mutate(
        `/guest-claims/${encodeURIComponent(id)}/withdraw`,
        {version},
        'withdrawn'
      )
    }
  }

  _capture() {
    const {auth} = this.appState
    const account = joinAccountKey(auth)
    const generation = this._generation
    return () =>
      this.isConnected &&
      generation === this._generation &&
      auth === this.appState.auth &&
      account === joinAccountKey(auth)
  }

  async _mutate(path, body, state) {
    if (this._busy || this._stale) return
    const current = this._capture()
    this._busy = true
    this._error = ''
    try {
      const result = await companionRequest(this._auth, path, {
        method: 'POST',
        body,
      })
      if (!current()) return
      const claim = guestClaimStatus(result)
      if (
        !claim ||
        claim.state !== state ||
        (state === 'withdrawn' && claim.id !== this._claim?.id)
      ) {
        throw new CompanionError(503)
      }
      this._claim = claim
      this._submittedId = claim.id
      this._reported = claim
      fireEvent(this, 'identity:guest-claim', {claim})
      if (state === 'open')
        rememberStart(this._auth, {choice: this._choice, branch: this._branch})
      this._useIntro = false
      this._choice = ''
      this._branch = ''
      this._editing = false
      this._count = 0
      if (state === 'withdrawn') this._loadAnchors()
    } catch (error) {
      if (current()) {
        this._stale = error.status === 409
        this._error = this._(joinErrorMessage(error))
      }
    } finally {
      if (current()) this._busy = false
    }
  }
}

customElements.define('grampsjs-guest-identity', GrampsjsGuestIdentity)
