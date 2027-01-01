import {css, html, LitElement, nothing} from 'lit'
import '@material/web/button/text-button.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {EVERYONE, MY_FAMILY} from '../ownFamily.js'
import {fireEvent} from '../util.js'

class GrampsjsOwnFamilyScope extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return css`
      .family-scope {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px 12px;
      }

      .family-buttons {
        display: inline-flex;
        border: 1px solid var(--md-sys-color-outline);
        border-radius: 9999px;
        overflow: hidden;
      }

      .family-buttons button {
        min-height: 44px;
        padding: 0 16px;
        border: 0;
        background: transparent;
        color: var(--md-sys-color-on-surface);
        font: inherit;
        cursor: pointer;
      }

      .family-buttons button + button {
        border-inline-start: 1px solid var(--md-sys-color-outline);
      }

      .family-buttons button[aria-pressed='true'] {
        background: var(--md-sys-color-primary);
        color: var(--md-sys-color-on-primary);
      }

      .family-buttons button:focus-visible {
        outline: 2px solid currentColor;
        outline-offset: -4px;
      }

      .family-buttons button:disabled {
        opacity: 0.5;
        cursor: default;
      }
    `
  }

  static get properties() {
    return {
      label: {type: String},
      linkedId: {attribute: false},
      scope: {type: String},
      loading: {type: Boolean},
      failed: {type: Boolean},
      count: {type: Number},
      message: {type: String},
      notice: {type: String},
    }
  }

  constructor() {
    super()
    this.count = -1
  }

  _choose(scope) {
    fireEvent(this, 'family:scope-change', {scope})
  }

  render() {
    const {scope} = this
    return html`
      <div class="family-scope">
        <div class="family-buttons" role="group" aria-label=${this.label}>
          <button
            type="button"
            aria-pressed=${scope === MY_FAMILY}
            ?disabled=${!this.linkedId}
            @click=${() => this._choose(MY_FAMILY)}
          >
            ${this._('My family')}
          </button>
          <button
            type="button"
            aria-pressed=${scope === EVERYONE}
            @click=${() => this._choose(EVERYONE)}
          >
            ${this._('Everyone')}
          </button>
        </div>
        ${this._renderFamilyStatus()}
        ${this.notice
          ? html`<span role="status">${this.notice}</span>`
          : nothing}
      </div>
    `
  }

  _renderFamilyStatus() {
    if (this.linkedId === null) {
      return html`<md-text-button href="/identity"
        >${this._('Choose a person')}</md-text-button
      >`
    }
    if (this.failed) {
      return html`
        <span role="alert">${this._('Could not load your family.')}</span>
        <md-text-button
          @click=${() =>
            fireEvent(
              this,
              this.linkedId === undefined ? 'family:link-retry' : 'family:retry'
            )}
          >${this._('Try again')}</md-text-button
        >
      `
    }
    if (this.message) {
      return html`<span role="status">${this.message}</span>`
    }
    if (this.scope === EVERYONE && !this.loading) return nothing
    if (this.loading) {
      return html`<span role="status">${this._('Loading…')}</span>`
    }
    if (this.count < 0) return nothing
    const count = Number(this.count)
    const people = this._(count === 1 ? '1 person' : '%s people', count)
    return html`<span role="status"
      >${this._('Showing your own family (%s).', people)}</span
    >`
  }
}

window.customElements.define(
  'grampsjs-own-family-scope',
  GrampsjsOwnFamilyScope
)
