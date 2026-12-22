import {css, html, LitElement} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/select/outlined-select.js'
import '@material/web/select/select-option.js'
import '@material/web/checkbox/checkbox.js'
import '@material/web/textfield/outlined-text-field.js'

import {CompanionError, companionRequest} from '../companionApi.js'
import {
  companionErrorMessage,
  companionStyles,
  renderCompanionState,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {personProfileName} from '../personName.js'
import {fireEvent, makeHandle, objectDescription} from '../util.js'
import './GrampsjsCompanionActions.js'
import './GrampsjsFormSelectObject.js'

const kindLabels = {
  birth: 'Birth',
  death: 'Death',
  marriage: 'Marriage',
  correction: 'Correction',
  parent: 'Add a parent',
}
const parentRoles = {father: 'Father', mother: 'Mother'}
const sharedFamilyReason =
  'This family has other children. Choose the family only if this parent applies to every child.'
const factLabels = {birth: 'Birth', death: 'Death', marriage: 'Marriage'}

class GrampsjsCompanionSuggest extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      person: {attribute: false},
      _open: {state: true},
      _kind: {state: true},
      _parentRole: {state: true},
      _placement: {state: true},
      _target: {state: true},
      _spouseMode: {state: true},
      _spouse: {state: true},
      _place: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _result: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
          margin-block: 8px;
        }
        form {
          display: grid;
          gap: 10px;
          margin-block: 8px;
          padding: 12px;
          max-width: 42rem;
          border: 1px solid var(--companion-border);
          border-radius: 8px;
          background: var(--companion-surface);
        }
        .controls {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          align-items: center;
        }
        md-outlined-button[aria-pressed='true'] {
          background: var(--md-sys-color-secondary-container);
          border-radius: 22px;
        }
        .adopted {
          display: flex;
          align-items: center;
          min-height: 44px;
        }
        md-checkbox {
          width: 44px;
          height: 44px;
        }
        md-outlined-select,
        md-outlined-text-field {
          width: 100%;
          min-width: 0;
        }
        grampsjs-form-select-object {
          --md-outlined-button-container-height: 44px;
        }
        [role='alert'] {
          color: var(--md-sys-color-error);
          margin: 0;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._open = false
    this._kind = 'correction'
    this._target = 'name'
    this._spouseMode = 'existing'
    this._spouse = null
    this._place = null
    this._busy = false
    this._error = ''
    this._result = null
    this._pendingSubmissions = new Map()
  }

  get _families() {
    return (this.person?.profile?.families ?? []).filter(
      family => family.handle
    )
  }

  get _marriages() {
    return this._families.filter(family => this._hasFact(family.marriage))
  }

  _hasFact(fact) {
    return fact && Object.keys(fact).length > 0
  }

  render() {
    if (!this.person?.handle || this.appState.permissions?.canEdit) return ''
    return html`
      <md-filled-button
        id="suggest"
        aria-expanded=${this._open}
        aria-controls="suggestion-form"
        ?disabled=${this._open}
        @click=${this._start}
      >
        ${this._('Suggest a change')}
      </md-filled-button>
      ${this._open ? this._renderForm() : ''}
      ${this._result
        ? html`
            <p role="status">
              ${this._result.item.state === 'pending'
                ? this._('Pending suggestion')
                : renderCompanionState(this._result.item, this._.bind(this))}
            </p>
            ${this._result.item.mine &&
            this._result.item.actions.includes('undo')
              ? html`
                  <grampsjs-companion-actions
                    .item=${this._result.item}
                    .allowed=${['undo']}
                    .appState=${this.appState}
                    @companion:item-updated=${this._updateResult}
                    @companion:item-conflict=${this._undoConflict}
                  ></grampsjs-companion-actions>
                `
              : ''}
            ${!this._open && this._error
              ? html`<p role="alert">${this._error}</p>`
              : ''}
          `
        : ''}
    `
  }

  _renderForm() {
    const options = Object.entries(kindLabels).filter(
      ([kind]) => kind !== 'birth' || this._families.length
    )
    return html`
      <form
        id="suggestion-form"
        @submit=${this._submit}
        @input=${this._clearPlacement}
      >
        <div class="controls" role="group" aria-label=${this._('Change type')}>
          ${options.map(
            ([kind, label]) => html`<md-outlined-button
              data-kind=${kind}
              aria-pressed=${this._kind === kind}
              ?disabled=${this._busy}
              @click=${() => this._changeKind(kind)}
              >${this._(label)}</md-outlined-button
            >`
          )}
        </div>
        ${keyed(this._kind, this._renderKind())}
        <md-outlined-text-field
          name="source"
          label=${this._('How do you know?')}
          required
          ?disabled=${this._busy}
        ></md-outlined-text-field>
        ${this._error ? html`<p role="alert">${this._error}</p>` : ''}
        ${this._placement
          ? html`<p id="shared-family" role="status">
              ${this._(
                'This person has brothers or sisters recorded. Is this also their parent?'
              )}
            </p>`
          : ''}
        <div class="controls">
          ${this._placement
            ? html`<md-filled-button
                id="confirm-family"
                aria-describedby="shared-family"
                ?disabled=${this._busy}
                @click=${this._confirmFamily}
                >${this._('Yes, send suggestion')}</md-filled-button
              >`
            : html`<md-filled-button type="submit" ?disabled=${this._busy}
                >${this._('Send suggestion')}</md-filled-button
              >`}
          <md-text-button ?disabled=${this._busy} @click=${this._close}
            >${this._('Cancel')}</md-text-button
          >
        </div>
      </form>
    `
  }

  _renderKind() {
    if (this._kind === 'correction') return this._renderCorrection()
    if (this._kind === 'parent') return this._renderParent()
    return html`
      ${this._kind === 'birth' ? this._renderChild() : ''}
      ${this._kind === 'marriage' ? this._renderSpouse() : ''}
      ${this._renderDate(false)}
      ${this._renderPicker('place', 'Select an existing place', this._place)}
    `
  }

  _renderParent() {
    return html`
      <div class="controls" role="group" aria-label=${this._('Parent')}>
        ${Object.entries(parentRoles).map(
          ([role, label]) => html`<md-outlined-button
            data-parent-role=${role}
            aria-pressed=${this._parentRole === role}
            ?disabled=${this._busy}
            @click=${() => {
              if (this._parentRole !== role) this._clearPlacement()
              this._parentRole = role
            }}
            >${this._(label)}</md-outlined-button
          >`
        )}
      </div>
      <md-outlined-text-field
        name="newPerson"
        label=${this._('Parent’s name')}
        required
        ?disabled=${this._busy}
      ></md-outlined-text-field>
    `
  }

  _renderChild() {
    return html`
      ${this._select(
        'family',
        'Family',
        this._families.map(family => [
          family.handle,
          this._familyLabel(family),
        ]),
        this._families[0]?.handle
      )}
      <md-outlined-text-field
        name="newPerson"
        label=${this._('Child’s name')}
        required
        ?disabled=${this._busy}
      ></md-outlined-text-field>
      <label class="adopted">
        <md-checkbox name="adopted" ?disabled=${this._busy}></md-checkbox>
        ${this._('Adopted')}
      </label>
    `
  }

  _renderSpouse() {
    return html`
      ${this._select(
        'spouseMode',
        'Spouse',
        [
          ['existing', 'Existing Person'],
          ['new', 'New person'],
        ],
        this._spouseMode,
        event => {
          this._spouseMode = event.currentTarget.value
        }
      )}
      ${this._spouseMode === 'existing'
        ? this._renderPicker(
            'person',
            'Select an existing spouse',
            this._spouse
          )
        : html`<md-outlined-text-field
            name="newPerson"
            label=${this._('Spouse’s name')}
            required
            ?disabled=${this._busy}
          ></md-outlined-text-field>`}
    `
  }

  _renderCorrection() {
    const targets = [['name', 'Name']]
    for (const [fact, label] of Object.entries(factLabels)) {
      if (
        fact === 'marriage'
          ? this._marriages.length
          : this._hasFact(this.person.profile?.[fact])
      ) {
        targets.push(
          [`${fact}.date`, `${label} date`],
          [`${fact}.place`, `${label} place`]
        )
      }
    }
    return html`
      ${this._select(
        'target',
        'Fact to correct',
        targets,
        this._target,
        event => {
          this._target = event.currentTarget.value
          this._place = null
        }
      )}
      ${this._target.startsWith('marriage.')
        ? this._select(
            'family',
            'Marriage',
            this._marriages.map(family => [
              family.handle,
              this._familyLabel(family),
            ]),
            this._marriages[0]?.handle
          )
        : ''}
      ${keyed(this._target, this._renderCorrectionValue())}
    `
  }

  _renderCorrectionValue() {
    if (this._target.endsWith('.date')) return this._renderDate(true)
    if (this._target.endsWith('.place')) {
      return this._renderPicker(
        'place',
        'Select an existing place',
        this._place
      )
    }
    return html`
      <md-outlined-text-field
        name="firstName"
        label=${this._('Given name')}
        ?disabled=${this._busy}
      ></md-outlined-text-field>
      <md-outlined-text-field
        name="surname"
        label=${this._('Surname')}
        ?disabled=${this._busy}
      ></md-outlined-text-field>
    `
  }

  _renderDate(required) {
    return html`<md-outlined-text-field
      name="date"
      label=${this._('Date')}
      supporting-text=${this._(
        'Partial and qualified dates are accepted, such as about 1900.'
      )}
      ?required=${required}
      ?disabled=${this._busy}
    ></md-outlined-text-field>`
  }

  _renderPicker(type, label, selection) {
    return html`<div class="controls">
      <grampsjs-form-select-object
        objectType=${type}
        .appState=${this.appState}
        .objects=${type === 'person' ? [{handle: this.person.handle}] : []}
        .label=${this._(label)}
        ?disabled=${this._busy}
        @select-object:changed=${event => {
          const selected = event.detail.objects[0]
          if (type === 'person') this._spouse = selected
          else this._place = selected
        }}
      ></grampsjs-form-select-object>
      ${selection
        ? html`
            <span
              >${objectDescription(
                type,
                selection.object ?? {},
                this.appState.i18n.strings
              ) || selection.handle}</span
            >
            <md-text-button
              ?disabled=${this._busy}
              @click=${() => {
                if (type === 'person') this._spouse = null
                else this._place = null
              }}
              >${this._('Clear selection')}</md-text-button
            >
          `
        : ''}
    </div>`
  }

  _select(name, label, options, value, onChange) {
    return html`
      <md-outlined-select
        name=${name}
        label=${this._(label)}
        ?disabled=${this._busy}
        @change=${onChange}
      >
        ${options.map(
          ([key, text]) => html` <md-select-option
            value=${key}
            ?selected=${key === value}
          >
            <span slot="headline"
              >${name === 'family' ? text : this._(text)}</span
            >
          </md-select-option>`
        )}
      </md-outlined-select>
    `
  }

  _familyLabel(family) {
    const partner = [family.father, family.mother].find(
      profile => profile && profile.handle !== this.person.handle
    )
    return (
      [
        partner && personProfileName(partner),
        family.marriage?.date,
        family.gramps_id,
      ]
        .filter(Boolean)
        .join(' · ') || family.handle
    )
  }

  async _start() {
    this._open = true
    this._error = ''
    await this.updateComplete
    this.renderRoot.querySelector('[data-kind][aria-pressed=true]')?.focus()
  }

  async _close() {
    this._open = false
    this._error = ''
    this._place = null
    this._spouse = null
    this._parentRole = undefined
    this._clearPlacement()
    await this.updateComplete
    this.renderRoot.querySelector('#suggest')?.focus()
  }

  _changeKind(kind) {
    this._kind = kind
    this._clearPlacement()
    this._place = null
    this._spouse = null
    this._error = ''
  }

  _clearPlacement() {
    if (!this._placement) return
    this._placement = null
    this._error = ''
  }

  _confirmFamily(event) {
    const body = this._payload(event.currentTarget.closest('form'))
    const {draft, family} = this._placement
    if (draft !== JSON.stringify(body)) {
      this._clearPlacement()
      return
    }
    this._send({...body, family})
  }

  _payload(form) {
    const read = name =>
      form.querySelector(`[name="${name}"]`)?.value?.trim() ?? ''
    const source = read('source')
    if (!source || /[\r\n\u0085\u2028\u2029]/.test(source)) return null
    const family =
      read('family') ||
      (this._kind === 'birth'
        ? this._families[0]?.handle
        : this._kind === 'correction' && this._target.startsWith('marriage.')
        ? this._marriages[0]?.handle
        : '')
    const date = read('date')
    const place = this._place?.handle
    const name = read('newPerson')
    const body = {kind: this._kind, person: this.person.handle, source}
    if (this._kind === 'parent') {
      if (!name || !this._parentRole) return null
      return {
        ...body,
        field: 'parent',
        value: {},
        new_person: {name, gender: this._parentRole === 'father' ? 1 : 0},
      }
    }
    if (family) body.family = family
    if (this._kind === 'correction') {
      const field = this._target
      let value
      if (field === 'name') {
        const first = read('firstName')
        const surname = read('surname')
        if (first || surname)
          value = {...(first && {first_name: first}), ...(surname && {surname})}
      } else {
        value = field.endsWith('.date') ? date : place
      }
      return value ? {...body, field, value} : null
    }
    body.value = {...(date && {date}), ...(place && {place})}
    if (this._kind === 'birth') {
      if (!name || !family) return null
      body.kind = form.querySelector('[name=adopted]').checked
        ? 'adoption'
        : 'birth'
      body.field = 'children'
      body.new_person = {name}
    } else if (this._kind === 'marriage') {
      body.field = 'spouse'
      if (this._spouseMode === 'new' && name) body.new_person = {name}
      else if (
        this._spouseMode === 'existing' &&
        this._spouse?.handle &&
        this._spouse.handle !== body.person
      )
        body.value.spouse = this._spouse.handle
      else return null
    } else {
      body.field = 'died'
    }
    return body
  }

  async _submissionKey(body, {sub, tree} = {}) {
    const input = JSON.stringify([tree, sub, body])
    // Keep a tab's outstanding key across reloads without storing the draft.
    // On an insecure connection, Web Crypto hashing may be unavailable.
    if (crypto.subtle && sub) {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(input)
      )
      const fingerprint = [...new Uint8Array(digest)]
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('')
      const entry = `grampsjs:submission:${fingerprint}`
      const key = sessionStorage.getItem(entry) ?? makeHandle()
      sessionStorage.setItem(entry, key)
      return {key, confirm: () => sessionStorage.removeItem(entry)}
    }
    const key = this._pendingSubmissions.get(input) ?? makeHandle()
    this._pendingSubmissions.set(input, key)
    return {key, confirm: () => this._pendingSubmissions.delete(input)}
  }

  _submit(event) {
    event.preventDefault()
    if (!this._placement) this._send(this._payload(event.currentTarget))
  }

  async _send(body) {
    if (this._busy || this.appState.permissions.canEdit) return
    if (!body) {
      this._error = this._(
        'Complete the required fields, including how you know.'
      )
      return
    }
    this._busy = true
    this._error = ''
    const {auth} = this.appState
    const session = auth.session
    try {
      if (body.kind === 'parent') {
        await companionRequest(auth, '/items/validate', {method: 'POST', body})
      }
      const submission = await this._submissionKey(body, auth.claims)
      auth.assertSession?.(session)
      const result = await companionRequest(auth, '/items', {
        method: 'POST',
        body,
        idempotencyKey: submission.key,
      })
      auth.assertSession?.(session)
      if (!result.item) throw new CompanionError(0)
      submission.confirm()
      this._result = result
      fireEvent(this, 'companion:item-updated', {item: result.item})
      if (this._result.applied) fireEvent(window, 'db:changed')
      this._close()
    } catch (error) {
      const family = this.person.parent_family_list?.[0]
      if (
        body.kind === 'parent' &&
        !body.family &&
        family &&
        error.status === 422 &&
        error.message === sharedFamilyReason
      ) {
        this._placement = {draft: JSON.stringify(body), family}
      } else {
        if (error.status === 422) this._clearPlacement()
        this._error =
          body.kind === 'parent' && error.status === 422 && error.message
            ? error.message
            : companionErrorMessage(error, this._.bind(this))
      }
    } finally {
      this._busy = false
    }
    if (this._placement) {
      await this.updateComplete
      this.renderRoot.querySelector('#confirm-family')?.focus()
    }
  }

  _updateResult(event) {
    this._result = {item: event.detail.item}
  }

  _undoConflict(event) {
    this._updateResult(event)
    const {revision, current} = event.detail.item
    this._error = `${this._('Revision %s', revision)} · ${current} · ${this._(
      'Review the current value and decide again.'
    )}`
  }
}

customElements.define('grampsjs-companion-suggest', GrampsjsCompanionSuggest)
