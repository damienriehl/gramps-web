import {LitElement, css, html, nothing} from 'lit'
import {companionStyles} from '../companionDisplay.js'
import {joinAccountKey} from '../companionJoin.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {policyDate} from '../recordings/privacyPolicy.js'

class GrampsjsPolicyNotice extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      policyDate: {attribute: false},
      _dismissed: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        section {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px 16px;
          padding: 8px 16px;
          margin-block-end: 16px;

          box-sizing: border-box;
          border: 1px solid var(--companion-border);
          border-radius: 6px;
          line-height: 1.5;
          overflow-wrap: anywhere;
        }
        p {
          flex: 1 1 24rem;
          margin: 0;
        }
        a,
        button {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 44px;
          min-width: 44px;
          font: inherit;
          color: var(--companion-accent);
        }
        button {
          border: none;
          background: transparent;
          cursor: pointer;
        }
        :focus-visible {
          outline: 2px solid var(--companion-accent);
          outline-offset: 2px;
        }
      `,
    ]
  }

  constructor() {
    super()
    this.policyDate = policyDate
  }

  willUpdate() {
    const {auth} = this.appState
    const key = auth?.claims?.sub
      ? `grampsjs:policy:${joinAccountKey(auth)}`
      : null
    if (this._key === key && this._date === this.policyDate) return
    this._key = key
    this._date = this.policyDate
    this._dismissed = false
    try {
      this._dismissed = key && localStorage.getItem(key) === this.policyDate
    } catch {
      // A reader who blocks storage can still dismiss the notice for this visit.
    }
  }

  _dismiss() {
    this._dismissed = true
    try {
      localStorage.setItem(this._key, this.policyDate)
    } catch {
      // The dismissal lasts until the reader leaves Home.
    }
  }

  render() {
    if (!this._key || this._dismissed) return nothing
    const title = this._('Our privacy policy has changed.')
    return html`<section aria-label=${title}>
      <p>
        ${title}
        ${this._(
          'It now explains what happens when you add a photo, and how recordings become text.'
        )}
      </p>
      <a href="/privacy">${this._('Read the privacy policy')}</a>
      <button
        type="button"
        aria-label=${this._('Dismiss privacy notice')}
        @click=${this._dismiss}
      >
        ${this._('Dismiss')}
      </button>
    </section>`
  }
}

customElements.define('grampsjs-policy-notice', GrampsjsPolicyNotice)
