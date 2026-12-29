import {css, html, LitElement, nothing} from 'lit'
import {mdiCheck} from '@mdi/js'

import {companionStyles, focusCompanionMessage} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import './GrampsjsCompanionActions.js'
import './GrampsjsIcon.js'

export const renderJustAddedBadge = translate => html`
  <span class="just-added">
    <grampsjs-icon path=${mdiCheck} aria-hidden="true"></grampsjs-icon>
    ${translate('Just added')}
  </span>
`

export class GrampsjsJustAdded extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      saved: {attribute: false},
      message: {type: String},
      name: {type: String},
      href: {type: String},
      showRelative: {type: Boolean},
      offerAnother: {type: Boolean},
      focusStatus: {type: Boolean},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
          padding: 8px 12px;
          border-inline-start: 3px solid var(--companion-accent);
        }
        p {
          margin: 4px 0;
        }
        #saved-status,
        #added-relative,
        #undo-message {
          scroll-margin-top: calc(var(--grampsjs-app-bar-height, 64px) + 12px);
        }
        .controls {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
        }
      `,
    ]
  }

  updated(changed) {
    if (!this.focusStatus || !changed.has('saved') || !this.saved) return
    const previous = changed.get('saved')
    if (this.saved.undoMessage && previous?.item !== this.saved.item)
      focusCompanionMessage(this, '#undo-message')
    else if (
      previous?.item.id !== this.saved.item.id ||
      (this.saved.reversing && !previous?.reversing)
    )
      focusCompanionMessage(
        this,
        this.saved.undoMessage ? '#undo-message' : '#saved-status'
      )
  }

  render() {
    if (!this.saved) return nothing
    const {
      item,
      slot,
      applied,
      undone,
      reversing,
      undoMessage,
      profileRefresh,
      relationshipRefresh,
    } = this.saved
    const refresh = profileRefresh ?? relationshipRefresh
    const undo = item.actions?.includes('undo') ? 'undo' : 'reverse'
    const refreshMessage =
      refresh === 'failed'
        ? this._('Could not refresh the family picture.')
        : this._('Refreshing the family picture…')
    return html`
      <div id="saved-status" role="status" tabindex="-1">
        ${!reversing && !(undone && undoMessage)
          ? html`<p>${this.message}</p>`
          : nothing}
        ${refresh ? html`<p>${refreshMessage}</p>` : nothing}
      </div>
      ${undoMessage
        ? html`<p id="undo-message" role="alert" tabindex="-1">
            ${undoMessage}
          </p>`
        : nothing}
      ${refresh === 'failed'
        ? html`<md-outlined-button
            @click=${() => {
              focusCompanionMessage(this, '#saved-status')
              fireEvent(this, 'companion:retry-picture-refresh')
            }}
            >${this._('Try again')}</md-outlined-button
          >`
        : nothing}
      ${applied && !undone && !reversing
        ? html`
            ${this.showRelative
              ? html`<p id="added-relative" tabindex="-1">
                  ${this.name} ${renderJustAddedBadge(this._.bind(this))}
                </p>`
              : nothing}
            <div class="controls">
              ${item.actions?.includes(undo)
                ? html`
                    <grampsjs-companion-actions
                      .appState=${this.appState}
                      .item=${item}
                      .allowed=${[undo]}
                      undoOnly
                      .externalSuccess=${true}
                    ></grampsjs-companion-actions>
                  `
                : nothing}
              ${this.offerAnother &&
              !refresh &&
              ['birth', 'sibling', 'marriage', 'parent'].includes(slot.kind)
                ? html`
                    <md-outlined-button
                      @click=${() =>
                        fireEvent(this, 'companion:add-another', {slot})}
                    >
                      ${this._('Add another')}
                    </md-outlined-button>
                  `
                : nothing}
              ${this.href
                ? html`
                    <md-outlined-button href=${this.href}
                      >${this._(
                        'Open %s’s page',
                        this.name
                      )}</md-outlined-button
                    >
                  `
                : nothing}
            </div>
          `
        : nothing}
    `
  }
}

customElements.define('grampsjs-just-added', GrampsjsJustAdded)
