import {css, html, LitElement} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/dialog/dialog.js'
import '@material/web/textfield/outlined-text-field.js'

import {companionAction} from '../companionApi.js'
import {
  acceptConflictMessage,
  companionErrorMessage,
  companionPlacement,
  companionStyles,
  renderCompanionPlacement,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import './GrampsjsCompanionDisagreements.js'

const labels = {
  accept: 'Accept',
  reject: 'Reject',
  park: 'Park',
  unpark: 'Unpark',
  note: 'Add note',
  reverse: 'Reverse',
  agree: 'Agree',
  take_back: 'Take back',
  withdraw: 'Withdraw',
  add_detail: 'Add detail',
  undo: 'Undo',
}

const prompts = {
  reject: {name: 'note', label: 'Rejection note'},
  park: {name: 'reason', label: 'Park reason'},
  note: {name: 'text', label: 'Reviewer note'},
  add_detail: {name: 'text', label: 'Additional detail'},
}

function defaultReturnDate() {
  const date = new Date()
  date.setDate(date.getDate() + 30)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(part => String(part).padStart(2, '0'))
    .join('-')
}

class GrampsjsCompanionActions extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      item: {attribute: false},
      allowed: {attribute: false},
      discussion: {type: Boolean},
      discussionCapabilities: {attribute: false},
      disagreements: {attribute: false},
      parentPlacement: {attribute: false},
      _prompt: {state: true},
      _confirmation: {state: true},
      _placement: {state: true},
      _busy: {state: true},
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
        .actions,
        .form-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }
        form {
          display: grid;
          gap: 8px;
          margin-top: 12px;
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
    this._prompt = ''
    this._confirmation = ''
    this._busy = false
    this._error = ''
  }

  willUpdate(changed) {
    if (
      (changed.has('item') && changed.get('item')?.id !== this.item?.id) ||
      (changed.has('appState') &&
        changed.get('appState')?.auth !== this.appState.auth)
    ) {
      this._prompt = ''
      this._confirmation = ''
      this._placement = null
      this._error = ''
    }
    if (
      changed.has('item') &&
      this._placement &&
      this._placement.revision !== this.item?.revision
    ) {
      this._placement = null
    }
  }

  render() {
    const actions = (this.item?.actions ?? []).filter(
      action =>
        labels[action] &&
        (this.item.state !== 'unapplicable' || action !== 'agree') &&
        (!this.allowed || this.allowed.includes(action))
    )
    const discussion =
      this.discussion && Number.isInteger(this.item?.open_disagreements)
    if (!actions.length && !discussion && !this._error) return ''
    const vote = actions.find(
      action => action === 'agree' || action === 'take_back'
    )
    const ordered =
      discussion && vote
        ? [...actions.filter(action => action !== vote), vote]
        : actions
    return html`
      <div class="actions">
        ${ordered.map(
          action => html`
            <md-outlined-button
              data-action=${action}
              ?disabled=${this._busy || !!this._prompt}
              @click=${() => this._choose(action)}
              >${this._(labels[action])}</md-outlined-button
            >
          `
        )}
        ${discussion
          ? html`<grampsjs-companion-disagreements
              .appState=${this.appState}
              .item=${this.item}
              .capabilities=${this.discussionCapabilities}
              .disagreements=${this.disagreements}
            ></grampsjs-companion-disagreements>`
          : ''}
      </div>
      ${actions.includes(this._prompt) ? this._renderPrompt() : ''}
      ${actions.includes(this._confirmation) ||
      (this._placement && actions.includes('accept'))
        ? this._renderConfirmation()
        : ''}
      ${this._error ? html`<p role="alert">${this._error}</p>` : ''}
    `
  }

  _renderPrompt() {
    const {name, label} = prompts[this._prompt]
    return html`
      <form @submit=${this._submit}>
        <md-outlined-text-field
          name=${name}
          label=${this._(label)}
          required
          ?disabled=${this._busy}
        ></md-outlined-text-field>
        ${this._prompt === 'park'
          ? html`
              <md-outlined-text-field
                name="until"
                type="date"
                label=${this._('Return date')}
                .value=${defaultReturnDate()}
                required
                ?disabled=${this._busy}
              >
              </md-outlined-text-field>
            `
          : ''}
        <div class="form-actions">
          <md-filled-button type="submit" ?disabled=${this._busy}>
            ${this._(labels[this._prompt])}
          </md-filled-button>
          <md-text-button ?disabled=${this._busy} @click=${this._cancel}>
            ${this._('Cancel')}
          </md-text-button>
        </div>
      </form>
    `
  }

  /* eslint-disable lit-a11y/no-autofocus -- Material uses this to focus Cancel when the user opens the dialog. */
  _renderConfirmation() {
    const placement = this._placement?.placement
    const action = placement ? 'accept' : this._confirmation
    return html`
      <md-dialog open @cancel=${this._cancelConfirmation}>
        <div slot="headline">
          ${placement
            ? this._(labels[action])
            : this._('Undo this change to %s?', this.item.person.name)}
        </div>
        <div slot="content">
          ${this._placement?.stale
            ? html`<p role="alert">${this._(acceptConflictMessage)}</p>`
            : ''}
          ${placement
            ? renderCompanionPlacement(placement, this._.bind(this))
            : this._('This restores the previous value.')}
        </div>
        <div slot="actions">
          <md-text-button
            autofocus
            ?disabled=${this._busy}
            @click=${this._cancelConfirmation}
          >
            ${this._('Cancel')}
          </md-text-button>
          <md-text-button ?disabled=${this._busy} @click=${this._confirmAction}>
            ${this._(placement ? 'Yes, send suggestion' : labels[action])}
          </md-text-button>
        </div>
      </md-dialog>
    `
  }
  /* eslint-enable lit-a11y/no-autofocus */

  async _cancelConfirmation(event) {
    if (this._busy) {
      event.preventDefault()
      return
    }
    const action = this._placement ? 'accept' : this._confirmation
    this._placement = null
    this._confirmation = ''
    await this.updateComplete
    this.renderRoot.querySelector(`[data-action="${action}"]`)?.focus()
  }

  _confirmAction() {
    if (this._busy) return
    if (this._placement) {
      if (this._placement.revision === this.item.revision)
        this._act('accept', {placement_token: this._placement.placement.token})
      return
    }
    const action = this._confirmation
    if (!action) return
    this._confirmation = ''
    this._act(action)
  }

  async _choose(action) {
    if (this._busy || this._prompt || this._confirmation || this._placement)
      return
    this._error = ''
    if (action === 'reverse' || action === 'undo') {
      this._confirmation = action
    } else if (action === 'accept' && this.parentPlacement) {
      this._placement = {
        placement: this.parentPlacement,
        revision: this.item.revision,
      }
    } else if (prompts[action]) {
      this._prompt = action
      await this.updateComplete
      this.renderRoot.querySelector('form md-outlined-text-field')?.focus()
    } else {
      await this._act(action)
    }
  }

  _cancel() {
    const action = this._prompt
    this._prompt = ''
    this._error = ''
    this.updateComplete.then(() =>
      this.renderRoot.querySelector(`[data-action="${action}"]`)?.focus()
    )
  }

  _submit(event) {
    event.preventDefault()
    if (this._busy || !this._prompt) return
    const fields = Object.fromEntries(
      [...event.currentTarget.querySelectorAll('md-outlined-text-field')].map(
        field => [field.name, field.value.trim()]
      )
    )
    if (Object.values(fields).some(value => !value)) {
      this._error = this._('Complete the required fields.')
      return
    }
    this._act(this._prompt, fields)
  }

  async _act(action, fields) {
    const previous = this.item
    const {auth} = this.appState
    const session = auth?.session
    const isCurrent = () =>
      this.item?.id === previous.id &&
      auth === this.appState.auth &&
      session === auth?.session
    this._busy = true
    this._error = ''
    try {
      const {item} = await companionAction(auth, previous, action, fields)
      if (!isCurrent()) return
      this._prompt = ''
      this._placement = null
      if (
        ['accept', 'agree', 'reverse', 'undo'].includes(action) &&
        previous.state !== item.state &&
        ['applied', 'validated', 'reversed'].includes(item.state)
      ) {
        fireEvent(window, 'db:changed')
      }
      fireEvent(this, 'companion:item-updated', {item})
    } catch (error) {
      if (!isCurrent()) return
      const placement = action === 'accept' && companionPlacement(error)
      const stale =
        action === 'accept' &&
        error.status === 409 &&
        error.item?.revision > previous.revision
      this._placement = placement
        ? {
            placement,
            revision: error.item?.revision ?? previous.revision,
            stale,
          }
        : null
      if (error.status === 409 && error.item) {
        this._prompt = ''
        fireEvent(this, 'companion:item-conflict', {
          item: error.item,
          acceptConflict: stale,
        })
      } else if (!placement) {
        this._error = companionErrorMessage(error, this._.bind(this))
      }
    } finally {
      this._busy = false
    }
  }
}

customElements.define('grampsjs-companion-actions', GrampsjsCompanionActions)
