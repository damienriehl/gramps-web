import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {
  apiGetTokens,
  doLogout,
  hasSavedSession,
  rateLimitBusy,
  rateLimitWaiting,
} from '../api.js'
import {
  CompanionError,
  answerJoinQuestion,
  inspectJoin,
  redeemJoin,
  requestJoin,
} from '../companionApi.js'
import {companionStyles, focusCompanionMessage} from '../companionDisplay.js'
import {CompanionStepHistory} from '../companionStepHistory.js'
import {
  joinErrorMessage,
  joinTextLimit,
  joinTokenPattern,
  minimumPasswordLength,
  resendDelay,
  soonMessage,
  textLength,
  validJoinName,
  validJoinText,
  waitingMessage,
} from '../companionJoin.js'
import {firstName} from '../firstName.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {joinNames, renderOwnName, splitNames} from '../nameFields.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {storageIsTemporary} from '../storageFallback.js'
import {fireEvent} from '../util.js'

// The steps of somebody at a proven mailbox. The Back button moves among them.
const mailboxSteps = ['choose', 'known', 'verify']

const fieldMessages = {
  display_name: 'Enter your first and last name.',
  email: 'Enter a valid email address.',
  intro: 'Use 500 characters or fewer.',
  shared_by: 'Use 100 characters or fewer.',
  password: 'Choose a different password.',
  answer: 'Use 500 characters or fewer.',
}

class GrampsjsJoin extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      companionStyles,
      companionOnboardingStyles,
      css`
        #stories {
          margin-block-start: 32px;
        }

        #stories h2 {
          margin-block: 0 16px;
          font-size: 1.25rem;
        }

        article {
          margin-block-end: 16px;
          border-radius: 12px;
          padding: 16px 20px;
          background: var(--grampsjs-panel-color);
          overflow-wrap: anywhere;
        }

        article h3 {
          margin: 0 0 4px;
          font-size: 1.0625rem;
        }

        article p {
          margin-block: 0 8px;
          line-height: 1.55;
        }

        p {
          line-height: 1.5;
        }

        /* The heading takes focus for screen readers but is not a control. */
        h1:focus-visible {
          outline: none;
        }

        h1 {
          line-height: 1.3;
        }

        .hint {
          margin: 0;
        }

        .registered {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
        }

        .people {
          display: grid;
          gap: 12px;
          justify-items: stretch;
          max-width: 420px;
          margin-block: 16px;
        }

        .who {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 0 8px;
        }

        .people md-outlined-button {
          min-height: 56px;
        }

        .count {
          font-size: 0.875em;
        }

        textarea {
          resize: vertical;
        }

        .field [aria-invalid='true'] {
          border-color: var(--md-sys-color-error);
        }

        .field [role='alert'] {
          color: var(--md-sys-color-error);
        }
      `,
    ]
  }

  static get properties() {
    return {
      link: {attribute: false},
      _step: {state: true},
      _busy: {state: true},
      _waiting: {state: true},
      _error: {state: true},
      _invalid: {state: true},
      _count: {state: true},
      _canResend: {state: true},
      _approval: {state: true},
      _auto: {state: true},
      _choice: {state: true},
      _naming: {state: true},
    }
  }

  constructor() {
    super()
    this._step = 'checking'
    this._busy = false
    this._error = ''
    this._invalid = {}
    this._count = 0
    this._people = []
    this._history = new CompanionStepHistory(this, value => {
      // The answer to a running request decides where to go next.
      if (this._busy || !mailboxSteps.includes(this._step)) return
      this._error = ''
      this._invalid = {}
      this._show(value)
    })
  }

  disconnectedCallback() {
    this._request?.abort()
    clearTimeout(this._resendTimer)
    super.disconnectedCallback()
  }

  updated(changed) {
    if (changed.has('link') && !this._isSameLink(changed.get('link')))
      this._inspect()
    if (changed.has('_step') && this._step !== 'checking') {
      this.renderRoot.querySelector('h1')?.focus()
    } else if (changed.has('_naming') && this._step === 'verify') {
      this.renderRoot
        .querySelector(this._naming ? '#display_name' : 'h1')
        ?.focus()
    }
  }

  // The Back button makes the app read the link of this page again.
  _isSameLink(before) {
    return (
      mailboxSteps.includes(this._step) &&
      Boolean(before?.token) &&
      before.token === this.link?.token &&
      before.mode === this.link.mode
    )
  }

  _startRequest() {
    this._request?.abort()
    const request = new AbortController()
    this._request = request
    this._busy = true
    this._waiting = false
    this._error = ''
    this._invalid = {}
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

  // The token is spent or refused. Drop every copy, including the one that
  // the history entry keeps for a reload.
  _forgetToken() {
    const {state} = window.history
    if (state?.join && state.join.token === this.link?.token) {
      window.history.replaceState({...state, join: undefined}, '')
    }
    this.link.token = ''
    this._fields = undefined
    clearTimeout(this._resendTimer)
  }

  _remember(sent) {
    const {state} = window.history
    if (state?.join) {
      window.history.replaceState({...state, join: {...state.join, sent}}, '')
    }
  }

  // Never replace the account that someone else left signed in here.
  _isSignedIn() {
    // Somebody who answers a question can have an account already.
    if (this.link?.mode === 'answer' || !hasSavedSession()) return false
    this._step = 'signed-in'
    return true
  }

  async _inspect() {
    const options = this._startRequest()
    clearTimeout(this._resendTimer)
    this._step = 'checking'
    this._fields = undefined
    this._people = []
    this._you = null
    this._person = null
    this._choice = ''
    this._naming = false
    this._count = 0
    const {link} = this
    try {
      if (this._isSignedIn()) return
      if (!joinTokenPattern.test(link?.token ?? '')) {
        this._step = 'unavailable'
        return
      }
      const data = await inspectJoin(link.mode, link.token, options)
      if (options.signal.aborted || this._isSignedIn()) return
      if (data.available !== true) throw new CompanionError(410)
      this._approval = data.approval_required === true
      this._auto = data.auto === true
      this._account = data.email
      this._typedName = data.name ?? ''
      this._canResend = false
      if (link.mode === 'verify' && data.people?.length) {
        this._meet(data)
        return
      }
      this._start = 'verify'
      this._step =
        link.mode === 'request' && window.history.state?.join?.sent
          ? 'email'
          : link.mode
    } catch (error) {
      if (options.signal.aborted) return
      if (error.status === 410) {
        this._forgetToken()
        this._step = 'unavailable'
      } else if (error.code === 'join_paused') {
        this._step = 'paused'
      } else {
        this._error = this._(joinErrorMessage(error))
        this._step = 'retry'
      }
    } finally {
      this._finishRequest(options)
    }
  }

  render() {
    return html`<main class="onboarding">
      <div aria-busy=${this._busy}>${this._renderStep()}</div>
      ${this._error
        ? html`<p id="join-error" role="alert" tabindex="-1">${this._error}</p>`
        : nothing}
      <p role="status">${this._renderProgress()}</p>
    </main>`
  }

  _renderProgress() {
    if (this._waiting) return this._(rateLimitWaiting)
    if (!this._busy) return nothing
    return this._(
      {
        verify: 'Setting up your account…',
        checking: 'Checking your link…',
        answer: 'Sending your answer…',
      }[this._step] ?? 'Requesting a link…'
    )
  }

  _renderStep() {
    switch (this._step) {
      case 'request':
        return this._renderRequest()
      case 'verify':
        return this._renderPassword()
      case 'email':
        return this._renderCheckEmail()
      case 'pending':
        return this._renderPending()
      case 'choose':
        return this._renderChoose()
      case 'known':
        return this._renderKnown()
      case 'answer':
        return this._renderQuestion()
      case 'answered':
        return html`
          <h1 tabindex="-1">${this._('Thank you!')}</h1>
          <p>
            ${this._(
              "We've got your answer. You don't need to do anything else."
            )}
          </p>
          <md-filled-button href="/" target="_self"
            >${this._('Open the family site')}</md-filled-button
          >
        `
      case 'signed-in':
        return html`
          <h1 tabindex="-1">${this._("You're already signed in.")}</h1>
          <p>
            ${this._(
              'Is this link for somebody else? Then sign out and go on. Whoever is signed in now can sign in again later.'
            )}
          </p>
          <div class="actions">
            <md-filled-button
              id="sign-out"
              ?disabled=${this._busy}
              @click=${this._signOut}
              >${this._('Sign out and go on')}</md-filled-button
            >
            <md-outlined-button href="/" target="_self"
              >${this._('Browse the tree')}</md-outlined-button
            >
          </div>
        `
      case 'ready':
        return html`<h1 tabindex="-1">${this._('Your account is ready.')}</h1>`
      case 'other-browser':
        return html`
          <h1 tabindex="-1">${this._('Your account is ready.')}</h1>
          <p>
            ${this._(
              "This browser can't keep you signed in. Open the family site in Safari or Chrome, and sign in with your email address and the password you just chose."
            )}
          </p>
        `
      case 'sign-in':
      case 'sign-in-busy':
        return html`
          <h1 tabindex="-1">${this._('Your account is ready.')}</h1>
          <p>
            ${this._(
              this._step === 'sign-in-busy'
                ? rateLimitBusy
                : 'Sign in with your email address and the password you just chose.'
            )}
          </p>
          ${this._renderSignIn()}
        `
      case 'paused':
        return html`
          <h1 tabindex="-1">${this._('Sign-up is taking a short break.')}</h1>
          <p>
            ${this._(
              'Nothing is wrong with your link. Please try it again tomorrow.'
            )}
          </p>
          <p class="registered">
            ${this._('Already registered?')}
            <md-text-button href="/login?signin=1" target="_self"
              >${this._('Sign in')}</md-text-button
            >
          </p>
        `
      case 'retry':
        return html`
          <h1 tabindex="-1">${this._("We couldn't check your link.")}</h1>
          <md-filled-button @click=${this._inspect}
            >${this._('Try again')}</md-filled-button
          >
        `
      case 'unavailable':
        if (this.link?.mode === 'answer') {
          return html`
            <h1 tabindex="-1">${this._("This link can't be used.")}</h1>
            <p>
              ${this._(
                'You may have answered already. Then there is nothing left to do.'
              )}
            </p>
          `
        }
        return this.link?.mode === 'verify'
          ? html`
              <h1 tabindex="-1">${this._("This link can't be used.")}</h1>
              <p>
                ${this._(
                  'Sign in if you already finished, or reopen the family invitation. If we asked you to wait for an email, please watch for it.'
                )}
              </p>
              ${this._renderSignIn()}
            `
          : html`
              <h1 tabindex="-1">${this._('Access is by invitation.')}</h1>
              <p>
                ${this._(
                  'If this link came from the family group, ask a family admin for a new one.'
                )}
              </p>
            `
      default:
        return nothing
    }
  }

  // The stories come from the server's private settings, as text.
  _renderPending() {
    const {name, stories} = this._welcome ?? {}
    const known = Array.isArray(stories) ? stories.slice(0, 2) : []
    return html`
      <h1 tabindex="-1">
        ${name
          ? this._('Thanks, %s!', firstName(name))
          : this._('Your email is confirmed.')}
      </h1>
      <p>${this._(this._welcome?.soon ? soonMessage : waitingMessage)}</p>
      ${known.length
        ? html`<section id="stories" aria-labelledby="stories-title">
            <h2 id="stories-title">${this._('While you wait')}</h2>
            ${known.map(
              ({title, text, year, place}) => html`<article>
                <h3>${title}</h3>
                ${year || place
                  ? html`<p class="hint">
                      ${[year, place].filter(Boolean).join(' · ')}
                    </p>`
                  : nothing}
                ${String(text)
                  .split(/\n+/)
                  .map(line => html`<p>${line}</p>`)}
              </article>`
            )}
          </section>`
        : nothing}
    `
  }

  // Couples often share a mailbox. The mailed link has proved it, so the page
  // may name who is there.
  _renderChoose() {
    return html`
      <h1 tabindex="-1">
        ${this._(
          this._people.length > 1 ? 'Which of you is this?' : 'Is this you?'
        )}
      </h1>
      <div class="people">
        ${this._people.map(
          person => html`<md-outlined-button
            data-person=${person.id}
            @click=${() => this._choose(person)}
            >${person.name || this._('Unknown')}</md-outlined-button
          >`
        )}
        ${this._full
          ? nothing
          : html`<md-outlined-button
              data-person="none"
              @click=${() => this._choose(null)}
              >${this._("I'm someone else")}</md-outlined-button
            >`}
      </div>
      ${this._full
        ? html`<p>
            ${this._(
              "Somebody else? This email address can't hold any more accounts. Open the family invitation again and use another one."
            )}
          </p>`
        : nothing}
    `
  }

  _renderKnown() {
    const {name, kind} = this._person
    return html`
      <h1 tabindex="-1">
        ${name
          ? this._('Hi, %s!', firstName(name))
          : this._('You already have an account.')}
      </h1>
      ${kind === 'account'
        ? html`<p>
              ${this._(
                'You already have an account. Sign in with this email address and your own password.'
              )}
            </p>
            <p>
              ${this._(
                'Forgot it? Choose "Lost password?" on the next page. The email says for whom it is.'
              )}
            </p>`
        : html`<p>
            ${this._(
              "You've already signed up. We'll email you as soon as your account is ready."
            )}
          </p>`}
      <div class="actions">
        ${kind === 'account' ? this._renderSignIn() : nothing}
        ${this._renderNotMe()}
      </div>
    `
  }

  _renderNotMe() {
    return html`<md-text-button
      type="button"
      id="not-me"
      ?disabled=${this._busy}
      @click=${() => {
        if (this._start === 'choose') this._history.back()
        else this._history.push('list')
      }}
      >${this._("That's not me")}</md-text-button
    >`
  }

  // Somebody can open the mail that another person at the mailbox asked for.
  _renderWho() {
    if (this._naming) return nothing
    const name = this._person?.name || (this._choice ? '' : this._typedName)
    if (!name) return nothing
    return html`<p class="who">
      ${this._('This account is for %s.', name)}
      ${this._people.length
        ? this._renderNotMe()
        : html`<md-text-button
            type="button"
            id="other-name"
            ?disabled=${this._busy}
            @click=${() => this._history.push('name')}
            >${this._("That's not my name")}</md-text-button
          >`}
    </p>`
  }

  _renderQuestion() {
    return html`
      <h1 tabindex="-1">${this._('How are you related?')}</h1>
      <form novalidate @submit=${this._submitAnswer}>
        <div class="fields">
          <div class="field">
            <label for="answer">${this._('Your answer')}</label>
            <p class="hint" id="answer-hint">
              ${this._(
                "For example: your parents' or grandparents' names. A few words are enough."
              )}
            </p>
            <textarea
              id="answer"
              name="answer"
              rows="4"
              required
              ?disabled=${this._busy}
              aria-invalid=${!!this._invalid.answer}
              aria-describedby="answer-hint answer-error"
            ></textarea>
            ${this._fieldError('answer')}
          </div>
        </div>
        <div class="actions">
          <md-filled-button type="submit" ?disabled=${this._busy}
            >${this._('Send')}</md-filled-button
          >
        </div>
      </form>
    `
  }

  _renderSignIn() {
    return html`<md-filled-button href="/login?signin=1" target="_self"
      >${this._('Sign in')}</md-filled-button
    >`
  }

  _renderCheckEmail() {
    return html`
      <h1 tabindex="-1">${this._('Check your email.')}</h1>
      <p>
        ${this._(
          'If you can join, a link will arrive shortly. If you have a personal invitation, you can use that too.'
        )}
      </p>
      <p>${this._('You can open the link on any phone or computer.')}</p>
      <p>
        ${this._(
          'No email after two minutes? Look in your spam folder, then ask again. The newest email counts, and you can ask up to 4 times a day.'
        )}
      </p>
      ${this._fields
        ? html`<p>
            ${this._('Email address you entered:')}
            <strong>${this._fields.email}</strong>
          </p>`
        : nothing}
      <div class="actions">
        ${this._canResend
          ? html`<md-filled-button
              id="resend"
              ?disabled=${this._busy}
              @click=${() => this._sendRequest(this._fields)}
              >${this._('Send again')}</md-filled-button
            >`
          : nothing}
        <md-outlined-button
          id="change-email"
          ?disabled=${this._busy}
          @click=${this._changeEmail}
          >${this._('Use a different email address')}</md-outlined-button
        >
      </div>
      <p class="registered">
        ${this._('Already registered?')}
        <md-text-button href="/login?signin=1" target="_self"
          >${this._('Sign in')}</md-text-button
        >
      </p>
    `
  }

  _renderRequest() {
    const {
      display_name: name = '',
      email = '',
      intro = '',
      shared_by: sharedBy = '',
    } = this._fields ?? {}
    return html`
      <h1 tabindex="-1">${this._('Join the family tree')}</h1>
      ${this._auto
        ? html`<p>
            ${this._(
              "Enter your name and email. We'll email you a link. Open it, and you're in."
            )}
          </p>`
        : this._approval
        ? html`<p>
            ${this._(
              "We check that everyone here is family. If we already know your email, you're in right away. Otherwise we'll confirm you first."
            )}
          </p>`
        : html`<p>
            ${this._(
              'You can look around right away. To see living relatives too, tell us how you fit into the family.'
            )}
          </p>`}
      <p id="relatives-welcome">
        ${this._(
          "Know a relative who isn't in the group? They're welcome too. You can pass the invitation on to your children, parents, nieces and nephews."
        )}
      </p>
      <form
        novalidate
        @submit=${this._submitRequest}
        @keydown=${this._handleFormKeydown}
      >
        <div class="fields">
          <div class="field">
            ${renderOwnName(this._.bind(this), {
              id: 'display_name',
              names: this._names ?? splitNames(name),
              disabled: this._busy,
              invalid: this._invalid.display_name,
              hint: 'display_name-error',
            })}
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
              .value=${email}
              ?disabled=${this._busy}
              aria-invalid=${!!this._invalid.email}
              aria-describedby="email-error"
            />
            ${this._fieldError('email')}
          </div>
          <div class="field">
            <label for="intro"
              >${this._(
                this._approval || this._auto
                  ? 'How do you fit into the family?'
                  : 'Who are you in the tree?'
              )}
              ${this._('(optional)')}</label
            >
            <p class="hint" id="intro-hint">
              ${this._(
                this._auto
                  ? "For example: your parents' or grandparents' names."
                  : this._approval
                  ? "For example: your parents' or grandparents' names. Only the family admins can read it."
                  : 'Only reviewers can read your answer.'
              )}
            </p>
            <textarea
              id="intro"
              name="intro"
              rows="3"
              .value=${intro}
              ?disabled=${this._busy}
              aria-invalid=${!!this._invalid.intro}
              aria-describedby="intro-hint intro-count intro-error"
              @input=${event => {
                this._count = textLength(event.target.value)
              }}
            ></textarea>
            <p class="hint count" id="intro-count">
              ${this._('%s of %s characters', this._count, joinTextLimit)}
            </p>
            ${this._fieldError('intro')}
          </div>
          ${this._auto ? nothing : this._renderSharedBy(sharedBy)}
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

  _renderSharedBy(sharedBy) {
    return html`<div class="field">
      <label for="shared_by"
        >${this._('Who shared this with you?')} ${this._('(optional)')}</label
      >
      <p class="hint" id="shared-by-hint">
        ${this._('A name is enough. It helps the family admins recognize you.')}
      </p>
      <input
        id="shared_by"
        name="shared_by"
        autocomplete="off"
        .value=${sharedBy}
        ?disabled=${this._busy}
        aria-invalid=${!!this._invalid.shared_by}
        aria-describedby="shared-by-hint shared_by-error"
      />
      ${this._fieldError('shared_by')}
    </div>`
  }

  _renderPassword() {
    return html`
      <h1 tabindex="-1">${this._('Set your password')}</h1>
      <p>
        ${this._("You'll sign in with your email address and this password.")}
      </p>
      ${this._renderWho()}
      <form
        novalidate
        @submit=${this._submitPassword}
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
          ${this._naming
            ? html`<div class="field">
                ${renderOwnName(this._.bind(this), {
                  id: 'display_name',
                  names: this._names,
                  disabled: this._busy,
                  invalid: this._invalid.display_name,
                  hint: 'display_name-error',
                })}
                ${this._fieldError('display_name')}
              </div>`
            : nothing}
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
              aria-describedby="password-minimum password-error"
            />
            <small id="password-minimum" ?hidden=${!!this._invalid.password}
              >${this._('Use at least 8 characters.')}</small
            >
            ${this._fieldError('password')}
          </div>
          <div class="field">
            <label for="confirmation">${this._('Confirm Password')}</label>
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
            >${this._('Create my account')}</md-filled-button
          >
          ${this._naming
            ? html`<md-text-button
                type="button"
                id="back"
                ?disabled=${this._busy}
                @click=${() => this._history.back()}
                >${this._('Back')}</md-text-button
              >`
            : nothing}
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
    // A field stays disabled, and cannot take focus, until the request ends.
    this._busy = false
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

  _changeEmail() {
    clearTimeout(this._resendTimer)
    this._remember(false)
    this._error = ''
    this._count = textLength(this._fields?.intro ?? '')
    this._step = 'request'
  }

  _submitRequest(event) {
    event.preventDefault()
    if (this._busy) return
    const fields = event.currentTarget.elements
    const names = [fields.display_name.value, fields.last_name.value]
    const displayName = joinNames(...names)
    const email = fields.email.value.trim()
    const intro = fields.intro.value
    const sharedBy = fields.shared_by?.value.trim() ?? ''
    const invalid = {}
    if (!names.every(name => name.trim()) || !validJoinName(displayName))
      invalid.display_name = fieldMessages.display_name
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || textLength(email) > 254) {
      invalid.email = fieldMessages.email
    }
    if (!validJoinText(intro)) invalid.intro = fieldMessages.intro
    if (sharedBy && !validJoinName(sharedBy))
      invalid.shared_by = fieldMessages.shared_by
    if (Object.keys(invalid).length) {
      this._error = ''
      this._showInvalid(invalid)
      return
    }
    this._names = names
    this._sendRequest({
      display_name: displayName,
      email,
      ...(intro.trim() ? {intro} : {}),
      ...(sharedBy ? {shared_by: sharedBy} : {}),
      website: fields.website.value,
    })
  }

  async _sendRequest(fields) {
    if (this._busy || !fields || this._isSignedIn()) return
    const {token} = this.link
    const options = this._startRequest()
    try {
      const data = await requestJoin(token, fields, options)
      if (options.signal.aborted) return
      if (data.status !== 'check_email') throw new CompanionError(503)
      this._fields = fields
      this._canResend = false
      this._remember(true)
      clearTimeout(this._resendTimer)
      this._resendTimer = setTimeout(() => {
        this._canResend = true
      }, resendDelay)
      if (this._step === 'email') focusCompanionMessage(this, 'h1')
      this._step = 'email'
    } catch (error) {
      if (!options.signal.aborted) this._handleError(error)
    } finally {
      this._finishRequest(options)
    }
  }

  _submitPassword(event) {
    event.preventDefault()
    if (this._busy) return
    const {
      password,
      confirmation,
      display_name: first,
      last_name: last,
    } = event.currentTarget.elements
    const length = textLength(password.value)
    this._error = ''
    if (first) {
      this._names = [first.value, last.value]
      if (
        !this._names.every(name => name.trim()) ||
        !validJoinName(joinNames(...this._names))
      ) {
        this._showInvalid({display_name: fieldMessages.display_name})
        return
      }
    }
    if (length < minimumPasswordLength) {
      this._showInvalid({password: 'Use at least 8 characters.'})
    } else if (length > 1024) {
      this._showInvalid({password: fieldMessages.password})
    } else if (password.value !== confirmation.value) {
      this._showInvalid({confirmation: 'Passwords do not match.'})
    } else {
      this._redeem(password.value, {
        choice: this._choice,
        name: first ? joinNames(...this._names) : '',
      })
    }
  }

  // Somebody already uses this mailbox. Without a doubt there is no question.
  _meet({people, full, you}) {
    this._people = people
    this._full = full === true
    this._you = people.find(({id}) => id === you) ?? null
    this._start = this._you ? 'verify' : 'choose'
    this._busy = false
    // After a step on this page, its entry now stands for the new beginning.
    if (this._history.step() === null) this._show(null)
    else this._history.push('start', true)
  }

  _choose(person) {
    this._history.push(person?.id ?? 'none')
  }

  // Show what a history entry stands for: an ID, somebody else, another name,
  // the list, or where this page began.
  _show(entry) {
    const value = entry === 'start' ? null : entry
    const person = this._people.find(({id}) => id === value)
    this._naming = ['none', 'name'].includes(value)
    this._person = person ?? (this._naming ? null : this._you)
    this._choice = value === 'none' ? value : this._person?.id ?? ''
    if (value === 'list' || (!value && this._start === 'choose')) {
      this._step = 'choose'
      return
    }
    if (person && person.kind !== 'invitation') {
      this._step = 'known'
      return
    }
    this._step = 'verify'
    if (value === 'name') this._names = ['', '']
    if (value !== 'none') return
    // A name that belongs to somebody here is not the name of somebody else.
    const typed = firstName(this._typedName)
    this._names = this._people.some(({name}) => firstName(name) === typed)
      ? ['', '']
      : splitNames(this._typedName)
  }

  // One phone for two. The link stays in this page's history entry.
  async _signOut() {
    this._busy = true
    await this.appState.signout?.()
    // Another tab can have signed in since this page opened.
    if (hasSavedSession()) doLogout()
    this._busy = false
    this._inspect()
  }

  async _submitAnswer(event) {
    event.preventDefault()
    if (this._busy) return
    const answer = event.currentTarget.elements.answer.value.trim()
    this._error = ''
    if (!answer || !validJoinText(answer)) {
      this._showInvalid({
        answer: answer ? fieldMessages.answer : 'Write a few words.',
      })
      return
    }
    const options = this._startRequest()
    try {
      const data = await answerJoinQuestion(this.link.token, answer, options)
      if (options.signal.aborted) return
      if (data.status !== 'thanks') throw new CompanionError(503)
      this._forgetToken()
      this._step = 'answered'
    } catch (error) {
      if (!options.signal.aborted) this._handleError(error)
    } finally {
      this._finishRequest(options)
    }
  }

  async _redeem(password, who) {
    if (this._busy || this._isSignedIn()) return
    const {token} = this.link
    const options = this._startRequest()
    try {
      const {username, status, ...welcome} = await redeemJoin(
        token,
        password,
        options,
        who
      )
      if (options.signal.aborted) return
      if (status === 'choose' && Array.isArray(welcome.people)) {
        // Somebody took an account meanwhile. The link still works.
        this._meet(welcome)
        return
      }
      if (status === 'pending') {
        // The account stays closed until an admin confirms this person.
        this._forgetToken()
        this._welcome = welcome
        this._step = 'pending'
        return
      }
      if (!['member', 'guest'].includes(status) || !username) {
        throw new CompanionError(503)
      }
      this._forgetToken()
      this._unlinked = welcome.person === false
      await this._signIn(username, password, options)
    } catch (error) {
      if (!options.signal.aborted) this._handleError(error)
    } finally {
      this._finishRequest(options)
    }
  }

  async _signIn(username, password, options) {
    // Opening the tree reloads the page and loses a session held in memory.
    if (storageIsTemporary()) {
      this._step = 'other-browser'
      return
    }
    if (this._isSignedIn()) return
    const result = await apiGetTokens(username, password, undefined, options)
    if (options.signal.aborted) return
    if (!('error' in result)) {
      this._step = 'ready'
      fireEvent(this, 'join:signed-in', {unlinked: this._unlinked})
    } else if (!this._isSignedIn()) {
      this._step =
        result.errorType === 'rate_limited' ? 'sign-in-busy' : 'sign-in'
    }
  }

  _handleError(error) {
    if (error.status === 410) {
      this._forgetToken()
      this._step = 'unavailable'
    } else if (error.code === 'join_paused') {
      this._step = 'paused'
    } else if (error.code === 'mailbox_full') {
      this._full = true
      this._busy = false
      this._history.push('list', true)
    } else if (error.status === 422 && this._step === 'verify') {
      const field = error.field === 'display_name' ? error.field : 'password'
      this._showInvalid({[field]: fieldMessages[field]})
    } else if (
      error.status === 422 &&
      this._step === 'request' &&
      Object.hasOwn(fieldMessages, error.field) &&
      error.field !== 'password'
    ) {
      this._showInvalid({[error.field]: fieldMessages[error.field]})
    } else {
      this._error = this._(joinErrorMessage(error))
      focusCompanionMessage(this, '#join-error')
    }
  }
}

customElements.define('grampsjs-join', GrampsjsJoin)
