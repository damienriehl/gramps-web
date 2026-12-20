import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {apiGetTokens} from '../api.js'
import {
  CompanionError,
  inspectJoin,
  redeemJoin,
  requestJoin,
} from '../companionApi.js'
import {
  joinErrorMessage,
  joinTextLimit,
  joinTokenPattern,
  resendDelay,
  textLength,
  validJoinName,
  validJoinText,
} from '../companionJoin.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

const fieldMessages = {
  display_name: 'Enter your name (up to 100 characters).',
  email: 'Enter a valid email address.',
  intro: 'Use 500 characters or fewer.',
  password: 'Choose a different password.',
}

const hasSession = () =>
  ['access_token', 'refresh_token', 'id_token'].some(key =>
    localStorage.getItem(key)
  )

class GrampsjsJoin extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      companionOnboardingStyles,
      css`
        .onboarding {
          padding-block-start: clamp(1.5rem, 7vh, 4rem);
        }

        p {
          line-height: 1.5;
        }

        .hint {
          font-size: 0.875em;
          margin: 0;
        }

        textarea {
          resize: vertical;
        }
      `,
    ]
  }

  static get properties() {
    return {
      link: {attribute: false},
      _step: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _invalid: {state: true},
      _count: {state: true},
      _canResend: {state: true},
      _username: {state: true},
    }
  }

  constructor() {
    super()
    this._count = 0
    this._checkSession = this._checkSession.bind(this)
    this._forgetPage = this._forgetPage.bind(this)
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('storage', this._checkSession)
    window.addEventListener('pagehide', this._forgetPage)
    this._inspect()
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    window.removeEventListener('storage', this._checkSession)
    window.removeEventListener('pagehide', this._forgetPage)
    this._clearLink()
    this._username = undefined
  }

  willUpdate(changed) {
    if (changed.has('link') && this._inspectedLink !== this.link)
      this._inspect()
  }

  updated(changed) {
    if (changed.has('_step') || changed.has('link')) {
      this.renderRoot.querySelector('h1')?.focus()
    }
  }

  _clearLink() {
    if (this._inspectedLink) this._inspectedLink.token = ''
    clearTimeout(this._resendTimer)
    this._requestFields = undefined
  }

  _forgetPage() {
    this._clearLink()
    if (this.link) this.link.active = false
    this._username = undefined
    this._busy = false
    this._step = 'unavailable'
  }

  _checkSession(event) {
    const anotherSignIn =
      hasSession() ||
      (event?.newValue &&
        ['access_token', 'refresh_token', 'id_token'].includes(event.key))
    if (
      (this._inspectedLink?.token ||
        (this._signingIn && this._signingIn === this.link)) &&
      anotherSignIn
    ) {
      this._clearLink()
      this._signingIn = null
      this._busy = false
      this._step = 'signed-in'
    }
  }

  _isCurrent(link, token) {
    return this.isConnected && this.link === link && link?.token === token
  }

  async _inspect() {
    if (this._inspectedLink !== this.link) this._clearLink()
    const link = this.link
    this._inspectedLink = link
    this._error = ''
    this._invalid = {}
    this._count = 0
    this._username = undefined
    this._busy = false
    const token = link?.token
    if (token?.length !== 43 || !joinTokenPattern.test(token)) {
      this._clearLink()
      this._step = 'unavailable'
      return
    }
    if (hasSession()) {
      this._checkSession()
      return
    }
    this._step = 'checking'
    try {
      const data = await inspectJoin(link.mode, token)
      if (!this._isCurrent(link, token)) return
      if (hasSession()) {
        this._checkSession()
      } else if (data?.available === true) {
        this._step = link.mode
      } else {
        this._clearLink()
        this._step = 'unavailable'
      }
    } catch (error) {
      if (!this._isCurrent(link, token)) return
      if (error.status === 410) {
        this._clearLink()
        this._step = 'unavailable'
      } else {
        this._error = this._(joinErrorMessage(error))
        this._step = 'retry'
      }
    }
  }

  render() {
    return html`<main class="onboarding">
      <div aria-busy=${!!this._busy}>
        ${this._renderStep()}
        ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}
      </div>
      <p role="status">
        ${this._busy
          ? this._(
              this.link?.mode === 'verify'
                ? 'Setting up your account…'
                : 'Requesting a link…'
            )
          : nothing}
      </p>
    </main>`
  }

  _renderStep() {
    switch (this._step) {
      case 'request':
        return this._renderRequest()
      case 'verify':
        return this._renderPassword()
      case 'email':
        return html`
          <h1 tabindex="-1">${this._('Check your email.')}</h1>
          <p>
            ${this._(
              'If you can join, a link will arrive shortly. Check spam or use your personal invitation.'
            )}
          </p>
          <p>
            ${this._('Already registered?')}
            <md-text-button href="/login" target="_self"
              >${this._('Sign in')}</md-text-button
            >
          </p>
          ${this._canResend
            ? html`<md-outlined-button
                id="resend"
                ?disabled=${this._busy}
                @click=${() => this._sendRequest(this._requestFields)}
                >${this._('Send again')}</md-outlined-button
              >`
            : nothing}
        `
      case 'signed-in':
        return html`<h1 tabindex="-1">
          ${this._('Sign out and reopen the link to continue.')}
        </h1>`
      case 'ready':
        return html`<h1 tabindex="-1">${this._('Your account is ready.')}</h1>`
      case 'sign-in':
        return html`
          <h1 tabindex="-1">${this._('Your account is ready.')}</h1>
          <p>${this._('Your password is set. Sign in with it.')}</p>
          <dl>
            <dt>${this._('Username')}</dt>
            <dd>${this._username}</dd>
          </dl>
          <md-filled-button href="/login" target="_self"
            >${this._('Sign in')}</md-filled-button
          >
        `
      case 'retry':
        return html`<md-outlined-button @click=${this._inspect}
          >${this._('Try again')}</md-outlined-button
        >`
      case 'checking':
        return html`<p role="status">${this._('Checking your link…')}</p>`
      default:
        return html`<h1 tabindex="-1">
          ${this._(
            this.link?.mode === 'verify'
              ? "This link can't be used. Sign in if you already finished, or reopen the family invitation."
              : 'Access is by invitation.'
          )}
        </h1>`
    }
  }

  _renderRequest() {
    return html`
      <h1 tabindex="-1">${this._('Join the family tree')}</h1>
      <form
        novalidate
        @submit=${this._submitRequest}
        @keydown=${this._handleFormKeydown}
      >
        <div class="fields">
          <div class="field">
            <label for="display_name">${this._('Display name')}</label>
            <input
              id="display_name"
              name="display_name"
              autocomplete="name"
              required
              ?disabled=${this._busy}
              aria-invalid=${!!this._invalid.display_name}
              aria-describedby="display_name-error"
            />
            ${this._fieldError('display_name')}
          </div>
          <div class="field">
            <label for="email">${this._('Email')}</label>
            <input
              id="email"
              name="email"
              type="email"
              inputmode="email"
              autocomplete="email"
              autocapitalize="none"
              spellcheck="false"
              required
              ?disabled=${this._busy}
              aria-invalid=${!!this._invalid.email}
              aria-describedby="email-error"
            />
            ${this._fieldError('email')}
          </div>
          <div class="field">
            <label for="intro"
              >${this._('Who are you in the tree? (optional)')}</label
            >
            <p class="hint" id="intro-hint">
              ${this._('Only reviewers can read your answer.')}
            </p>
            <textarea
              id="intro"
              name="intro"
              rows="3"
              ?disabled=${this._busy}
              aria-invalid=${!!this._invalid.intro}
              aria-describedby="intro-hint intro-count intro-error"
              @input=${event => {
                this._count = textLength(event.target.value)
              }}
            ></textarea>
            <p class="hint" id="intro-count">
              ${this._('%s of %s characters', this._count, joinTextLimit)}
            </p>
            ${this._fieldError('intro')}
          </div>
        </div>
        <input type="hidden" name="website" value="" />
        <div class="actions">
          <md-filled-button type="submit" ?disabled=${this._busy}
            >${this._('Email me a link')}</md-filled-button
          >
        </div>
      </form>
    `
  }

  _renderPassword() {
    return html`
      <h1 tabindex="-1">${this._('Set your password')}</h1>
      <form
        novalidate
        @submit=${this._submitPassword}
        @keydown=${this._handleFormKeydown}
      >
        <div class="fields">
          <div class="field">
            <label for="password">${this._('Password')}</label>
            <input
              id="password"
              name="password"
              type="password"
              required
              autocomplete="new-password"
              ?disabled=${this._busy}
              aria-invalid=${!!this._invalid.password}
              aria-describedby="password-error"
            />
            ${this._fieldError('password')}
          </div>
          <div class="field">
            <label for="confirmation">${this._('Confirm password')}</label>
            <input
              id="confirmation"
              name="confirmation"
              type="password"
              required
              autocomplete="new-password"
              ?disabled=${this._busy}
              aria-invalid=${!!this._invalid.confirmation}
              aria-describedby="confirmation-error"
            />
            ${this._fieldError('confirmation')}
          </div>
        </div>
        <div class="actions">
          <md-filled-button type="submit" ?disabled=${this._busy}
            >${this._('Create my account and sign in')}</md-filled-button
          >
        </div>
      </form>
      <p>${this._("Didn't request this? Close this page.")}</p>
    `
  }

  _fieldError(field) {
    const error = this._invalid[field]
    return html`<span id="${field}-error" ?hidden=${!error} role="alert"
      >${error ? this._(error) : nothing}</span
    >`
  }

  async _showInvalid(invalid) {
    this._invalid = invalid
    await this.updateComplete
    this.renderRoot.getElementById(Object.keys(invalid)[0])?.focus()
  }

  _handleFormKeydown(event) {
    if (
      event.key === 'Enter' &&
      !event.isComposing &&
      event.target.tagName === 'INPUT'
    ) {
      event.preventDefault()
      event.currentTarget.requestSubmit()
    }
  }

  _submitRequest(event) {
    event.preventDefault()
    if (this._busy) return
    const fields = event.currentTarget.elements
    const displayName = fields.display_name.value.trim()
    const email = fields.email.value.trim()
    const intro = fields.intro.value
    const invalid = {}
    if (!validJoinName(displayName))
      invalid.display_name = fieldMessages.display_name
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || textLength(email) > 254) {
      invalid.email = fieldMessages.email
    }
    if (!validJoinText(intro)) invalid.intro = fieldMessages.intro
    if (Object.keys(invalid).length) {
      this._showInvalid(invalid)
      return
    }
    this._sendRequest({
      display_name: displayName,
      email,
      ...(intro ? {intro} : {}),
      website: fields.website.value,
    })
  }

  async _sendRequest(fields) {
    const link = this.link
    const token = link?.token
    if (!token || this._busy || !fields) return
    if (hasSession()) {
      this._checkSession()
      return
    }
    this._busy = true
    this._error = ''
    this._invalid = {}
    try {
      const data = await requestJoin(token, fields)
      if (!this._isCurrent(link, token)) return
      if (data?.status !== 'check_email') throw new CompanionError(503)
      const resent = this._step === 'email'
      this._requestFields = fields
      this._canResend = false
      this._step = 'email'
      clearTimeout(this._resendTimer)
      this._resendTimer = setTimeout(() => {
        if (this._isCurrent(link, token)) this._canResend = true
      }, resendDelay)
      if (resent) {
        await this.updateComplete
        if (this._isCurrent(link, token))
          this.renderRoot.querySelector('h1')?.focus()
      }
    } catch (error) {
      if (!this._isCurrent(link, token)) return
      this._handleError(error)
    } finally {
      if (this.link === link) this._busy = false
    }
  }

  _submitPassword(event) {
    event.preventDefault()
    if (this._busy) return
    const {password, confirmation} = event.currentTarget.elements
    if (!password.value || textLength(password.value) > 1024) {
      this._showInvalid({password: fieldMessages.password})
    } else if (password.value !== confirmation.value) {
      this._showInvalid({confirmation: "Passwords don't match."})
    } else {
      this._redeem(password.value, event.currentTarget)
    }
  }

  async _redeem(password, form) {
    const link = this.link
    const token = link?.token
    if (!token || this._busy) return
    if (hasSession()) {
      this._checkSession()
      return
    }
    this._busy = true
    this._error = ''
    this._invalid = {}
    try {
      const {username} = await redeemJoin(token, password)
      if (!this._isCurrent(link, token)) return
      if (typeof username !== 'string' || !username.trim())
        throw new CompanionError(410)
      form.reset()
      this._clearLink()
      this._username = username
      this._signingIn = link
      const current = () =>
        this.isConnected &&
        this._signingIn === link &&
        this.link === link &&
        link.active !== false
      const result = hasSession()
        ? {error: true}
        : await apiGetTokens(
            username,
            password,
            () => current() && !hasSession()
          )
      if (!current()) return
      this._signingIn = null
      if ('error' in result) {
        this._step = hasSession() ? 'signed-in' : 'sign-in'
      } else {
        this._step = 'ready'
        fireEvent(this, 'join:signed-in')
      }
    } catch (error) {
      if (this._isCurrent(link, token)) this._handleError(error)
    } finally {
      if (this.link === link) this._busy = false
    }
  }

  _handleError(error) {
    if (error.status === 410) {
      this._clearLink()
      this._step = 'unavailable'
    } else if (error.status === 422 && this._step === 'verify') {
      this._showInvalid({password: fieldMessages.password})
    } else if (
      error.status === 422 &&
      this._step === 'request' &&
      Object.hasOwn(fieldMessages, error.field) &&
      error.field !== 'password'
    ) {
      this._showInvalid({[error.field]: fieldMessages[error.field]})
    } else {
      this._error = this._(joinErrorMessage(error))
    }
  }
}

customElements.define('grampsjs-join', GrampsjsJoin)
