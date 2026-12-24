import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {CompanionError, companionRequest} from '../companionApi.js'
import {
  guestClaimStatus,
  joinAccountKey,
  joinErrorMessage,
} from '../companionJoin.js'
import {companionStyles, focusCompanionMessage} from '../companionDisplay.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent, objectDescription} from '../util.js'
import './GrampsjsFormSelectObject.js'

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
    }
  }

  render() {
    const {claim} = this
    if (!claim || !this.appState.permissions?.canEdit) return nothing
    const canDecide = !this._busy && !this._stale && !this._decided
    const canConfirm = claim.actions.includes('confirm')
    const canReject = claim.state === 'open' && claim.actions.includes('reject')
    return html`
      <article
        aria-label=${this._('Guest identity claim')}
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
        ${claim.anchor
          ? html`<p>
              <strong>${this._('Ancestor only')}</strong><br />${claim.anchor
                .name}
            </p>`
          : nothing}
        ${canConfirm || canReject
          ? html`
              ${canConfirm
                ? html`<p>${this._(this._ownRecord)}</p>
                    <grampsjs-form-select-object
                      .appState=${this.appState}
                      objectType="person"
                      label=${this._('Search people')}
                      ?disabled=${!canDecide}
                      @select-object:changed=${this._selectPerson}
                    ></grampsjs-form-select-object>
                    ${this._person
                      ? html`
                          <p role="status">
                            ${objectDescription(
                              'person',
                              this._person,
                              this.appState.i18n.strings
                            )}
                          </p>
                        `
                      : nothing}`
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

  get _ownRecord() {
    return this.claim.accountWaiting
      ? "Select the person's own record."
      : "Select the applicant's own record."
  }

  _selectPerson({detail}) {
    const person = detail?.objects?.[0]?.object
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
