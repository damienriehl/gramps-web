import {css, html, LitElement, nothing} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/text-button.js'
import '@material/web/chips/filter-chip.js'
import '@material/web/textfield/outlined-text-field.js'

import {companionRequest} from '../companionApi.js'
import {
  canSuggestCompanionChange,
  companionErrorMessage,
  companionStyles,
  choiceChipStyles,
  focusCompanionMessage,
  photoProblems,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import './GrampsjsImg.js'

// Let a relative tell the reviewers about a photo. The report never changes
// the tree. With several photos, the relative first picks one.
class GrampsjsCompanionPhotoReport extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      media: {attribute: false},
      person: {type: String},
      _open: {state: true},
      _photo: {state: true},
      _problem: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _sent: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      choiceChipStyles,
      css`
        :host {
          display: block;
          margin-block: 12px;
        }
        form {
          display: grid;
          gap: 12px;
          max-width: 42rem;
          padding: 12px;
          border: 1px solid var(--companion-border);
          border-radius: 8px;
          background: var(--companion-surface);
        }
        h3,
        p {
          margin: 0;
        }
        h3 {
          font-size: 1.125rem;
        }
        .controls {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }
        .photos {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
          gap: 6px;
        }
        .photos button {
          padding: 3px;
          border: 2px solid transparent;
          border-radius: 8px;
          background: none;
          aspect-ratio: 1;
          overflow: hidden;
          cursor: pointer;
        }
        .photos button[aria-pressed='true'] {
          border-color: var(--companion-accent);
          background: var(--md-sys-color-primary-container);
        }
        .photos grampsjs-img {
          display: block;
          width: 100%;
          height: 100%;
          pointer-events: none;
        }
        md-outlined-text-field {
          width: 100%;
        }
        [role='alert'] {
          color: var(--md-sys-color-error);
        }
      `,
    ]
  }

  constructor() {
    super()
    this.media = []
    this.person = ''
    this._reset()
  }

  _reset() {
    this._open = false
    this._photo = ''
    this._problem = ''
    this._busy = false
    this._error = ''
    this._sent = false
  }

  willUpdate(changed) {
    // Another person's page or another photo starts afresh.
    if (
      changed.has('person') ||
      (changed.has('media') &&
        this._photo &&
        !this.media.some(({handle}) => handle === this._photo))
    )
      this._reset()
  }

  render() {
    if (!this.media?.length || !canSuggestCompanionChange(this.appState))
      return ''
    return html`
      ${this._open
        ? this._renderForm()
        : html`<md-outlined-button id="report-photo" @click=${this._start}
            >${this._(
              this.person
                ? 'Something’s wrong with a photo'
                : 'Something’s wrong with this photo'
            )}</md-outlined-button
          >`}
      ${this._sent
        ? html`<p id="report-sent" role="status" tabindex="-1">
            ${this._(
              'Thank you. An admin will look at it. You can follow it in My suggestions.'
            )}
          </p>`
        : ''}
    `
  }

  _renderForm() {
    return html`<form novalidate @submit=${this._submit}>
      <h3 id="report-title" tabindex="-1">
        ${this._('Something’s wrong with this photo')}
      </h3>
      ${this.media.length > 1
        ? html`<p id="which-photo">${this._('Which photo?')}</p>
            <div class="photos" role="group" aria-labelledby="which-photo">
              ${this.media.map(
                ({handle, desc, mime, checksum}, index) => html`<button
                  type="button"
                  value=${handle}
                  aria-pressed=${this._photo === handle}
                  aria-label=${desc || this._('Photo %s', index + 1)}
                  ?disabled=${this._busy}
                  @click=${() => this._choose('_photo', handle)}
                >
                  <grampsjs-img
                    square
                    cover
                    handle=${handle}
                    size="200"
                    mime=${mime ?? ''}
                    checksum=${checksum ?? ''}
                  ></grampsjs-img>
                </button>`
              )}
            </div>`
        : ''}
      <p id="what-is-wrong">${this._('What is wrong?')}</p>
      <div class="controls" role="group" aria-labelledby="what-is-wrong">
        ${Object.entries(photoProblems).map(
          ([problem, label]) => html`<md-filter-chip
            data-problem=${problem}
            label=${this._(label)}
            .selected=${this._problem === problem}
            ?disabled=${this._busy}
            @click=${event => {
              event.preventDefault()
              this._choose('_problem', problem)
            }}
          ></md-filter-chip>`
        )}
      </div>
      <md-outlined-text-field
        name="note"
        type="textarea"
        rows="2"
        maxlength="500"
        label=${this._('What should we know? (optional)')}
        ?disabled=${this._busy}
      ></md-outlined-text-field>
      <p>
        ${this._(
          'An admin will check it. The photo stays as it is until then.'
        )}
      </p>
      ${this._error
        ? html`<p id="report-error" role="alert" tabindex="-1">
            ${this._error}
          </p>`
        : nothing}
      <div class="controls">
        <md-filled-button type="submit" ?disabled=${this._busy}
          >${this._('Send to an admin')}</md-filled-button
        >
        <md-text-button
          type="button"
          ?disabled=${this._busy}
          @click=${this._cancel}
          >${this._('Cancel')}</md-text-button
        >
      </div>
    </form>`
  }

  _start() {
    this._reset()
    this._open = true
    if (this.media.length === 1) this._photo = this.media[0].handle
    focusCompanionMessage(this, '#report-title')
  }

  async _cancel() {
    this._reset()
    await this.updateComplete
    this.renderRoot.querySelector('#report-photo')?.focus()
  }

  _choose(field, value) {
    this[field] = value
    this._error = ''
  }

  async _submit(event) {
    event.preventDefault()
    if (this._busy) return
    const missing = !this._photo
      ? 'Choose the photo.'
      : !this._problem
      ? 'Choose what is wrong.'
      : ''
    if (missing) {
      this._error = this._(missing)
      focusCompanionMessage(this, '#report-error')
      return
    }
    const note = this.renderRoot.querySelector('[name="note"]').value.trim()
    this._busy = true
    this._error = ''
    try {
      await companionRequest(this.appState.auth, '/content-reports', {
        method: 'POST',
        body: {
          media: this._photo,
          problem: this._problem,
          note,
          ...(this.person && {person: this.person}),
        },
      })
      this._reset()
      this._sent = true
      focusCompanionMessage(this, '#report-sent')
    } catch (error) {
      this._error = companionErrorMessage(error, this._.bind(this))
      focusCompanionMessage(this, '#report-error')
    } finally {
      this._busy = false
    }
  }
}

customElements.define(
  'grampsjs-companion-photo-report',
  GrampsjsCompanionPhotoReport
)
