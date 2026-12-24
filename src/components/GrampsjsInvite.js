import {LitElement, html} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import {apiGetTokens, rateLimitBusy, rateLimitWaiting} from '../api.js'
import {inspectInvitation, redeemInvitation} from '../companionApi.js'
import {companionStyles} from '../companionDisplay.js'
import {CompanionStepHistory} from '../companionStepHistory.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import {passwordsMismatch} from './GrampsjsFirstRun.js'

const invitationOutcomes = {
  invitation_used: 'used',
  invitation_expired: 'expired',
  invitation_declined: 'already-declined',
}
const replyAdvice = 'Reply to the email it came in and ask for a new one.'

class GrampsjsInvite extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [companionStyles, companionOnboardingStyles]
  }

  static get properties() {
    return {
      token: {attribute: false},
      _step: {state: true},
      _person: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _waiting: {state: true},
    }
  }

  constructor() {
    super()
    this._step = 'loading'
    this._busy = false
    this._error = ''
    this._history = new CompanionStepHistory(this, step => {
      if (!['welcome', 'password', 'confirm-decline'].includes(this._step))
        return
      this._error = ''
      this._step = step ?? 'welcome'
    })
  }

  disconnectedCallback() {
    this._request?.abort()
    super.disconnectedCallback()
  }

  updated(changed) {
    if (changed.has('token')) this._inspect()
    if (changed.has('_step') && this._step !== 'loading') {
      this.renderRoot.querySelector('h1')?.focus()
    }
  }

  _startRequest() {
    this._request?.abort()
    const request = new AbortController()
    this._request = request
    this._busy = true
    this._waiting = false
    this._error = ''
    return {
      signal: request.signal,
      onRetry: () => {
        if (!request.signal.aborted) this._waiting = true
      },
    }
  }

  _finishRequest({signal}) {
    if (!signal.aborted) {
      this._busy = false
      this._waiting = false
    }
  }

  async _inspect() {
    const options = this._startRequest()
    this._step = 'loading'
    this._person = null
    const token = this.token
    try {
      if (!token) {
        this._step = 'unavailable'
        return
      }
      const {person, username} = await inspectInvitation(token, options)
      if (options.signal.aborted || this.token !== token) return
      this._person = person
      this._account = username
      this._step = 'welcome'
    } catch (error) {
      if (options.signal.aborted || this.token !== token) return
      this._step = error.status === 410 ? this._outcome(error) : 'retry'
      if (error.status === 429) this._step = 'busy'
    } finally {
      this._finishRequest(options)
    }
  }

  // Never include response text or person details in an invitation outcome.
  _outcome(error) {
    this._person = null
    return Object.hasOwn(invitationOutcomes, error.code)
      ? invitationOutcomes[error.code]
      : 'unavailable'
  }

  render() {
    return html`<main class="onboarding">
      <div aria-busy=${this._busy}>${this._renderStep()}</div>
      ${this._waiting
        ? html`<p role="status">${this._(rateLimitWaiting)}</p>`
        : ''}
      ${this._error ? html`<p role="alert">${this._error}</p>` : ''}
    </main>`
  }

  _renderStep() {
    switch (this._step) {
      case 'welcome':
        return html`
          <h1 tabindex="-1">
            ${this._person
              ? this._('Is this you?')
              : this._('Welcome to the family tree')}
          </h1>
          ${this._person
            ? html`<p>
                ${this._person.name}
                ${this._person.years ? html` · ${this._person.years}` : ''}
              </p>`
            : ''}
          <div class="actions">
            <md-filled-button
              id="yes"
              ?disabled=${this._busy}
              @click=${() => this._history.push('password')}
              >${this._person
                ? this._('Yes')
                : this._('Continue')}</md-filled-button
            >
            <md-outlined-button
              id="no"
              ?disabled=${this._busy}
              @click=${() => this._history.push('confirm-decline')}
              >${this._person
                ? this._("No, that's not me")
                : this._('Decline invitation')}</md-outlined-button
            >
          </div>
        `
      case 'password':
        return this._renderPassword()
      case 'confirm-decline':
        return html`
          <h1 tabindex="-1">
            ${this._(
              "Not you? We'll tell the family this link reached the wrong person."
            )}
          </h1>
          <div class="actions">
            <md-filled-button
              id="confirm-decline"
              ?disabled=${this._busy}
              @click=${() => this._redeem(false)}
            >
              ${this._("Yes, it's not me")}
            </md-filled-button>
            <md-outlined-button
              ?disabled=${this._busy}
              @click=${() => this._history.back()}
            >
              ${this._('Go back')}
            </md-outlined-button>
          </div>
        `
      case 'unavailable':
        return html`
          <h1 tabindex="-1">${this._("This invitation link can't be used")}</h1>
          <p>${this._(replyAdvice)}</p>
        `
      case 'used':
        return html`
          <h1 tabindex="-1">
            ${this._("You've already set up your account.")}
          </h1>
          <div class="actions">
            <md-filled-button href="/login?signin=1" target="_self"
              >${this._('Sign in')}</md-filled-button
            >
            <md-outlined-button href="/login?reset=1" target="_self"
              >${this._('Lost password?')}</md-outlined-button
            >
          </div>
        `
      case 'expired':
        return html`<h1 tabindex="-1">
          ${this._(
            'This link has expired. Reply to the email it came in and ask for a new one.'
          )}
        </h1>`
      case 'already-declined':
        return html`<h1 tabindex="-1">
          ${this._(
            'This invitation was declined. If that was a mistake, reply to the email it came in.'
          )}
        </h1>`
      case 'declined':
        return html`<h1 tabindex="-1">${this._('Thank you.')}</h1>`
      case 'busy':
      case 'retry':
        return html`
          <h1 tabindex="-1">
            ${this._(
              this._step === 'busy'
                ? rateLimitBusy
                : 'Could not load the invitation.'
            )}
          </h1>
          <md-filled-button @click=${this._inspect}
            >${this._('Try again')}</md-filled-button
          >
        `
      case 'sign-in':
      case 'sign-in-busy':
        return html`
          <h1 tabindex="-1">${this._('Your password is set')}</h1>
          <p>
            ${this._(
              this._step === 'sign-in-busy'
                ? rateLimitBusy
                : 'Automatic sign-in failed. Sign in with your email address and this password.'
            )}
          </p>
          <md-filled-button href="/login?signin=1" target="_self"
            >${this._('Sign in')}</md-filled-button
          >
        `
      default:
        return this._waiting
          ? ''
          : html`<p role="status">${this._('Loading…')}</p>`
    }
  }

  _renderPassword() {
    return html`
      <h1 tabindex="-1">${this._('Set your password')}</h1>
      <p>
        ${this._(
          'Next time, sign in with your email address and this password.'
        )}
      </p>
      <form
        @submit=${this._submitPassword}
        @input=${this._checkPassword}
        @keydown=${this._handleFormKeydown}
      >
        <input
          class="account-name"
          type="text"
          name="username"
          autocomplete="username"
          readonly
          tabindex="-1"
          aria-hidden="true"
          .value=${this._account ?? ''}
        />
        <div class="fields">
          <div class="field">
            <label for="password">${this._('Password')}</label>
            <input
              id="password"
              name="password"
              type="password"
              autocomplete="new-password"
              minlength="8"
              aria-describedby="password-minimum"
              required
              ?disabled=${this._busy}
            />
            <small id="password-minimum"
              >${this._('Use at least 8 characters.')}</small
            >
          </div>
          <div class="field">
            <label for="confirmation">${this._('Confirm Password')}</label>
            <input
              id="confirmation"
              name="confirmation"
              type="password"
              autocomplete="new-password"
              required
              ?disabled=${this._busy}
            />
          </div>
        </div>
        <div class="actions">
          <md-filled-button type="submit" ?disabled=${this._busy}
            >${this._('Set password and sign in')}</md-filled-button
          >
        </div>
      </form>
    `
  }

  _handleFormKeydown(event) {
    if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
      event.preventDefault()
      event.currentTarget.requestSubmit()
    }
  }

  _checkPassword(event) {
    const {password, confirmation} = event.currentTarget.elements
    password.setCustomValidity(
      password.value && [...password.value].length < 8
        ? this._('Use at least 8 characters.')
        : ''
    )
    confirmation.setCustomValidity(
      passwordsMismatch(password.value, confirmation.value)
        ? this._('Passwords do not match.')
        : ''
    )
  }

  _submitPassword(event) {
    event.preventDefault()
    if (this._busy) return
    this._checkPassword(event)
    if (event.currentTarget.reportValidity()) {
      this._redeem(true, event.currentTarget.elements.password.value)
    }
  }

  async _redeem(isMe, password) {
    if (this._busy) return
    const token = this.token
    const options = this._startRequest()
    try {
      const {username} = await redeemInvitation(token, isMe, password, options)
      if (this.token !== token || options.signal.aborted) return
      this._waiting = false
      if (!isMe) {
        this._step = 'declined'
        return
      }
      const result = await apiGetTokens(username, password, undefined, options)
      if (this.token !== token || options.signal.aborted) return
      if ('error' in result) {
        this._step =
          result.errorType === 'rate_limited' ? 'sign-in-busy' : 'sign-in'
      } else {
        this._step = 'used'
        this._person = null
        fireEvent(this, 'invite:signed-in')
      }
    } catch (error) {
      if (this.token !== token || options.signal.aborted) return
      if (error.status === 410) {
        this._step = this._outcome(error)
      } else {
        this._error =
          error.status === 429
            ? this._(rateLimitBusy)
            : error.status === 422 && error.message
            ? error.message
            : this._('Could not redeem the invitation. Try again.')
      }
    } finally {
      this._finishRequest(options)
    }
  }
}

window.customElements.define('grampsjs-invite', GrampsjsInvite)
