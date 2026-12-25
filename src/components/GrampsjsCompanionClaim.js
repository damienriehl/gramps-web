import {LitElement, html, nothing} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import {companionRequest} from '../companionApi.js'
import {
  companionAuthorName,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

class GrampsjsCompanionClaim extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [companionStyles, companionOnboardingStyles]
  }

  static get properties() {
    return {
      claim: {attribute: false},
      // Only an owner can take a person from one account and give them to another
      owner: {type: Boolean},
      _busy: {state: true},
      _error: {state: true},
    }
  }

  render() {
    const {claim} = this
    if (!claim) return ''
    const {name, years} = claim.person ?? {}
    const {holder} = claim
    const account = companionAuthorName(
      claim.author ?? claim,
      this._.bind(this)
    )
    const person = name ?? this._('Unknown')
    return html`
      <article aria-label=${this._('Identity claim')} aria-busy=${!!this._busy}>
        <p id="says">
          <strong>${this._('%s says they are %s.', account, person)}</strong>
          ${years ? html` ${this._('(%s)', years)}` : ''}
          ${claim.email ? html`<br />${claim.email}` : ''}
        </p>
        ${holder
          ? html`<p>
              ${this._(
                '%s signed in as %s before.',
                holder.email ?? holder.display_name,
                person
              )}
              ${this.owner
                ? this._(
                    'If you say yes, %s has to choose again.',
                    holder.email ?? holder.display_name
                  )
                : this._('Only the owner can say yes to this.')}
            </p>`
          : ''}
        ${claim.state === 'claimed' ? this._renderActions(claim) : ''}
        ${this._error
          ? html`<p id="claim-error" role="alert" tabindex="-1">
              ${this._error}
            </p>`
          : ''}
      </article>
    `
  }

  _renderActions(claim) {
    const {user_id: userId, person: claimedPerson, holder} = claim
    const person = claimedPerson?.handle
    const canConfirm = Boolean(userId && person && (!holder || this.owner))
    return html`
      <div class="actions">
        ${canConfirm
          ? html`<md-filled-button
              id="confirm"
              ?disabled=${this._busy}
              aria-describedby="says"
              @click=${() =>
                this._decide(claim, holder ? 'transfer' : 'confirm', {
                  user_id: userId,
                  person,
                  ...(holder && {from_user_id: holder.user_id}),
                })}
              >${this._("Yes, that's right")}</md-filled-button
            >`
          : nothing}
        <md-outlined-button
          id="reject"
          ?disabled=${this._busy}
          aria-describedby="says"
          @click=${() => this._decide(claim, 'reject', {})}
          >${this._('Not them')}</md-outlined-button
        >
      </div>
    `
  }

  async _decide(renderedClaim, action, body) {
    if (
      this._busy ||
      this.claim !== renderedClaim ||
      renderedClaim?.state !== 'claimed'
    )
      return
    this._busy = true
    this._error = ''
    const {id} = renderedClaim
    try {
      const {claim} = await companionRequest(
        this.appState.auth,
        `/claims/${encodeURIComponent(id)}/${action}`,
        {method: 'POST', body}
      )
      if (!this.isConnected || this.claim?.id !== id) return
      fireEvent(this, 'companion:claim-updated', {claim})
    } catch (error) {
      this._error =
        error.status === 403
          ? this._('You do not have access to decide this claim.')
          : this._('Could not decide this claim. Try again.')
      focusCompanionMessage(this, '#claim-error')
    } finally {
      this._busy = false
    }
  }
}

window.customElements.define('grampsjs-companion-claim', GrampsjsCompanionClaim)
