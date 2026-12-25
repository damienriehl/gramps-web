import {css, html, LitElement} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {sharedOutbox} from '../recordings/outbox.js'
import {recordingStyles} from '../recordings/styles.js'
import {sharedUploader} from '../recordings/uploader.js'
import {fireEvent} from '../util.js'

// Throws away a story that is not at the service yet, after a second question.
// Fires `story-discard:done` with {partly}: whether a part of it had gone out.
class GrampsjsStoryDiscard extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: block;
        }

        .sure {
          box-sizing: border-box;
          max-width: 34rem;
          background: var(--md-sys-color-surface);
        }
      `,
    ]
  }

  static get properties() {
    return {
      storyKey: {type: String},
      _asking: {state: true},
      _partly: {state: true},
    }
  }

  constructor() {
    super()
    this.storyKey = ''
    this._asking = false
    this._partly = false
  }

  render() {
    if (!this._asking) {
      return html`<button
        type="button"
        class="plain"
        id="discard"
        @click=${this._ask}
      >
        ${this._('Delete from this device')}
      </button>`
    }
    return html`<div
      class="sure"
      role="group"
      aria-label=${this._('Delete from this device')}
    >
      <p tabindex="-1" id="sure">
        ${this._(
          this._partly
            ? 'Delete this recording? For 30 days, a family admin can restore the part that was sent. Nobody can restore the rest.'
            : "Delete this recording? It hasn't been sent, so nobody can restore it."
        )}
      </p>
      <div class="row">
        <button type="button" id="yes" class="risky" @click=${this._discard}>
          ${this._('Delete')}
        </button>
        <button type="button" id="no" @click=${this._goBack}>
          ${this._('Go back')}
        </button>
      </div>
    </div>`
  }

  async _ask() {
    this._partly = await this._isPartlySent()
    this._asking = true
    await this.updateComplete
    this.renderRoot.querySelector('#sure')?.focus()
  }

  // If the device cannot tell, a part may have gone out.
  async _isPartlySent() {
    const {parts, waiting} = await sharedOutbox()
      .summary(this.storyKey)
      .catch(() => ({parts: 1, waiting: 0}))
    return parts > waiting
  }

  async _goBack() {
    this._asking = false
    await this.updateComplete
    this.renderRoot.querySelector('#discard')?.focus()
  }

  async _discard() {
    // More may have gone out while the person was thinking.
    const partly = this._partly || (await this._isPartlySent())
    await sharedUploader(this.appState.auth).discard(this.storyKey)
    fireEvent(this, 'story-discard:done', {partly})
  }
}

customElements.define('grampsjs-story-discard', GrampsjsStoryDiscard)
