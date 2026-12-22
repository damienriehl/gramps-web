import {LitElement, html} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import {apiGetTokens} from '../api.js'
import {inspectInvitation, redeemInvitation} from '../companionApi.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import {passwordsMismatch} from './GrampsjsFirstRun.js'

class GrampsjsInvite extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return companionOnboardingStyles
  }

  static get properties() {
    return {
      token: {attribute: false},
      _step: {state: true},
      _person: {state: true},
      _busy: {state: true},
      _error: {state: true},
    }
  }

  constructor() {
    super()
    this._step = 'loading'
    this._busy = false
    this._error = ''
  }

  updated(changed) {
    if (changed.has('token')) this._inspect()
    if (changed.has('_step') && this._step !== 'loading') {
      this.renderRoot.querySelector('h1')?.focus()
    }
  }

  async _inspect() {
    this._error = ''
    this._step = 'loading'
    this._person = null
    this._busy = false
    const token = this.token
    if (!token) {
      this._step = 'unavailable'
      return
    }
    try {
      const {person} = await inspectInvitation(token)
      if (this.token !== token || !this.isConnected) return
      this._person = person
      this._step = 'welcome'
    } catch (error) {
      if (this.token !== token || !this.isConnected) return
      this._step = error.status === 410 ? 'unavailable' : 'retry'
    }
  }

  render() {
    return html`<main class="onboarding" aria-busy=${this._busy}>
      ${this._renderStep()}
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
              @click=${() => {
                this._error = ''
                this._step = 'password'
              }}
              >${this._person
                ? this._('Yes')
                : this._('Continue')}</md-filled-button
            >
            <md-outlined-button
              id="no"
              ?disabled=${this._busy}
              @click=${() => this._redeem(false)}
              >${this._person
                ? this._('No')
                : this._('Decline invitation')}</md-outlined-button
            >
          </div>
        `
      case 'password':
        return this._renderPassword()
      case 'unavailable':
        return html`<h1 tabindex="-1">
          ${this._("This invitation link can't be used")}
        </h1>`
      case 'declined':
        return html`<h1 tabindex="-1">${this._('Thank you.')}</h1>`
      case 'retry':
        return html`
          <h1 tabindex="-1">${this._('Could not load the invitation.')}</h1>
          <md-filled-button @click=${this._inspect}
            >${this._('Try again')}</md-filled-button
          >
        `
      case 'sign-in':
        return html`
          <h1 tabindex="-1">${this._('Your password is set')}</h1>
          <p>
            ${this._(
              'Automatic sign-in failed. Sign in with your email address and this password.'
            )}
          </p>
          <md-filled-button href="/login" target="_self"
            >${this._('login')}</md-filled-button
          >
        `
      default:
        return html`<p role="status">${this._('Loading…')}</p>`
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
        <div class="fields">
          <div class="field">
            <label for="password">${this._('Password')}</label>
            <input
              id="password"
              name="password"
              type="password"
              autocomplete="new-password"
              required
              ?disabled=${this._busy}
            />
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
    this._busy = true
    this._error = ''
    try {
      const {username} = await redeemInvitation(token, isMe, password)
      if (this.token !== token || !this.isConnected) return
      if (!isMe) {
        this._step = 'declined'
        return
      }
      const result = await apiGetTokens(username, password)
      if (!this.isConnected) return
      if ('error' in result) {
        this._step = 'sign-in'
      } else {
        this._step = 'loading'
        fireEvent(this, 'invite:signed-in')
      }
    } catch (error) {
      if (this.token !== token || !this.isConnected) return
      if (error.status === 410) {
        this._step = 'unavailable'
      } else {
        this._error =
          error.status === 422 && error.message
            ? error.message
            : this._('Could not redeem the invitation. Try again.')
      }
    } finally {
      if (this.token === token) this._busy = false
    }
  }
}

window.customElements.define('grampsjs-invite', GrampsjsInvite)
