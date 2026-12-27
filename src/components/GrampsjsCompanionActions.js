import {css, html, LitElement} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/dialog/dialog.js'
import '@material/web/textfield/outlined-text-field.js'

import {companionAction} from '../companionApi.js'
import {
  birthDateVoteRefusal,
  renderBirthDateWarning,
} from '../birthDateReview.js'
import {
  acceptConflictMessage,
  companionErrorMessage,
  companionPlacement,
  companionStateLabel,
  companionStyles,
  focusCompanionMessage,
  renderCompanionPlacement,
  renderCompanionPlacementGuidance,
  votesRestartMessage,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import './GrampsjsCompanionDisagreements.js'

// Two people stand behind each change. This says why this account cannot be the
// second one.
const voteRefusals = {
  birth_date: birthDateVoteRefusal,
  unlinked:
    'Your Agree will count once you have told us who you are in the tree. Until then, you can still disagree or suggest a change.',
  own_person:
    'This suggestion came from another account of yours, so somebody else has to agree.',
  unconfirmed:
    'For a death, an admin has to confirm first who you are. You can still disagree or write a comment.',
  too_new:
    'You joined after this was suggested, so somebody else needs to agree. You can still disagree or suggest a change.',
  unknown_author:
    "We don't know yet who suggested this, so somebody else needs to agree. You can still disagree or suggest a change.",
  newcomer:
    'In your first week, somebody else needs to agree. You can still disagree or suggest a change.',
}
// A newer companion can know a reason that this page does not.
const otherRefusal = 'Somebody else needs to agree.'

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
      externalSuccess: {type: Boolean},
      _prompt: {state: true},
      _confirmation: {state: true},
      _birthDateReview: {state: true},
      _placement: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _success: {state: true},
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
        .dialog-actions .form-actions {
          justify-content: end;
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
      this._birthDateReview = null
      this._error = ''
      this._success = null
    }
    if (
      changed.has('item') &&
      changed.get('item')?.revision !== this.item?.revision
    ) {
      this._birthDateReview = null
      if (this._confirmation === 'accept') this._confirmation = ''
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
    // An admin can decide without a vote.
    const reason = this.item?.vote_refusal
    const refusal =
      reason && (reason === 'birth_date' || !actions.includes('accept'))
        ? voteRefusals[reason] ?? otherRefusal
        : undefined
    if (
      !actions.length &&
      !discussion &&
      !refusal &&
      !this._error &&
      !this._success
    )
      return ''
    const vote = actions.find(
      action => action === 'agree' || action === 'take_back'
    )
    const ordered =
      discussion && vote
        ? [...actions.filter(action => action !== vote), vote]
        : actions
    return html`
      ${(this._birthDateReview || this.item?.less_exact === true) &&
      actions.includes('accept')
        ? renderBirthDateWarning(
            this._birthDateReview ?? this.item,
            this._.bind(this)
          )
        : ''}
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
      ${refusal ? html`<p class="vote-refusal">${this._(refusal)}</p>` : ''}
      ${actions.includes(this._prompt) ? this._renderPrompt() : ''}
      ${actions.includes(this._confirmation) ||
      (this._placement && actions.includes('accept'))
        ? this._renderConfirmation()
        : ''}
      ${this._error
        ? html`<p id="action-error" role="alert" tabindex="-1">
            ${this._error}
          </p>`
        : ''}
      ${this._success
        ? html`<p id="action-success" role="status" tabindex="-1">
            ${this._success}
          </p>`
        : ''}
    `
  }

  _renderPrompt() {
    if (this._prompt === 'accept') return this._renderNameSplit()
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

  // The relative typed the whole name in one field. Only a person can tell
  // which words are the surname.
  _renderNameSplit() {
    const {first_name: given, surname} = this.item.name_split
    return html`
      <form @submit=${this._submitNameSplit}>
        <p id="split-hint">
          ${this._(
            'This name came in one field. Check the given name(s) and the birth surname.'
          )}
        </p>
        <md-outlined-text-field
          name="given"
          label=${this._('Given name(s)')}
          .value=${given}
          ?disabled=${this._busy}
        ></md-outlined-text-field>
        <md-outlined-text-field
          name="surname"
          label=${this._('Surname')}
          .value=${surname}
          ?disabled=${this._busy}
        ></md-outlined-text-field>
        <div class="form-actions">
          <md-filled-button type="submit" ?disabled=${this._busy}>
            ${this._(labels.accept)}
          </md-filled-button>
          <md-text-button ?disabled=${this._busy} @click=${this._cancel}>
            ${this._('Cancel')}
          </md-text-button>
        </div>
      </form>
    `
  }

  _submitNameSplit(event) {
    event.preventDefault()
    if (this._busy) return
    const read = name =>
      event.currentTarget.querySelector(`[name="${name}"]`).value.trim()
    const name = {first_name: read('given'), surname: read('surname')}
    if (!name.first_name && !name.surname) {
      this._error = this._('Enter a given name or surname.')
      focusCompanionMessage(this, '#action-error')
      return
    }
    if (this.parentPlacement) {
      this._prompt = ''
      this._placement = {
        placement: this.parentPlacement,
        revision: this.item.revision,
        name,
      }
    } else {
      this._act('accept', {name})
    }
  }

  /* eslint-disable lit-a11y/no-autofocus -- Material uses this to focus Cancel when the user opens the dialog. */
  _renderConfirmation() {
    const placement = this._placement?.placement
    const action = placement ? 'accept' : this._confirmation
    return html`
      <md-dialog
        open
        @cancel=${this._cancelConfirmation}
        @opened=${placement ? this._focusPlacement : null}
      >
        <div slot="headline">
          ${placement || action === 'accept'
            ? this._(labels[action])
            : this._('Undo this change to %s?', this.item.person.name)}
        </div>
        <div slot="content">
          ${placement
            ? html`
                ${this._placement.stale
                  ? html`<p id="placement-conflict" role="alert" tabindex="-1">
                      ${this._(acceptConflictMessage)}${this._placement
                        .votesRestarted
                        ? ` ${this._(votesRestartMessage)}`
                        : ''}
                    </p>`
                  : ''}
                <div id="placement-question" role="status" tabindex="-1">
                  ${renderCompanionPlacement(placement, this._.bind(this))}
                </div>
                ${renderCompanionPlacementGuidance(
                  placement,
                  this._.bind(this)
                )}
              `
            : action === 'accept'
            ? renderBirthDateWarning(
                this._birthDateReview ?? this.item,
                this._.bind(this)
              )
            : this._('This restores the previous value.')}
        </div>
        <div class="dialog-actions" slot="actions">
          <div class="form-actions">
            <md-text-button
              autofocus
              ?disabled=${this._busy}
              @click=${this._cancelConfirmation}
            >
              ${this._('Cancel')}
            </md-text-button>
            <md-text-button
              ?disabled=${this._busy}
              @click=${this._confirmAction}
            >
              ${this._(
                placement ? 'Accept and change the tree' : labels[action]
              )}
            </md-text-button>
          </div>
        </div>
      </md-dialog>
    `
  }
  /* eslint-enable lit-a11y/no-autofocus */

  _focusPlacement() {
    return focusCompanionMessage(
      this,
      this._placement?.stale ? '#placement-conflict' : '#placement-question'
    )
  }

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
        this._act('accept', {
          placement_token: this._placement.placement.token,
          ...(this._placement.name && {name: this._placement.name}),
        })
      return
    }
    const action = this._confirmation
    if (!action) return
    this._confirmation = ''
    this._act(action, action === 'accept' ? {less_exact: true} : undefined)
  }

  async _choose(action) {
    if (this._busy || this._prompt || this._confirmation || this._placement)
      return
    this._error = ''
    this._success = null
    if (
      action === 'reverse' ||
      action === 'undo' ||
      (action === 'accept' &&
        (this._birthDateReview || this.item.less_exact === true))
    ) {
      this._confirmation = action
    } else if (action === 'accept' && this.item.name_split) {
      this._prompt = action
      await this.updateComplete
      this.renderRoot.querySelector('form md-outlined-text-field')?.focus()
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
      focusCompanionMessage(this, '#action-error')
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
    this._success = null
    try {
      const {item} = await companionAction(auth, previous, action, fields)
      if (!isCurrent() || !this.isConnected) return
      this._prompt = ''
      this._placement = null
      if (
        ['accept', 'agree', 'reverse', 'undo'].includes(action) &&
        previous.state !== item.state &&
        ['applied', 'validated', 'reversed'].includes(item.state)
      ) {
        fireEvent(window, 'db:changed')
      }
      const changedState = previous.state !== item.state
      const decidingVote =
        changedState && action === 'agree' && item.state === 'validated'
      const message = this._(
        decidingVote
          ? 'Thank you. The tree has been updated.'
          : changedState
          ? companionStateLabel(item)
          : 'Saved.'
      )
      if (!this.externalSuccess) {
        this._success = message
        focusCompanionMessage(this, '#action-success')
      }
      fireEvent(this, 'companion:item-updated', {item, message})
    } catch (error) {
      if (!isCurrent()) return
      if (
        action === 'accept' &&
        error.status === 409 &&
        error.code === 'less_exact' &&
        !fields?.less_exact &&
        this.item.revision === previous.revision &&
        (!error.item || error.item.revision === previous.revision)
      ) {
        this._birthDateReview = error.item ?? previous
        this._confirmation = 'accept'
        return
      }
      const placement = action === 'accept' && companionPlacement(error)
      const stale =
        action === 'accept' &&
        error.status === 409 &&
        error.item?.revision > previous.revision
      const votesRestarted =
        stale &&
        previous.agreements?.count > 0 &&
        error.item.agreements?.count === 0
      const dialogWasOpen = Boolean(this._placement)
      this._placement = placement
        ? {
            placement,
            revision: error.item?.revision ?? previous.revision,
            stale,
            votesRestarted,
            name: fields?.name,
          }
        : null
      if (error.status === 409 && error.item) {
        this._prompt = ''
        fireEvent(this, 'companion:item-conflict', {
          item: error.item,
          acceptConflict: stale,
          votesRestarted,
          placementConflict: Boolean(placement),
          // the service says what blocks an undo, and what to do first
          undoMessage:
            ['reverse', 'undo'].includes(action) && error.code !== 'conflict'
              ? error.message
              : undefined,
        })
      } else if (!placement) {
        this._error = companionErrorMessage(error, this._.bind(this))
      }
      if (placement && dialogWasOpen) this._focusPlacement()
      if (this._error) focusCompanionMessage(this, '#action-error')
    } finally {
      this._busy = false
    }
  }
}

customElements.define('grampsjs-companion-actions', GrampsjsCompanionActions)
