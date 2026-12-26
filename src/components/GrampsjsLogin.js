import {html, css, LitElement} from 'lit'

import '@material/web/progress/circular-progress.js'
import '@material/web/button/filled-button'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {mdiCheckCircle} from '@mdi/js'

import './GrampsjsIcon.js'
import {renderOidcButtons} from './GrampsjsOidcButton.js'
import {sharedStyles} from '../SharedStyles.js'
import {isWaitingSignUp, peopleWithPassword} from '../companionApi.js'
import {soonMessage, waitingMessage} from '../companionJoin.js'
import {companionStyles} from '../companionDisplay.js'
import {
  apiGetTokens,
  apiResetPassword,
  apiGetOIDCConfig,
  apiGetRegistrationEnabled,
  apiOIDCLogin,
  rateLimitBusy,
  rateLimitWaiting,
} from '../api.js'
import {signInHeading} from '../routing.js'
import {fireEvent} from '../util.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'

const closedMessage =
  "This account can't open the family tree right now. If that's a mistake, please contact the person who invited you."

class GrampsjsLogin extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      companionStyles,
      css`
        #login-container {
          margin: auto;
          height: 100%;
          width: 100%;
          max-width: 25em;
        }

        #login-form {
          margin: auto;
          max-width: 90vw;
          position: relative;
          top: 20vh;
        }

        #login-form md-filled-button {
          width: 100%;
          margin-bottom: 0.5em;
        }

        .people {
          display: grid;
          gap: 12px;
          margin-block: 16px;
        }

        .people md-outlined-button {
          min-height: 56px;
        }

        /* The heading takes focus for screen readers but is not a control. */
        #which:focus-visible {
          outline: none;
        }

        /* Native outlined text field */
        .text-field-wrapper {
          position: relative;
          width: 100%;
          margin-bottom: 0.7em;
        }

        .text-field-wrapper input {
          width: 100%;
          height: 56px;
          padding: 20px 16px 8px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 4px;
          background: transparent;
          color: var(--md-sys-color-on-surface);
          font-family: var(--grampsjs-body-font-family);
          font-size: 16px;
          font-weight: 400;
          box-sizing: border-box;
          outline: none;
          transition: border-color 0.15s ease;
          caret-color: var(--md-sys-color-primary);
        }

        .text-field-wrapper input:hover:not(:focus) {
          border-color: var(--md-sys-color-on-surface);
        }

        .text-field-wrapper input:focus {
          border: 2px solid var(--md-sys-color-primary);
          /* keep text position stable when border widens */
          padding: 19px 15px 7px;
        }

        .text-field-wrapper label {
          /* override sharedStyles label rules */
          display: block;
          position: absolute;
          left: 12px;
          top: 50%;
          transform: translateY(-50%);
          color: var(--md-sys-color-on-surface-variant);
          font-size: 16px;
          font-weight: 400;
          line-height: 1;
          padding: 0 4px;
          pointer-events: none;
          background: transparent;
          transition: top 0.15s ease, font-size 0.15s ease, color 0.15s ease;
          gap: 0;
          place-items: initial;
        }

        /* Float label when focused or filled */
        .text-field-wrapper input:focus ~ label,
        .text-field-wrapper input:not(:placeholder-shown) ~ label {
          top: 0;
          font-size: 12px;
          background: var(--md-sys-color-background);
        }

        .text-field-wrapper input:focus ~ label {
          color: var(--md-sys-color-primary);
        }

        .button-container {
          display: flex;
          gap: 0.5em;
          margin-top: 1em;
          margin-bottom: 0.5em;
          --button-height: 48px;
        }

        .button-container md-filled-tonal-button,
        .button-container md-filled-button {
          flex: 1;
          height: var(--button-height);
        }

        .button-container md-filled-tonal-button {
          --md-filled-tonal-button-container-height: var(--button-height);
          --md-filled-tonal-button-leading-space: 8px;
          --md-filled-tonal-button-trailing-space: 8px;
          --md-filled-tonal-button-top-space: 0px;
          --md-filled-tonal-button-bottom-space: 0px;
          min-height: var(--button-height);
          max-height: var(--button-height);
        }

        .button-container md-filled-button {
          --md-filled-button-container-height: var(--button-height);
          --md-filled-button-leading-space: 8px;
          --md-filled-button-trailing-space: 8px;
          --md-filled-button-with-leading-icon-leading-space: 8px;
          --md-filled-button-with-leading-icon-trailing-space: 8px;
          --md-filled-button-top-space: 0px;
          --md-filled-button-bottom-space: 0px;
          min-height: var(--button-height);
          max-height: var(--button-height);
        }

        .button-container md-filled-button::part(container) {
          height: var(--button-height);
        }

        p.reset-link {
          padding-top: 1em;
          font-size: 0.9em;
        }

        #sign-in-notice {
          margin: 0.75em 0;
          line-height: 1.4;
          overflow-wrap: anywhere;
        }

        p.forgot-password {
          text-align: center;
          font-size: 0.85em;
          margin-top: 0.75em;
          margin-bottom: 1.5em;
        }

        :focus-visible {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        p.success {
          padding-top: 1em;
          color: var(--grampsjs-alert-success-font-color);
          font-size: 1.2em;
          font-weight: 400;
          --mdc-icon-size: 1.6em;
          line-height: 1.4em;
          text-align: center;
        }

        md-filled-button md-circular-progress {
          --md-circular-progress-size: 22px;
          --md-circular-progress-active-indicator-width: 18;
          --md-circular-progress-active-indicator-color: var(
            --md-sys-color-on-primary
          );
          width: 22px;
          height: 22px;
          margin: -2px;
        }

        hr {
          margin-top: 2em;
          margin-bottom: 2em;
        }
      `,
    ]
  }

  static get properties() {
    return {
      resetpw: {type: Boolean},
      isFormValid: {type: Boolean},
      credentials: {type: Object},
      tree: {type: String},
      sessionExpired: {type: Boolean},
      oidcConfig: {type: Object},
      _loggingIn: {type: Boolean},
      _waiting: {state: true},
      _people: {state: true},
      _notice: {state: true},
      _closed: {state: true},
      _oidcProvider: {type: String},
      _registrationEnabled: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.resetpw = false
    this.isFormValid = false
    this.credentials = {}
    this.tree = ''
    this.sessionExpired = false
    this.oidcConfig = {}
    this._loggingIn = false
    this._oidcProvider = ''
    // undefined while loading, null when the server does not say
    this._registrationEnabled = undefined
    this._boundHandlePageShow = this._handlePageShow.bind(this)
  }

  willUpdate(changed) {
    if (changed.has('tree')) {
      this._loadRegistrationEnabled()
    }
  }

  async _loadRegistrationEnabled() {
    const {tree} = this
    this._registrationEnabled = undefined
    const enabled = await apiGetRegistrationEnabled(tree)
    if (this.tree === tree) {
      this._registrationEnabled = enabled
    }
  }

  // Hidden while loading, so that servers without registration never
  // flash the button.
  _showRegisterButton() {
    if (window.grampsjsConfig.hideRegisterLink) {
      return false
    }
    return (
      this._registrationEnabled === true || this._registrationEnabled === null
    )
  }

  async connectedCallback() {
    super.connectedCallback()
    window.addEventListener('pageshow', this._boundHandlePageShow)
    const config = await apiGetOIDCConfig()
    if (!config.error) {
      this.oidcConfig = config

      if (
        config.enabled &&
        config.disable_local_auth &&
        config.auto_redirect &&
        config.providers &&
        config.providers.length === 1
      ) {
        requestAnimationFrame(() => {
          if (!this.sessionExpired) {
            this._submitOIDCLogin(config.providers[0].id)
          }
        })
      }
    }
  }

  disconnectedCallback() {
    window.removeEventListener('pageshow', this._boundHandlePageShow)
    super.disconnectedCallback()
  }

  // a page restored from the back/forward cache must not keep showing
  // a login in progress
  _handlePageShow(e) {
    if (e.persisted) {
      this._loggingIn = false
      this._oidcProvider = ''
    }
  }

  render() {
    if (this.resetpw) {
      return this._renderResetPw()
    }
    if (this._people) {
      return this._renderPeople()
    }
    return this._renderLogin()
  }

  _renderLogin() {
    const localAuthDisabled =
      this.oidcConfig?.enabled && this.oidcConfig?.disable_local_auth

    return html`
      <div id="login-container">
        <form
          id="login-form"
          @submit="${this._submitLogin}"
          @keydown="${this._handleFormKeydown}"
        >
          <h2>${signInHeading(this.appState, this._.bind(this))}</h2>
          ${this.sessionExpired
            ? html`<p role="status">${this._('Please sign in again.')}</p>`
            : ''}
          ${localAuthDisabled
            ? ''
            : html`
                <div class="text-field-wrapper">
                  <input
                    id="username"
                    name="username"
                    type="text"
                    autocomplete="username"
                    autocapitalize="off"
                    placeholder=" "
                    required
                    .value="${this.credentials.username || ''}"
                    @input="${this._credChanged}"
                    @change="${this._credChanged}"
                  />
                  <label for="username">${this._('Email or username')}</label>
                </div>
                <div class="text-field-wrapper">
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autocomplete="current-password"
                    placeholder=" "
                    required
                    .value="${this.credentials.password || ''}"
                    @input="${this._credChanged}"
                    @change="${this._credChanged}"
                  />
                  <label for="password">${this._('Password')}</label>
                </div>
                <div class="button-container">
                  ${this._showRegisterButton()
                    ? html`
                        <md-filled-tonal-button
                          @click="${() =>
                            this._handleNav(
                              this.tree ? `register/${this.tree}` : 'register'
                            )}"
                        >
                          ${this._('Register new account')}
                        </md-filled-tonal-button>
                      `
                    : ''}
                  <md-filled-button type="submit" ?disabled=${this._loggingIn}>
                    ${this._loggingIn
                      ? html`<md-circular-progress
                          slot="icon"
                          indeterminate
                        ></md-circular-progress>`
                      : ''}
                    ${this._('Sign in')}
                  </md-filled-button>
                </div>
                ${this._waiting
                  ? html`<p role="status">${this._(rateLimitWaiting)}</p>`
                  : ''}
                ${this._notice
                  ? html`<p id="sign-in-notice" role="alert">
                      ${this._(this._notice)}
                    </p>`
                  : ''}
                ${this._closed
                  ? ''
                  : html`<p class="forgot-password">
                      <md-text-button
                        ?disabled=${this._loggingIn}
                        @click="${() => {
                          this.resetpw = true
                        }}"
                        >${this._('Lost password?')}</md-text-button
                      >
                    </p>`}
              `}
          ${this.oidcConfig?.enabled &&
          this.oidcConfig?.providers &&
          !localAuthDisabled
            ? html`<hr />`
            : ''}
          ${this.oidcConfig?.enabled && this.oidcConfig?.providers
            ? renderOidcButtons(this.oidcConfig.providers, {
                translate: (...args) => this._(...args),
                loadingProvider: this._oidcProvider,
                onClick: id => this._submitOIDCLogin(id),
              })
            : ''}
        </form>
      </div>
    `
  }

  _handleNav(path) {
    fireEvent(this, 'nav', {path})
  }

  _credChanged(e) {
    this.credentials = {...this.credentials, [e.target.id]: e.target.value}
    // Another address or password can belong to an account that is open.
    if (this._closed) {
      this._closed = false
      this._notice = ''
    }
  }

  // md-filled-button[type="submit"] is not recognized by browsers as the
  // form's default submit button, so pressing Enter in an input does not
  // implicitly submit. Bridge it to a real submit event.
  // eslint-disable-next-line class-methods-use-this
  _handleFormKeydown(event) {
    if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
      event.preventDefault()
      event.currentTarget.requestSubmit()
    }
  }

  _renderResetPw() {
    return html`
      <div id="login-container">
        <form
          id="login-form"
          @submit="${this._resetPw}"
          @keydown="${this._handleFormKeydown}"
        >
          <h2>${this._('Reset password')}</h2>
          <div id="inner-form">
            <div class="text-field-wrapper">
              <input
                id="username"
                name="username"
                type="text"
                autocomplete="username"
                autocapitalize="off"
                placeholder=" "
              />
              <label for="username">${this._('Email or username')}</label>
            </div>
            <md-filled-button type="submit" style="width: 100%;">
              ${this._('Reset password')}
            </md-filled-button>
          </div>
          <p class="success" id="reset-success" style="display:none;">
            <grampsjs-icon
              path="${mdiCheckCircle}"
              color="currentColor"
            ></grampsjs-icon
            ><br />
            ${this._(
              'If an account matches, a password reset link is on its way. If two of you share this email, each of you gets one.'
            )}
          </p>
          <p class="reset-link">
            <md-text-button
              @click="${() => {
                this.resetpw = false
                if (new URLSearchParams(window.location.search).has('reset')) {
                  window.history.replaceState(
                    window.history.state,
                    '',
                    window.location.pathname
                  )
                }
              }}"
              >${this._('Back to login')}</md-text-button
            >
          </p>
        </form>
      </div>
    `
  }

  // Two people at one mailbox chose the same password. Only somebody who knows
  // it gets to this question.
  _renderPeople() {
    const {people, password} = this._people
    return html`
      <div id="login-container">
        <div id="login-form">
          <h2 id="which" tabindex="-1">${this._('Which of you is this?')}</h2>
          <div class="people">
            ${people.map(
              ({username, name}) => html`<md-outlined-button
                data-user=${username}
                ?disabled=${this._loggingIn}
                @click=${() => this._signIn(username, password)}
                >${name}</md-outlined-button
              >`
            )}
          </div>
          <p>
            ${this._(
              'More than one of you uses this password. That works, but a password of your own is safer.'
            )}
          </p>
          ${this._notice
            ? html`<p id="sign-in-notice" role="alert">
                ${this._(this._notice)}
              </p>`
            : ''}
          <md-text-button
            ?disabled=${this._loggingIn}
            @click=${() => {
              this._people = null
              this._notice = ''
              this.updateComplete.then(() =>
                this.shadowRoot.getElementById('password')?.focus()
              )
            }}
            >${this._('Cancel')}</md-text-button
          >
        </div>
      </div>
    `
  }

  async _askWho(username, password) {
    const people = await peopleWithPassword(username, password)
    if (people.length === 1) {
      this._loggingIn = false
      this._signIn(people[0].username, password)
      return true
    }
    if (people.length < 2) return false
    this._loggingIn = false
    this._people = {people, password}
    await this.updateComplete
    this.shadowRoot.getElementById('which')?.focus()
    return true
  }

  async _submitLogin(e) {
    // Prevent the native form submit/navigation
    e?.preventDefault()
    e?.stopPropagation()

    // Read directly from the DOM rather than this.credentials: autofill
    // doesn't always fire input/change events, which could otherwise leave
    // stale (empty) values in reactive state.
    const username = this.shadowRoot.getElementById('username')?.value
    const password = this.shadowRoot.getElementById('password')?.value

    if (!username?.trim() || !password || this._loggingIn) {
      return
    }
    this._signIn(username, password)
  }

  _signIn(username, password) {
    this._loggingIn = true
    this._notice = ''
    this._closed = false
    apiGetTokens(username, password, undefined, {
      onRetry: () => {
        this._waiting = true
      },
    }).then(async res => {
      this._waiting = false
      if ('error' in res) {
        // The password was right. A sign-up that a reviewer has not decided is
        // told to wait. A new password would help none of the others.
        if (
          res.errorType === 'ambiguous_credentials' &&
          (await this._askWho(username, password))
        )
          return
        const waiting =
          res.errorType === 'account_disabled' &&
          (await isWaitingSignUp(username, password))
        this._loggingIn = false
        // The message stays in the form. A bar at the bottom of the screen
        // would cover "Lost password?" when the text is large.
        if (waiting) {
          this._notice = `${this._('Thanks for signing up!')} ${this._(
            waiting === 'soon' ? soonMessage : waitingMessage
          )}`
        } else if (res.errorType === 'account_disabled') {
          this._notice = closedMessage
          this._closed = true
        } else if (res.errorType === 'rate_limited') {
          this._notice = rateLimitBusy
        } else if (res.errorType === 'ambiguous_credentials') {
          this._notice = this._(
            "More than one person uses this email and password. Use '%s' to set a different password for one of you.",
            this._('Lost password?')
          )
        } else {
          this._notice = res.error
        }
      } else {
        // The sign-in page leaves the history, so Back does not return to it.
        document.location.replace('/')
      }
    })
  }

  async _submitOIDCLogin(providerId) {
    if (!providerId) {
      this._showError('No OIDC provider specified')
      return
    }
    this._oidcProvider = providerId
    const res = await apiOIDCLogin(providerId, this.tree)
    if ('error' in res) {
      this._oidcProvider = ''
      this._showError(res.error)
    }
  }

  async _resetPw(e) {
    e?.preventDefault()
    e?.stopPropagation()

    const username = this.shadowRoot.getElementById('username').value
    if (!username.trim()) {
      this._showError(this._('Email or username must not be empty.'))
      return
    }
    const res = await apiResetPassword(username, this.appState?.i18n?.lang)
    const innerForm = this.shadowRoot.getElementById('inner-form')
    const divSuccess = this.shadowRoot.getElementById('reset-success')
    if ('error' in res) {
      this._showError(res.error)
    } else {
      divSuccess.style.display = 'block'
      innerForm.style.display = 'none'
    }
  }

  _showError(message) {
    fireEvent(this, 'grampsjs:error', {message})
  }
}

window.customElements.define('grampsjs-login', GrampsjsLogin)
