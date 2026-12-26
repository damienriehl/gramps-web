import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {mdiCheck} from '@mdi/js'
import {CompanionError, companionRequest} from '../companionApi.js'
import {
  guestClaimStatus,
  joinAccountKey,
  joinErrorMessage,
  reviewerSuggestions,
  suggestionReasons,
} from '../companionJoin.js'
import {companionStyles, focusCompanionMessage} from '../companionDisplay.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent, objectDescription} from '../util.js'
import './GrampsjsFormSelectObject.js'
import './GrampsjsIcon.js'

class GrampsjsCompanionGuestClaim extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      companionStyles,
      companionOnboardingStyles,
      css`
        article {
          max-width: 40rem;
          overflow-wrap: anywhere;
        }

        /* Keep the whole label readable on a 320 px screen. */
        #confirm {
          --md-filled-button-leading-space: 16px;
          --md-filled-button-trailing-space: 16px;
        }

        .private-text {
          white-space: pre-wrap;
        }

        h3 {
          margin-block: 24px 8px;
        }

        .matches {
          display: grid;
          gap: 8px;
          margin: 0 0 16px;
          padding: 0;
          list-style: none;
        }

        .match {
          position: relative;
          box-sizing: border-box;
          display: grid;
          grid-template-columns: 1fr auto;
          align-items: center;
          gap: 2px 12px;
          min-height: 56px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 8px;
          padding: 10px 14px;
          cursor: pointer;
        }

        /* The whole card is the control. */
        .match input {
          appearance: none;
          position: absolute;
          inset: 0;
          margin: 0;
          opacity: 0;
          cursor: inherit;
        }

        .match > span {
          grid-column: 1;
        }

        .match grampsjs-icon {
          grid-column: 2;
          grid-row: 1 / span 3;
        }

        .match:not(:has(input:checked)) grampsjs-icon {
          visibility: hidden;
        }

        .match:has(input:checked) {
          border-color: var(--md-sys-color-primary);
          background: var(--md-sys-color-primary-container);
          color: var(--md-sys-color-on-primary-container);
        }

        .match:has(input:focus-visible) {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .match:has(input:disabled) {
          cursor: default;
        }

        .detail {
          font-size: 0.875rem;
        }

        .badge {
          justify-self: start;
          border-radius: 4px;
          padding: 2px 8px;
          background: var(--md-sys-color-primary);
          color: var(--md-sys-color-on-primary);
          font-size: 0.8125rem;
          font-weight: 500;
        }

        .add a {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
          color: var(--md-sys-color-primary);
        }

        .add ul {
          margin: 0;
          padding: 0;
          list-style: none;
        }

        grampsjs-form-select-object {
          --md-outlined-button-container-height: 44px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      claim: {attribute: false},
      _person: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _stale: {state: true},
      _invited: {state: true},
      _decided: {state: true},
      _matches: {state: true},
    }
  }

  willUpdate() {
    const {auth} = this.appState
    const key = joinAccountKey(auth)
    const claim = this.claim
    const previous = this._context
    if (
      auth !== previous?.auth ||
      key !== previous?.key ||
      claim?.id !== previous?.id ||
      claim?.version !== previous?.version ||
      claim?.state !== previous?.state
    ) {
      this._context = {
        auth,
        key,
        id: claim?.id,
        version: claim?.version,
        state: claim?.state,
      }
      this._person = null
      this._busy = false
      this._error = ''
      this._stale = false
      this._invited = false
      this._decided = false
      this._matches = undefined
      if (claim?.state === 'open' && claim.actions.includes('confirm'))
        this._loadMatches()
    }
  }

  // The search below works without them, so a failure stays small.
  async _loadMatches(refresh = false) {
    const context = this._context
    if (!this.appState.permissions?.canEdit) return
    this._matches = undefined
    let matches = null
    try {
      matches = reviewerSuggestions(
        await companionRequest(
          context.auth,
          `/guest-claims/${encodeURIComponent(context.id)}/suggestions${
            refresh ? '?refresh=1' : ''
          }`
        )
      )
    } catch {
      // Shown as a failure with another try
    }
    if (context === this._context) this._matches = matches
  }

  render() {
    const {claim} = this
    if (!claim || !this.appState.permissions?.canEdit) return nothing
    const canDecide = !this._busy && !this._stale && !this._decided
    const canConfirm = claim.actions.includes('confirm')
    const canReject = claim.state === 'open' && claim.actions.includes('reject')
    return html`
      <article
        aria-label=${this._('Request to join')}
        aria-busy=${!!this._busy}
      >
        ${claim.accountWaiting
          ? html`<p>
              ${this._(
                'This person confirmed an email address but cannot sign in until you confirm them.'
              )}
            </p>`
          : nothing}
        ${claim.verifiedEmail
          ? html`<p>
              <strong>${this._('Verified email')}</strong><br />
              <span id="verified-email">${claim.verifiedEmail}</span>
            </p>`
          : nothing}
        ${claim.text
          ? html`
              <p><strong>${this._('Private answer (unverified)')}</strong></p>
              <p class="private-text">${claim.text}</p>
            `
          : nothing}
        ${claim.sharedBy
          ? html`<p>
              <strong
                >${this._('Who shared this with them (unverified)')}</strong
              ><br />
              <span id="shared-by">${claim.sharedBy}</span>
            </p>`
          : nothing}
        ${claim.relativesNotAsked
          ? html`<p id="relatives-not-asked">
              ${this._(
                'We ask no relatives about this person, because the name they typed looks like an address or a number.'
              )}
            </p>`
          : nothing}
        ${claim.relativesSay.length
          ? html`<div id="relatives-say">
              <p><strong>${this._('What relatives say')}</strong></p>
              <ul>
                ${claim.relativesSay.map(
                  ({name, answer}) => html`<li>
                    ${this._(
                      answer === 'yes'
                        ? '%s knows them'
                        : "%s doesn't know them",
                      name
                    )}
                  </li>`
                )}
              </ul>
            </div>`
          : nothing}
        ${claim.anchor
          ? html`<p>
              <strong>${this._('Ancestor only')}</strong><br /><span id="start"
                >${this._start}</span
              >
            </p>`
          : nothing}
        ${canConfirm || canReject
          ? html`
              ${canConfirm
                ? html`<h3>${this._('Is this them?')}</h3>
                    <p>${this._(this._ownRecord)}</p>
                    ${this._renderMatches(canDecide)}
                    <grampsjs-form-select-object
                      .appState=${this.appState}
                      objectType="person"
                      label=${this._(
                        this._matches?.people.length || claim.expected
                          ? 'Search for someone else'
                          : 'Search people'
                      )}
                      ?disabled=${!canDecide}
                      @select-object:changed=${this._selectPerson}
                    ></grampsjs-form-select-object>
                    ${this._person && !this._isMatch(this._person.handle)
                      ? html`
                          <p role="status">
                            ${objectDescription(
                              'person',
                              this._person,
                              this.appState.i18n.strings
                            )}
                          </p>
                        `
                      : nothing} `
                : nothing}
              ${this._invited
                ? html`<p id="invited" role="alert" tabindex="-1">
                    ${this._(
                      'This person already has an invitation sent to a different email address. Check that this is really them before you confirm.'
                    )}
                  </p>`
                : nothing}
              <div class="actions">
                ${canConfirm
                  ? html`<md-filled-button
                      id="confirm"
                      ?disabled=${!canDecide || !this._person?.handle}
                      @click=${() => this._decide('confirm')}
                      >${this._(
                        this._invited
                          ? 'Confirm anyway'
                          : 'Confirm and grant Member access'
                      )}</md-filled-button
                    >`
                  : nothing}
                ${canReject
                  ? html`<md-outlined-button
                      id="reject"
                      ?disabled=${!canDecide}
                      @click=${() => this._decide('reject')}
                      >${this._('Reject')}</md-outlined-button
                    >`
                  : nothing}
              </div>
              ${canConfirm ? this._renderNewPerson(canDecide) : nothing}
            `
          : nothing}
        ${this._busy || claim.state === 'approving'
          ? html`<p role="status">${this._('Updating access…')}</p>`
          : nothing}
        ${this._error
          ? html`<p id="guest-claim-error" role="alert" tabindex="-1">
              ${this._error}
            </p>`
          : nothing}
        ${this._stale || claim.state === 'approving'
          ? html`
              <md-text-button
                @click=${() => fireEvent(this, 'companion:guest-claim-refresh')}
                >${this._('Refresh')}</md-text-button
              >
            `
          : nothing}
      </article>
    `
  }

  get _start() {
    const {anchor, branch} = this.claim
    if (branch === 'other') return this._('Another child of %s', anchor.name)
    if (branch === 'unsure')
      return this._('Not sure which child of %s', anchor.name)
    return anchor.parents.length
      ? this._('%s, child of %s', anchor.name, this._both(anchor.parents))
      : anchor.name
  }

  _both(names) {
    return names.length === 2 ? this._('%s and %s', ...names) : names[0]
  }

  _isMatch(handle) {
    return (
      this.claim.expected?.person.handle === handle ||
      !!this._matches?.people.some(({person}) => person.handle === handle)
    )
  }

  _renderMatches(canDecide) {
    const {expected} = this.claim
    const people = (this._matches?.people ?? []).filter(
      ({person}) => person.handle !== expected?.person.handle
    )
    if (this._matches === undefined && this.claim.state !== 'open')
      return nothing
    return html`
      ${expected || people.length
        ? html`<ul class="matches">
            ${expected
              ? this._renderMatch(
                  expected.person,
                  [
                    expected.branch,
                    expected.taken &&
                      this._('This person already has an account.'),
                  ],
                  canDecide && !expected.taken,
                  true
                )
              : nothing}
            ${people.map(({person, reasons}) =>
              this._renderMatch(
                person,
                reasons.map(reason => this._(suggestionReasons[reason])),
                canDecide
              )
            )}
          </ul>`
        : nothing}
      ${this._matches === undefined
        ? html`<p role="status">${this._('Looking for matches…')}</p>`
        : nothing}
      ${this._matches === null
        ? html`<p role="status">
              ${this._('Suggestions could not be loaded.')}
            </p>
            <md-text-button @click=${() => this._loadMatches()}
              >${this._('Try again')}</md-text-button
            >`
        : nothing}
      ${this._matches && !expected && !people.length
        ? html`<p role="status">${this._('No likely match in the tree.')}</p>`
        : nothing}
    `
  }

  _renderMatch(person, details, enabled, listed = false) {
    const more = details.filter(Boolean).join(' · ')
    return html`<li>
      <label class="match">
        ${listed
          ? html`<span class="badge"
              >${this._('Expected: matches your list')}</span
            >`
          : nothing}
        <span
          ><strong>${person.name || this._('Unknown')}</strong>
          ${person.years}</span
        >
        ${person.parents.length
          ? html`<span class="detail"
              >${this._('Child of %s', this._both(person.parents))}</span
            >`
          : nothing}
        ${more ? html`<span class="detail reasons">${more}</span>` : nothing}
        <input
          type="radio"
          name="match"
          value=${person.handle}
          .checked=${this._person?.handle === person.handle}
          ?disabled=${!enabled}
          @change=${() => this._choose(person)}
        />
        <grampsjs-icon
          aria-hidden="true"
          path=${mdiCheck}
          color="currentColor"
          width="20"
          height="20"
        ></grampsjs-icon>
      </label>
    </li>`
  }

  // Somebody without a record joins the tree on a relative's page, as with an
  // introduction. Then the search here finds them.
  _renderNewPerson(canDecide) {
    const matches = this._matches
    if (!matches) return nothing
    const labels = {
      child: 'Add as a child of %s',
      spouse: 'Add as the spouse of %s',
    }
    return html`<div class="add">
      <h3>${this._('Not in the tree yet?')}</h3>
      <p>
        ${this._(
          'Add their record on a relative’s page first. Then come back and look again.'
        )}
      </p>
      ${matches.relatives.length
        ? html`<ul>
            ${matches.relatives.map(
              ({person, relation}) => html`<li>
                <a href="/person/${encodeURIComponent(person.grampsId)}"
                  >${this._(
                    labels[relation] ?? 'View %s',
                    [person.name || this._('Unknown'), person.years]
                      .filter(Boolean)
                      .join(' ')
                  )}</a
                >
              </li>`
            )}
          </ul>`
        : nothing}
      <md-text-button
        id="look-again"
        ?disabled=${!canDecide}
        @click=${() => this._loadMatches(true)}
        >${this._('Look again')}</md-text-button
      >
    </div>`
  }

  get _ownRecord() {
    return this.claim.accountWaiting
      ? "Select the person's own record."
      : "Select the applicant's own record."
  }

  _selectPerson({detail}) {
    this._choose(detail?.objects?.[0]?.object)
  }

  _choose(person) {
    if (
      this._busy ||
      this._stale ||
      this._decided ||
      !this.claim.actions.includes('confirm')
    )
      return
    this._error = ''
    this._invited = false
    if (person?.handle && person.handle === this.claim.anchor?.handle) {
      this._person = null
      this._error = this._(this._ownRecord)
    } else {
      this._person = typeof person?.handle === 'string' ? person : null
    }
  }

  async _decide(action) {
    const {id, user_id: userId, version, state, anchor} = this.claim
    const person = this._person?.handle
    if (
      this._busy ||
      this._stale ||
      this._decided ||
      !this.claim.actions.includes(action) ||
      (action === 'reject' && state !== 'open') ||
      !this.appState.permissions?.canEdit ||
      (action === 'confirm' && (!person || person === anchor?.handle))
    )
      return
    const {auth} = this.appState
    const context = this._context
    const override = action === 'confirm' && this._invited
    const current = () =>
      this.isConnected &&
      context === this._context &&
      context.key === joinAccountKey(auth) &&
      this.appState.auth === auth &&
      this.appState.permissions?.canEdit &&
      this.claim?.id === id &&
      this.claim.version === version &&
      this.claim.state === state &&
      this.claim.user_id === userId
    this._error = ''
    this._busy = true
    try {
      const result = await companionRequest(
        auth,
        `/guest-claims/${encodeURIComponent(id)}/${action}`,
        {
          method: 'POST',
          body: {
            version,
            user_id: userId,
            ...(action === 'confirm' ? {person} : {}),
            // Sent only after the reviewer has read the warning.
            ...(override ? {override_invitation: true} : {}),
          },
        }
      )
      if (!current()) return
      const status = guestClaimStatus(result)
      if (
        status?.id !== id ||
        status.state !== (action === 'confirm' ? 'confirmed' : 'rejected')
      ) {
        throw new CompanionError(503)
      }
      this._decided = true
      fireEvent(this, 'companion:guest-claim-refresh')
    } catch (error) {
      if (!current()) return
      if (error.status === 409 && error.code === 'person_invited') {
        this._invited = true
        focusCompanionMessage(this, '#invited')
        return
      }
      this._stale = error.status === 409
      this._error = this._(
        error.status === 422 ? this._ownRecord : joinErrorMessage(error)
      )
      focusCompanionMessage(this, '#guest-claim-error')
    } finally {
      if (current()) this._busy = false
    }
  }
}

customElements.define(
  'grampsjs-companion-guest-claim',
  GrampsjsCompanionGuestClaim
)
