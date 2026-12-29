import {css, html, LitElement, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'

import {companionStyles, focusCompanionMessage} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import {sourceSentences} from './slotFormTemplates.js'
import './GrampsjsSlotForm.js'

class GrampsjsSeveralChildren extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      person: {attribute: false},
      slot: {attribute: false},
      _rowCount: {state: true},
      _source: {state: true},
      _saving: {state: true},
      _rowBusy: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        fieldset,
        .rows {
          display: grid;
          gap: 8px;
          min-inline-size: 0;
        }
        grampsjs-slot-form {
          border-block-start: 1px solid var(--companion-border);
          padding-block: 8px;
        }
        .controls {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }
        button {
          min-height: 44px;
          max-width: 100%;
          overflow-wrap: anywhere;
          font: inherit;
          padding: 8px 12px;
          border-radius: 8px;
          border: 1px solid var(--md-sys-color-outline);
          background: var(--md-sys-color-surface);
          color: var(--md-sys-color-on-surface);
        }
        button[aria-pressed='true'] {
          background: var(--md-sys-color-secondary-container);
          color: var(--md-sys-color-on-secondary-container);
        }
        #several-heading {
          scroll-margin-top: calc(var(--grampsjs-app-bar-height, 64px) + 12px);
        }
      `,
    ]
  }

  constructor() {
    super()
    this._rowCount = 1
  }

  firstUpdated() {
    focusCompanionMessage(this, '#several-heading')
  }

  async _saveChildren() {
    if (this._saving || this._rowBusy || !this._source) return
    this._saving = true
    await this.updateComplete
    try {
      for (const row of this.renderRoot.querySelectorAll(
        'grampsjs-slot-form'
      )) {
        if (
          !this.isConnected ||
          this.appState.companionFeatures?.several !== true
        )
          break
        await row.saveChildRow()
      }
    } finally {
      this._saving = false
    }
  }

  render() {
    if (this.appState.companionFeatures?.several !== true || !this.slot)
      return nothing
    const busy = this._saving || this._rowBusy
    return html`
      <h3 id="several-heading" tabindex="-1">
        ${this._('Add several children')}
      </h3>
      <p>${this.slot.title}</p>
      <fieldset ?disabled=${busy}>
        <legend>${this._('How do you know?')}</legend>
        <div class="controls">
          ${Object.keys(sourceSentences).map(
            source => html` <button
              type="button"
              data-source=${source}
              aria-pressed=${this._source === source}
              @click=${() => {
                this._source = source
              }}
            >
              ${this._(source)}
            </button>`
          )}
        </div>
      </fieldset>
      <div
        class="rows"
        ?inert=${this._saving}
        @companion:row-busy=${() => {
          this._rowBusy = [
            ...this.renderRoot.querySelectorAll('grampsjs-slot-form'),
          ].some(row => row.rowBusy)
        }}
      >
        ${repeat(
          Array.from({length: this._rowCount}, (_, i) => i + 1),
          row => row,
          row => html`<grampsjs-slot-form
            .appState=${this.appState}
            .person=${this.person}
            .slot=${this.slot}
            .batchRow=${row}
            .batchSource=${this._(sourceSentences[this._source])}
            .batchLocked=${this._rowBusy && !this._saving}
          ></grampsjs-slot-form>`
        )}
      </div>
      ${this._saving
        ? html`<p role="status">${this._('Saving children…')}</p>`
        : nothing}
      <div class="controls">
        <md-outlined-button
          id="add-row"
          ?disabled=${busy}
          @click=${() => {
            this._rowCount++
          }}
          >${this._('Add a row')}</md-outlined-button
        >
        <md-filled-button
          id="save-children"
          ?disabled=${busy || !this._source}
          @click=${this._saveChildren}
          >${this._('Save children')}</md-filled-button
        >
        <md-text-button
          ?disabled=${busy}
          @click=${() => fireEvent(this, 'companion:slot-cancelled')}
          >${this._('Done')}</md-text-button
        >
      </div>
    `
  }
}

customElements.define('grampsjs-several-children', GrampsjsSeveralChildren)
