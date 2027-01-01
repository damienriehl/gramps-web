import {css, html, nothing} from 'lit'

import {renderSaveQuestion} from '../lessExactSave.js'
import {monthBirthDates} from '../birthDates.js'
import {
  canAddAtPlacement,
  canShowFamilyPicture,
  companionPlacement,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {dictationFields} from '../dictation.js'
import {readFamilyDate} from '../familyDates.js'
import {splitName} from '../nameSplit.js'
import {personName, personProfileName} from '../personName.js'
import {fireEvent, makeHandle, prefixSearchQuery} from '../util.js'
import {
  GrampsjsCompanionSuggest,
  NEW_PARENT,
} from './GrampsjsCompanionSuggest.js'
import {
  correctionLabels,
  renderChildRow,
  renderSlotFields,
  sourceSentences,
} from './slotFormTemplates.js'
import './GrampsjsDictation.js'

const nameFields = {
  given: ['fullName', 'surname'],
  otherGiven: ['otherFullName', 'otherSurname'],
}
const pendingSlotSubmissions = new WeakMap()

export class GrampsjsSlotForm extends GrampsjsCompanionSuggest {
  static get properties() {
    return {
      ...super.properties,
      slot: {attribute: false},
      treeDialog: {attribute: false},
      suspended: {type: Boolean, reflect: true},
      waitingParentRoles: {attribute: false},
      batchRow: {type: Number},
      batchSource: {type: String},
      batchLocked: {type: Boolean},
      _batchResult: {state: true},
      _deathCheck: {state: true},
      _livingDeath: {state: true},
      _missingParent: {state: true},
      _matches: {state: true},
      _checks: {state: true},
    }
  }

  static get styles() {
    return [
      ...super.styles,
      css`
        :host([suspended]) {
          display: none;
        }
        #slot-heading {
          scroll-margin-top: calc(var(--grampsjs-app-bar-height, 64px) + 12px);
        }
        #namesake-question,
        #suggestion-error {
          scroll-margin-top: calc(var(--grampsjs-app-bar-height, 64px) + 12px);
        }
        h3,
        .connection {
          margin: 0;
        }
        .slot-choice {
          box-sizing: border-box;
          min-inline-size: 0;
          max-inline-size: 100%;
          min-block-size: 44px;
          padding: 8px 12px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 8px;
          color: var(--md-sys-color-on-surface);
          background: var(--md-sys-color-surface);
          font: inherit;
          white-space: normal;
          overflow-wrap: anywhere;
        }
        .slot-choice[aria-pressed='true'] {
          color: var(--md-sys-color-on-secondary-container);
          background: var(--md-sys-color-secondary-container);
        }
        .slot-choice:focus-visible {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }
        .slot-choice:disabled {
          opacity: 0.5;
        }
      `,
    ]
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    if (this._slotSend && !this._slotSend.isCurrent())
      this._slotSend.controller.abort()
    if (!changed.has('slot') || !this.slot) return
    this._clearDraft()
    this._batchKey = null
    this._kind = this.slot.kind
    this._parentRole = this.slot.role
    this._family = this.slot.family
    this._draftChildFamilies = this.slot.childFamily
      ? [this.slot.childFamily]
      : this._families
    this._target = this.slot.field ?? 'name'
    this._spouseMode = 'new'
    this._deathCheck = this._kind === 'death'
    this._livingDeath = null
    this._missingParent = null
    this._open = !this._deathCheck
    if (this._kind === 'correction' && this._target === 'name') {
      const {primary_name: primary, profile} = this.person
      const surnames = primary?.surname_list ?? []
      const surname = surnames.find(part => part.primary) ?? surnames[0]
      this._originalName = {
        first_name: (primary?.first_name ?? profile?.name_given ?? '').trim(),
        surname: (
          surname?.surname ??
          (primary?.surname_list ? '' : profile?.name_surname) ??
          ''
        ).trim(),
      }
      this._keep('firstName', this._originalName.first_name)
      this._keep('surname', this._originalName.surname)
    }
  }

  updated(changed) {
    super.updated(changed)
    if (this.batchRow && changed.has('_busy'))
      fireEvent(this, 'companion:row-busy')
    if (
      !this.batchRow &&
      !this.suspended &&
      (changed.has('slot') || changed.has('suspended'))
    )
      focusCompanionMessage(this, '#slot-heading')
    this._searchPartners()
  }

  disconnectedCallback() {
    this._slotSend?.controller.abort()
    clearTimeout(this._searchTimer)
    this._searchKey = null
    super.disconnectedCallback()
  }

  get _firstName() {
    return this.person.profile?.name_given || personName(this.person)
  }

  get _childPartner() {
    return this._partner(this._childFamilyRecord ?? {})
  }

  get _heading() {
    const name = this._firstName
    switch (this._kind) {
      case 'birth': {
        const partner = this._childPartner
        return partner
          ? this._(
              'New child of %s and %s',
              name,
              partner.name_given || personProfileName(partner)
            )
          : this._('New child of %s', name)
      }
      case 'parent':
        return this._(
          this._parentRole === 'mother'
            ? 'New: %s’s mother'
            : 'New: %s’s father',
          name
        )
      case 'marriage':
        return this._('Partner of %s', name)
      case 'sibling':
        return this._('Brother or sister of %s', name)
      case 'death':
        return this._('Death of %s', name)
      default:
        if (this.slot.firstBirth) return this._('Birth date of %s', name)
        return this._(
          this.slot.gap === 'birth_year'
            ? 'What year was %s born?'
            : correctionLabels[this._target],
          name
        )
    }
  }

  render() {
    if (!this._hasSlotGrant) return ''
    if (this.batchRow) return this._renderChildRow()
    if (this._deathCheck || this._livingDeath) return this._renderDeathCheck()
    return html`
      <h3 id="slot-heading" tabindex="-1">${this._heading}</h3>
      <p class="connection">
        ${personName(this.person)}
        ${this._kind === 'birth' && this._childPartner
          ? html` · ${personProfileName(this._childPartner)}`
          : ''}
      </p>
      ${renderSaveQuestion(this._.bind(this), this._lessExact)}
      ${this._renderForm()}
      ${(this._missingParent && this._missingParent === this._shared) ||
      this._waitingForParent
        ? this._renderMissingParent()
        : ''}
    `
  }

  _renderChildRow() {
    const row = this._batchResult
    const undo = row?.item?.actions?.find(action =>
      ['undo', 'reverse', 'withdraw'].includes(action)
    )
    return html`
      <h4>${this._('Child %s', this.batchRow)}</h4>
      ${row
        ? html`<p role="status">${this._(row.message, row.name)}</p>
            ${undo
              ? html`<grampsjs-companion-actions
                  .appState=${this.appState}
                  .item=${row.item}
                  .allowed=${[undo]}
                  ?undoOnly=${undo !== 'withdraw'}
                  @companion:item-updated=${event => {
                    this._batchResult = {
                      ...row,
                      item: event.detail.item,
                      message: '%s’s addition was taken back.',
                    }
                  }}
                ></grampsjs-companion-actions>`
              : ''}`
        : this._renderForm()}
    `
  }

  async saveChildRow() {
    if (
      !this.batchRow ||
      this._batchResult ||
      this._busy ||
      this._question ||
      !this._hasSlotGrant
    )
      return
    if (this._outstanding) return this._send()
    const form = this.renderRoot.querySelector('form')
    if (!form) return
    if (!this._outcomeName('given') && !this._date.trim()) return
    const body = this._payload(form, true)
    if (body) await this._send(body)
  }

  _rowResult(message, name, item) {
    this._batchResult = {message, name, item}
    this._clearDraft()
  }

  _renderQuestion() {
    return html`${super._renderQuestion()}
    ${this.batchRow
      ? html`<md-text-button
          id="leave-child-out"
          type="button"
          ?disabled=${this._busy}
          @click=${() =>
            this._rowResult(
              '%s was skipped.',
              Object.values(this._question.draft.body.new_person.name)
                .filter(Boolean)
                .join(' ')
            )}
          >${this._('Leave this child out')}</md-text-button
        >`
      : ''}`
  }

  async _submissionKey(body, {sub, tree}) {
    const {auth} = this.appState
    const draft = JSON.stringify([tree, sub, body, this.batchRow])
    const entry = await this._submissionEntry(draft, sub)
    let pending
    if (!entry) {
      pending = pendingSlotSubmissions.get(auth)
      if (!pending) {
        pending = new Map()
        pendingSlotSubmissions.set(auth, pending)
      }
    }
    const saved = entry && sessionStorage.getItem(entry)
    const recovery = entry ? saved && JSON.parse(saved) : pending.get(draft)
    const previous = this._batchKey
    const key =
      recovery?.key ??
      (previous && previous.sub === sub && previous.tree === tree
        ? previous.key
        : makeHandle())
    if (this.batchRow) this._batchKey = {sub, tree, key}
    return {
      key,
      recovery,
      remember: answers => {
        // The companion compares the entire request on replay, including answers.
        const receipt = {key, answers}
        if (entry) sessionStorage.setItem(entry, JSON.stringify(receipt))
        else pending.set(draft, receipt)
      },
      confirm: () => {
        if (entry) sessionStorage.removeItem(entry)
        else pending.delete(draft)
      },
    }
  }

  _renderDeathCheck() {
    return html`
      <h3 id="slot-heading" tabindex="-1">
        ${this._(
          this._livingDeath ? 'Are you sure %s has died?' : 'Has %s died?',
          personName(this.person)
        )}
      </h3>
      <div class="controls">
        <md-filled-button @click=${this._confirmDeath} ?disabled=${this._busy}
          >${this._('Yes')}</md-filled-button
        >
        <md-text-button @click=${this._cancelDeath} ?disabled=${this._busy}
          >${this._('Cancel')}</md-text-button
        >
      </div>
    `
  }

  _confirmDeath() {
    if (this._livingDeath) {
      const body = this._livingDeath
      this._livingDeath = null
      return this._send({...body, confirm_living_death: true})
    }
    this._deathCheck = false
    this._open = true
    focusCompanionMessage(this, '#slot-heading')
  }

  _cancelDeath() {
    if (!this._livingDeath) return this._close()
    this._livingDeath = null
    focusCompanionMessage(this, '#slot-heading')
  }

  _renderMissingParent() {
    if (this._waitingForParent)
      return html`<div id="missing-parent" tabindex="-1">
        <p role="status">
          ${this._(
            this._shared === 'mother'
              ? 'Waiting for %s’s mother to be checked'
              : 'Waiting for %s’s father to be checked',
            this._firstName
          )}
        </p>
        <md-outlined-button
          @click=${() => {
            focusCompanionMessage(this, '#slot-heading')
            fireEvent(this, 'companion:check-waiting-items')
          }}
          >${this._('Check again')}</md-outlined-button
        >
      </div>`
    if (
      !canAddAtPlacement(
        this.appState,
        'parent',
        this.person.profile?.primary_parent_family?.handle
      )
    )
      return html`<p id="missing-parent" role="status" tabindex="-1">
        ${this._('Add the missing parent in the tree first.')}
      </p>`
    const role = this._missingParent
    const label =
      role === 'mother' ? 'Add %s’s mother first' : 'Add %s’s father first'
    return html`<div role="status" id="missing-parent" tabindex="-1">
      <md-outlined-button
        @click=${() => {
          this._missingParent = null
          fireEvent(this, 'companion:parent-needed', {role})
        }}
        >${this._(label, this._firstName)}</md-outlined-button
      >
    </div>`
  }

  _handleSaveQuestion(error, body) {
    if (
      body.kind === 'parent' &&
      body.family &&
      ((error.status === 404 && error.code === 'not_found') ||
        (error.status === 422 &&
          error.code === 'invalid_input' &&
          error.field === 'value' &&
          !companionPlacement(error)) ||
        (error.placement?.family && error.placement.family !== body.family))
    ) {
      this._reopenParentSlot()
      return true
    }
    if (
      body.kind === 'death' &&
      error.status === 409 &&
      error.code === 'confirm_living_death' &&
      !body.confirm_living_death
    ) {
      this._livingDeath = body
      focusCompanionMessage(this, '#slot-heading')
      return true
    }
    if (
      body.kind === 'sibling' &&
      error.status === 422 &&
      error.code === 'shared_parent_missing' &&
      ['mother', 'father'].includes(error.role)
    ) {
      this._missingParent = error.role
      this._question = null
      focusCompanionMessage(this, '#missing-parent')
      return true
    }
    return false
  }

  _onSaved(result, body) {
    if (this.batchRow) {
      const item = {...result.item, family: body.family}
      const applied =
        result.applied || ['applied', 'validated'].includes(item.state)
      const name = Object.values(body.new_person.name).filter(Boolean).join(' ')
      this._rowResult(
        applied ? '%s was added.' : '%s is waiting for a check.',
        name,
        item
      )
      if (applied)
        fireEvent(this, 'companion:batch-row-saved', {
          result,
          body,
          slot: this.slot,
          item,
          applied,
        })
      fireEvent(this, 'companion:item-updated', {item})
      return true
    }
    fireEvent(this, 'companion:slot-saved', {result, body, slot: this.slot})
    return true
  }

  _close() {
    if (!this._busy) fireEvent(this, 'companion:slot-cancelled')
  }

  get _showOutcome() {
    return !this.appState.permissions?.canEdit
  }

  get _showCancel() {
    return !this.batchRow
  }

  get _saveLabel() {
    if (this._gentleChecks.length) return 'Save as written'
    if (this.batchRow) return 'Save this child'
    return super._saveLabel
  }

  get _partnerNameRequired() {
    return 'Enter the partner’s name.'
  }

  get _linksPartner() {
    return this._kind === 'marriage' && this._spouseMode === 'existing'
  }

  get _partnerSelectionRequired() {
    return 'Choose a partner'
  }

  _spouseValue() {
    return this._spouse.handle
  }

  _correctedName(first, surname) {
    return {
      ...(first !== this._originalName.first_name && {first_name: first}),
      ...(surname !== this._originalName.surname && {surname}),
    }
  }

  get _nameCorrectionRequired() {
    return 'Change the given name or surname.'
  }

  _unnamedSelection() {
    return this._('Unknown')
  }

  get _otherParentOptions() {
    const families = this._draftChildFamilies ?? this._families
    return [
      ...families
        .filter(family =>
          canAddAtPlacement(this.appState, 'birth', family.handle)
        )
        .map((family, index) => {
          const partner = this._partner(family)
          return [
            family.handle,
            partner
              ? personProfileName(partner)
              : this._('Family %s of %s', index + 1, this._firstName),
          ]
        }),
      [NEW_PARENT, this._('Someone not in the tree yet')],
    ]
  }

  get _childFamily() {
    return this._family
  }

  get _parentFamily() {
    return this.slot?.family
  }

  get _hasParents() {
    const {primary_parent_family: primary, other_parent_families: other = []} =
      this.person.profile ?? {}
    return [primary, ...other].some(
      family => family?.mother?.handle || family?.father?.handle
    )
  }

  get _shared() {
    return this._hasParents ? this._kept('shared') : 'unsure'
  }

  get _waitingForParent() {
    return (
      this._kind === 'sibling' &&
      this.waitingParentRoles?.includes(this._shared) &&
      !this.person.profile?.primary_parent_family?.[this._shared]?.handle
    )
  }

  get _submitDisabled() {
    return (
      this._busy ||
      !this._placementAvailable ||
      this._waitingForParent ||
      (this.batchRow && (this.batchLocked || !this.batchSource))
    )
  }

  get rowBusy() {
    return this._busy
  }

  get _attentionLabel() {
    return this.batchRow ? this._('Child %s', this.batchRow) : undefined
  }

  _focusSaveAttention(selector) {
    if (!this.closest('[inert]')) return super._focusSaveAttention(selector)
  }

  focusRowAttention() {
    const selector = [
      '#namesake-question',
      '#suggestion-error',
      this._invalid,
    ].find(selector => selector && this.renderRoot.querySelector(selector))
    if (selector) this._focusSaveAttention(selector)
    return Boolean(selector)
  }

  _reopenParentSlot() {
    this._draftChanged()
    this._error = this._(
      'This parent family changed. Reopen this parent slot to try again.'
    )
    focusCompanionMessage(this, '#suggestion-error')
  }

  get _hasSlotGrant() {
    const {companionFeatures: features} = this.appState
    return (
      this.isConnected &&
      !!this.slot &&
      !!this.person?.handle &&
      (!this.slot.person || this.slot.person === this.person.handle) &&
      canShowFamilyPicture(this.appState) &&
      canAddAtPlacement(this.appState, this.slot.kind, this.slot.family) &&
      (this.slot.kind !== 'sibling' || features.siblings === true) &&
      (!this.batchRow || features.several === true) &&
      (!this.slot.gap || features.gaps === true)
    )
  }

  async _send(body, options) {
    if (this._busy || !this._hasSlotGrant || this.suspended || this.batchLocked)
      return
    if (!this._outstanding && body?.kind === 'parent') {
      const {
        primary_parent_family: primary,
        other_parent_families: other = [],
      } = this.person.profile ?? {}
      const family = body.family
        ? [primary, ...other].find(family => family?.handle === body.family)
        : primary
      if (
        body.family !== family?.handle ||
        family?.[this._parentRole]?.handle
      ) {
        this._reopenParentSlot()
        return
      }
    }
    const {auth} = this.appState
    const session = auth.session
    const {sub, tree} = auth.claims ?? {}
    const {slot, batchRow, person} = this
    const controller = new AbortController()
    const lifecycle = {
      controller,
      finishInFlight: this.treeDialog,
      isCurrent: () =>
        !controller.signal.aborted &&
        this._hasSlotGrant &&
        !this.suspended &&
        this.slot === slot &&
        this.batchRow === batchRow &&
        this.person.handle === person.handle &&
        this.appState.auth === auth &&
        auth.session === session &&
        auth.claims?.sub === sub &&
        auth.claims?.tree === tree,
    }
    this._slotSend = lifecycle
    try {
      return await super._send(body, options, lifecycle)
    } finally {
      this._slotSend = null
    }
  }

  _renderDraftFields() {
    const speaking =
      this.appState.companionFeatures?.speaking === true &&
      !this.suspended &&
      !this._linksPartner
    return html`
      ${this.batchRow ? renderChildRow(this) : renderSlotFields(this)}
      ${speaking
        ? html`<grampsjs-dictation
            .appState=${this.appState}
            ?disabled=${this._busy ||
            Boolean(this._question || this._outstanding)}
            @companion:dictation-start=${() => {
              this._dictationDraft = this._typed
            }}
            @companion:dictated=${event =>
              this._fillFromDictation(event.detail.text)}
          ></grampsjs-dictation>`
        : nothing}
      ${!this.batchRow
        ? html`${this._select(
            'source',
            'How do you know?',
            Object.keys(sourceSentences).map(key => [key, key]),
            this._kept('sourceChoice'),
            value => this._keep('sourceChoice', value)
          )}
          ${this._textField(
            'sourceNote',
            'Note (if you like)',
            false,
            monthBirthDates(this.appState) ? 'Relatives can read this.' : ''
          )} `
        : nothing}
    `
  }

  _fillFromDictation(text) {
    if (
      this._busy ||
      this._outstanding ||
      this._question ||
      this.appState.companionFeatures?.speaking !== true
    )
      return
    const {fullName, fact, date, place} = dictationFields(text)
    const spoken = {
      'was born': 'birth',
      born: 'birth',
      died: 'death',
      married: 'marriage',
    }[fact]
    const destination =
      this._kind === 'correction'
        ? this._target.split('.')[0]
        : ['adoption', 'sibling', 'marriage'].includes(this._kind)
        ? 'birth'
        : this._kind
    const write = (field, value) => {
      if (
        !value ||
        this._kept(field) !== this._dictationDraft?.[this._typedKey(field)]
      )
        return
      this._keep(field, value)
    }
    if (this._kind === 'correction' && this._target === 'name') {
      const name = splitName(fullName)
      write('firstName', name.first_name)
      write('surname', name.surname)
    } else if (this._kind === 'correction' && this._target.endsWith('.place')) {
      if (!spoken || spoken === destination)
        write('place', place && {text: place})
    } else if (this._kind === 'correction' || this._kind === 'death') {
      const reading = readFamilyDate(date)
      const isYear = this.slot.gap === 'birth_year'
      if ((!spoken || spoken === destination) && reading.status === 'ok')
        write('date', isYear ? String(reading.dateval[2]) : date)
    } else {
      if (this._kept('fullNameEdited')) {
        const name = splitName(fullName)
        write('given', name.first_name)
        write('surname', name.surname)
      } else write('fullName', fullName)
      if (spoken && spoken === destination) {
        const reading = readFamilyDate(date)
        if (reading.status === 'ok')
          write('date', this.batchRow ? String(reading.dateval[2]) : date)
      }
    }
    this._draftChanged()
  }

  _renderChoice(name, key, label, selected, change) {
    return html`<button
      type="button"
      class="slot-choice"
      data-choice=${name}
      data-value=${key}
      aria-pressed=${selected}
      ?disabled=${this._busy}
      @click=${() => change(key)}
    >
      ${label}
    </button>`
  }

  _readName(given, read) {
    const [full, surname] = nameFields[given]
    if (this._kept(`${full}Edited`))
      return {first_name: read(given), surname: read(surname)}
    return splitName(read(full))
  }

  _readField(form, name) {
    const read = field => super._readField(form, field)
    if (name === 'source') {
      if (this.batchRow) return this.batchSource
      const sentence = sourceSentences[this._kept('sourceChoice')]
      return sentence
        ? [this._(sentence), read('sourceNote')].filter(Boolean).join(' ')
        : ''
    }
    if (this._kind === 'correction') return read(name)
    if (name === 'given' || name === 'surname') {
      const parts = this._readName('given', read)
      return name === 'given' ? parts.first_name : parts.surname
    }
    if (name === 'otherGiven' || name === 'otherSurname') {
      const parts = this._readName('otherGiven', read)
      return name === 'otherGiven' ? parts.first_name : parts.surname
    }
    return read(name)
  }

  _showMissing(selector, message) {
    super._showMissing(
      selector
        .replace('"given"', '"fullName"')
        .replace('"otherGiven"', '"otherFullName"'),
      message
    )
  }

  _payload(form, showMissing) {
    if (
      this.batchRow &&
      this._date.trim() &&
      !/^\d{4}$/.test(this._date.trim())
    ) {
      if (showMissing)
        this._showMissing('[name="date"]', 'Enter a four-digit birth year.')
      return null
    }
    if (this._waitingForParent) return null
    if (this._kind === 'birth' && !this._childFamily) {
      if (showMissing)
        this._showMissing(
          '[data-choice="family"]',
          'Choose who the other parent is.'
        )
      return null
    }
    if (this._kind === 'sibling' && !this._shared) {
      if (showMissing)
        this._showMissing(
          '[data-choice="shared"]',
          'Choose which parents they share.'
        )
      return null
    }
    const body = super._payload(form, showMissing)
    if (!body) return null
    if (this.slot.firstBirth) body.first_birth = true
    if (this._kind === 'marriage') {
      body.kind = 'partner'
      body.field = 'partner'
    }
    if (this._kind !== 'sibling') return body
    const name = this._readName('given', field => super._readField(form, field))
    if (!name.first_name && !name.surname) {
      if (showMissing)
        this._showMissing('[name="fullName"]', 'Enter their full name.')
      return null
    }
    const {kind, person, value, source} = body
    return {
      kind,
      person,
      targets: {person},
      proposed: {
        sibling: {
          name,
          shared: this._shared,
          ...(value.date && {birth: {date: value.date}}),
        },
      },
      source,
    }
  }

  _outcomeName(given) {
    const name = this._readName(given, field => this._kept(field)?.trim() ?? '')
    return name.first_name || name.surname ? name : undefined
  }

  _outcomeDraft() {
    if (this._kind === 'sibling') {
      const form = this.renderRoot.querySelector('form')
      return form ? this._payload(form) : null
    }
    const value = this._date.trim()
    const includeDate =
      (this.slot.firstBirth ||
        this.appState.companionFeatures?.checks === true) &&
      !this._linksPartner &&
      readFamilyDate(value).status === 'ok'
    return {
      ...super._outcomeDraft(),
      ...(includeDate && {value}),
      ...(this.slot.firstBirth && {first_birth: true}),
      ...(this._kind === 'marriage' && {kind: 'partner', field: 'partner'}),
      ...(['birth', 'marriage', 'parent'].includes(this._kind) &&
        !this._spouse &&
        this._outcomeName('given') && {name: this._outcomeName('given')}),
      ...(this._kind === 'birth' &&
        this._childFamily === NEW_PARENT &&
        this._outcomeName('otherGiven') && {
          other_parent_name: this._outcomeName('otherGiven'),
        }),
    }
  }

  _receiveOutcome(checks) {
    this._checks =
      this.appState.companionFeatures?.checks === true && Array.isArray(checks)
        ? checks.filter(
            check =>
              check.status === 'warning' &&
              typeof check.message === 'string' &&
              check.message.trim()
          )
        : undefined
  }

  get _gentleChecks() {
    return this.appState.companionFeatures?.checks === true
      ? this._checks ?? []
      : []
  }

  _renderOutcomeDetails() {
    if (this._question || !this._gentleChecks.length) return nothing
    return html`<section id="gentle-checks" aria-live="polite">
      <h4>${this._('Take another look')}</h4>
      <ul>
        ${this._gentleChecks.map(
          ({message, fix}) => html`<li>
            ${this._(message)}
            ${typeof fix === 'string' ? this._(fix) : nothing}
          </li>`
        )}
      </ul>
    </section>`
  }

  _onInput(event) {
    super._onInput(event)
    if (event.target.name === 'fullName' && this._kind === 'marriage') {
      this._spouseMode = 'new'
      this._spouse = null
    }
    if (this._missingParent) this._missingParent = null
  }

  _searchPartners() {
    const query =
      this._kind === 'marriage' && this._spouseMode === 'new' && this._open
        ? this._kept('fullName')?.trim() ?? ''
        : ''
    const {auth, apiGet} = this.appState
    if (this._searchKey === query && this._searchAuth === auth) return
    this._searchKey = query
    this._searchAuth = auth
    if (this._matches?.length) this._matches = []
    clearTimeout(this._searchTimer)
    if (query.length < 2 || !apiGet) return
    const request = {}
    this._searchRequest = request
    this._searchTimer = setTimeout(async () => {
      try {
        const locale = this.appState.i18n.lang || 'en'
        const {data} = await apiGet(
          `/api/search/?query=${encodeURIComponent(
            prefixSearchQuery(query)
          )}&type=person&profile=all&page=1&pagesize=5&locale=${encodeURIComponent(
            locale
          )}`,
          {background: true}
        )
        if (
          this.isConnected &&
          this._searchRequest === request &&
          this._searchKey === query &&
          this.appState.auth === auth
        )
          this._matches = (data ?? [])
            .map(hit => hit.object)
            .filter(
              person => person?.handle && person.handle !== this.person.handle
            )
      } catch {
        // The draft and the server's namesake check remain available.
      }
    }, 250)
  }
}

customElements.define('grampsjs-slot-form', GrampsjsSlotForm)
