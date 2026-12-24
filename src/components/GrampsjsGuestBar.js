/*
The slim bar that tells a Guest what they see and how to get full access. It
reads the same on every page, so it never hints at what a page leaves out.
*/

import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/text-button.js'

import {guestClaimLabels} from '../companionJoin.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

const heightProperty = '--grampsjs-guest-bar-height'

class GrampsjsGuestBar extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      // 'browsing', 'open', 'rejected', 'confirmed' or 'upgraded'
      status: {type: String},
    }
  }

  static get styles() {
    return css`
      :host {
        display: block;
      }

      section {
        box-sizing: border-box;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 0 12px;
        min-height: 44px;
        padding: 0 16px;
        border-block-end: 1px solid var(--md-sys-color-outline-variant);
        background: var(--grampsjs-panel-color);
        color: var(--md-sys-color-on-surface);
        font-size: 14px;
        line-height: 1.35;
      }

      p {
        margin: 0;
        padding-block: 4px;
      }

      /* A phone keeps one row: the text wraps beside the button. With large
         text, the button goes below. */
      @media (max-width: 599px) {
        section {
          justify-content: space-between;
          padding-inline: 16px 4px;
        }

        p {
          flex: 1 1 130px;
        }
      }

      md-text-button {
        --md-text-button-container-height: 44px;
        --md-text-button-label-text-weight: 600;
        flex: none;
      }

      @media print {
        :host {
          display: none;
        }
      }
    `
  }

  constructor() {
    super()
    this.status = 'browsing'
  }

  connectedCallback() {
    super.connectedCallback()
    // Views that fill the window leave room for the bar.
    this._observer = new ResizeObserver(() =>
      document.documentElement.style.setProperty(
        heightProperty,
        `${this.offsetHeight}px`
      )
    )
    this._observer.observe(this)
  }

  disconnectedCallback() {
    this._observer.disconnect()
    document.documentElement.style.removeProperty(heightProperty)
    super.disconnectedCallback()
  }

  render() {
    return html`
      <section aria-label=${this._('Your access')}>
        <p role="status">${this._(guestClaimLabels[this.status])}</p>
        ${this._renderAction()}
      </section>
    `
  }

  _renderAction() {
    switch (this.status) {
      case 'browsing':
      case 'rejected':
        return html`<md-text-button href="/identity"
          >${this._('See the whole family')}</md-text-button
        >`
      case 'upgraded':
        return html`<md-text-button
          @click=${() => fireEvent(this, 'guest-bar:close')}
          >${this._('Close')}</md-text-button
        >`
      default:
        return nothing
    }
  }
}

customElements.define('grampsjs-guest-bar', GrampsjsGuestBar)
