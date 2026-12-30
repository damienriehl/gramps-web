import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {companionRequest} from '../companionApi.js'
import {
  companionErrorMessage,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'

const newcomerOf = value =>
  typeof value?.id === 'string' &&
  typeof value.seen === 'string' &&
  typeof value.name === 'string'
    ? value
    : null

// Asks a relative about one person who waits for the admins. The answer informs
// the admins and lets nobody in. Without the server's word there is nothing here.
class GrampsjsNewcomer extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      _newcomer: {state: true},
      _busy: {state: true},
      _said: {state: true},
      _error: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
        }

        section {
          margin-block-end: 12px;
          padding: 16px 20px;
          border-radius: 12px;
          background: var(--grampsjs-panel-color);
          overflow-wrap: anywhere;
        }

        h3 {
          margin: 0 0 4px;
          font-size: 16px;
          color: var(--grampsjs-text-secondary-color);
        }

        p {
          margin: 0;
          line-height: 1.45;
        }

        .who {
          font-size: 19px;
        }

        .actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-block: 14px 10px;
        }

        .hint {
          color: var(--grampsjs-text-secondary-color);
          font-size: 14px;
        }

        #newcomer-said {
          margin-block-end: 12px;
        }

        #newcomer-said:last-child {
          margin-block-end: 0;
        }

        [role='alert'] {
          color: var(--md-sys-color-error);
        }
      `,
    ]
  }

  constructor() {
    super()
    this._reset()
  }

  _reset() {
    this._newcomer = null
    this._busy = false
    this._said = ''
    this._error = ''
  }

  willUpdate() {
    const {auth} = this.appState
    if (auth !== this._auth) {
      this._auth = auth
      this._reset()
      if (auth) this._ask(auth)
    }
  }

  async _ask(auth, refresh = false) {
    try {
      const me = await (this.appState.getCompanionProfile?.(refresh) ??
        companionRequest(auth, '/me'))
      if (me.may_know_newcomers !== true || auth !== this._auth) return
      const {newcomer} = await companionRequest(auth, '/me/newcomer')
      if (auth === this._auth) this._newcomer = newcomerOf(newcomer)
    } catch {
      // The home page works without the question.
    }
  }

  async _answer(answer) {
    const {_auth: auth, _newcomer: newcomer} = this
    if (this._busy || !newcomer) return
    this._busy = true
    this._error = ''
    this._said = ''
    try {
      const {id, seen} = newcomer
      const result = await companionRequest(auth, '/me/newcomer/answer', {
        method: 'POST',
        body: {id, seen, answer},
      })
      if (auth !== this._auth) return
      this._newcomer = newcomerOf(result.newcomer)
      this._said =
        answer === 'skip'
          ? this._('Skipped.')
          : this._('Thanks. The family admins can see your answer.')
      focusCompanionMessage(this, '#newcomer-said')
    } catch (error) {
      if (auth !== this._auth) return
      if (auth.readingBlock) return
      if ([403, 404, 409].includes(error.status)) {
        // An admin was quicker, or the person changed their request.
        this._newcomer = null
        this._said = this._('This has already been taken care of. Thanks.')
        focusCompanionMessage(this, '#newcomer-said')
        this._ask(auth, true)
      } else {
        this._error = companionErrorMessage(error, this._.bind(this))
        focusCompanionMessage(this, '#newcomer-error')
      }
    } finally {
      if (auth === this._auth) this._busy = false
    }
  }

  render() {
    const newcomer = this._newcomer
    if (!newcomer && !this._said) return nothing
    return html`<section
      aria-label=${this._('Do you know this person?')}
      aria-busy=${this._busy}
    >
      ${this._said
        ? html`<p id="newcomer-said" role="status" tabindex="-1">
            ${this._said}
          </p>`
        : nothing}
      ${newcomer ? this._renderQuestion(newcomer) : nothing}
      ${this._error
        ? html`<p id="newcomer-error" role="alert" tabindex="-1">
            ${this._error}
          </p>`
        : nothing}
    </section>`
  }

  _renderQuestion({name, ancestor}) {
    const button = (answer, label) => html`<md-outlined-button
      data-answer=${answer}
      ?disabled=${this._busy}
      @click=${() => this._answer(answer)}
      >${this._(label)}</md-outlined-button
    >`
    return html`<h3>${this._('Do you know this person?')}</h3>
      <p class="who">
        ${this._('%s would like to join the family tree.', name)}
      </p>
      ${ancestor
        ? html`<p>${this._('They chose %s as their ancestor.', ancestor)}</p>`
        : nothing}
      <div class="actions">
        ${button('yes', 'I know them')} ${button('no', "I don't")}
        <md-text-button
          data-answer="skip"
          ?disabled=${this._busy}
          @click=${() => this._answer('skip')}
          >${this._('Skip')}</md-text-button
        >
      </div>
      <p class="hint">
        ${this._(
          'Only the family admins see your answer, and they decide who can join. Not sure? Skip it, and nobody is told.'
        )}
      </p>`
  }
}

customElements.define('grampsjs-newcomer', GrampsjsNewcomer)
