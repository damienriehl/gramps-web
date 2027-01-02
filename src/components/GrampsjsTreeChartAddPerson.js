import {html, css, LitElement} from 'lit'
import '@material/web/dialog/dialog.js'
import '@material/web/iconbutton/icon-button.js'
import {mdiLinkPlus, mdiPlus} from '@mdi/js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent, makeHandle} from '../util.js'
import {createAndLink} from '../recordSave.js'
import {
  chartLinkTarget,
  linkParent,
  linkChild,
  linkSpouse,
} from '../util/familyLinks.js'
import './GrampsjsFormNewPerson.js'
import './GrampsjsFormNewChild.js'
import './GrampsjsFormNewSpouse.js'
import './GrampsjsFormPersonRef.js'
import './GrampsjsFormSpouseRef.js'
import './GrampsjsFormChildRef.js'
import './GrampsjsIcon.js'

export class GrampsjsTreeChartAddPerson extends GrampsjsAppStateMixin(
  LitElement
) {
  static get styles() {
    return css`
      .relation-row {
        display: flex;
        align-items: center;
        padding: 4px 0;
      }
      .relation-row span {
        flex: 1;
      }
    `
  }

  static get properties() {
    return {
      _pickerOpen: {type: Boolean},
      _formOpen: {type: Boolean},
      _personData: {type: Object},
      _relationship: {type: String},
      _mode: {type: String},
    }
  }

  constructor() {
    super()
    this._pickerOpen = false
    this._formOpen = false
    this._personData = null
    this._relationship = ''
    this._mode = ''
  }

  open(personData) {
    this._personData = personData
    this._pickerOpen = true
  }

  _selectRelationship(relationship, mode) {
    this._relationship = relationship
    this._mode = mode
    this._pickerOpen = false
    this._formOpen = true
  }

  async _dispatch(
    handle,
    frel,
    mrel,
    relType,
    personData = this._personData,
    relationship = this._relationship,
    newFamilyHandle
  ) {
    let result
    if (relationship === 'father' || relationship === 'mother') {
      result = await linkParent(
        this.appState,
        personData,
        handle,
        relationship,
        newFamilyHandle
      )
    } else if (relationship === 'child') {
      result = await linkChild(
        this.appState,
        personData,
        handle,
        frel,
        mrel,
        newFamilyHandle
      )
    } else if (relationship === 'spouse') {
      result = await linkSpouse(
        this.appState,
        personData,
        handle,
        relType,
        newFamilyHandle
      )
    }
    if (result && 'error' in result) {
      fireEvent(this, 'grampsjs:error', {message: this._(result.error)})
      return false
    }
    return true
  }

  async _handleExistingPersonSave(e) {
    const handle = e.detail.data?.ref
    this._formOpen = false
    if (!handle) {
      this._reset()
      return
    }
    const ok = await this._dispatch(
      handle,
      e.detail.data?.frel,
      e.detail.data?.mrel,
      e.detail.data?.type
    )
    if (ok) {
      this._reset()
    } else {
      this._pickerOpen = true
      this._relationship = ''
      this._mode = ''
    }
  }

  async _handleNewPersonSave(e) {
    if (this._creating) return
    const {processedData, frel, mrel, relType} = e.detail.data
    const handle = processedData.find(obj => obj._class === 'Person')?.handle
    if (!handle) return
    const {appState, _personData: person, _relationship: relationship} = this
    const target = chartLinkTarget(person, relationship)
    const newFamilyHandle = target?.handle ? undefined : makeHandle()
    this._creating = true
    try {
      const created = await createAndLink(
        this,
        processedData,
        () => appState.apiPost('/api/objects/', processedData),
        async retry => {
          let data = person
          if (retry) {
            const url = `/api/families/${target?.handle ?? newFamilyHandle}`
            const res = await appState.apiGet(url, {cache: 'no-store'})
            if (res.data?.handle && newFamilyHandle) return true
            if (
              'error' in res &&
              (target?.handle || res.errorDetail?.status !== 404)
            ) {
              fireEvent(this, 'grampsjs:error', {message: res.error})
              return false
            }
            if (target?.handle) {
              const key =
                relationship === 'father' || relationship === 'mother'
                  ? 'primary_parent_family'
                  : 'families'
              data = {
                ...person,
                extended: {
                  ...person.extended,
                  [key]: key === 'families' ? [res.data] : res.data,
                },
              }
              if (
                relationship === 'spouse' &&
                !chartLinkTarget(data, relationship)
              ) {
                const alreadyLinked =
                  res.data.father_handle === handle ||
                  res.data.mother_handle === handle
                if (!alreadyLinked)
                  fireEvent(this, 'grampsjs:error', {
                    message: this._('This parent is already set.'),
                  })
                return alreadyLinked
              }
            }
          }
          return this._dispatch(
            handle,
            frel,
            mrel,
            relType,
            data,
            relationship,
            newFamilyHandle
          )
        }
      )
      if (created && this._personData === person) {
        this._formOpen = false
        this._reset()
      }
    } finally {
      this._creating = false
    }
  }

  _reset() {
    this._personData = null
    this._relationship = ''
    this._mode = ''
  }

  _cancelForm() {
    this._formOpen = false
    this._pickerOpen = true
    this._relationship = ''
    this._mode = ''
  }

  _renderRelationRow(label, relationship) {
    return html`
      <div class="relation-row">
        <span>${label}</span>
        <md-icon-button
          @click="${() => this._selectRelationship(relationship, 'link')}"
        >
          <grampsjs-icon
            path="${mdiLinkPlus}"
            color="var(--mdc-theme-secondary)"
          ></grampsjs-icon>
        </md-icon-button>
        <md-icon-button
          @click="${() => this._selectRelationship(relationship, 'new')}"
        >
          <grampsjs-icon
            path="${mdiPlus}"
            color="var(--mdc-theme-secondary)"
          ></grampsjs-icon>
        </md-icon-button>
      </div>
    `
  }

  _renderPickerDialog() {
    const primaryFamily = this._personData?.extended?.primary_parent_family
    const hasFather = !!primaryFamily?.father_handle
    const hasMother = !!primaryFamily?.mother_handle

    return html`
      <md-dialog
        ?open="${this._pickerOpen}"
        @closed="${() => {
          this._pickerOpen = false
          if (!this._formOpen) {
            this._reset()
          }
        }}"
      >
        <div slot="headline">${this._('Add Family Member')}</div>
        <div slot="content">
          ${hasFather
            ? ''
            : this._renderRelationRow(this._('Father'), 'father')}
          ${hasMother
            ? ''
            : this._renderRelationRow(this._('Mother'), 'mother')}
          ${this._renderRelationRow(this._('Child'), 'child')}
          ${this._renderRelationRow(this._('Spouse'), 'spouse')}
        </div>
      </md-dialog>
    `
  }

  _renderFormDialog() {
    if (!this._formOpen) {
      return ''
    }

    const isChild = this._relationship === 'child'
    const isNew = this._mode === 'new'

    if (isNew && isChild) {
      return html`
        <grampsjs-form-new-child
          noReset
          @object:save="${this._handleNewPersonSave}"
          @object:cancel="${this._cancelForm}"
          .appState="${this.appState}"
          dialogTitle="${this._('Add a new person')}"
        ></grampsjs-form-new-child>
      `
    }

    if (!isNew && isChild) {
      return html`
        <grampsjs-form-childref
          noPrivate
          @object:save="${this._handleExistingPersonSave}"
          @object:cancel="${this._cancelForm}"
          .appState="${this.appState}"
          dialogTitle="${this._('Select an existing person')}"
        ></grampsjs-form-childref>
      `
    }

    const isSpouse = this._relationship === 'spouse'

    if (isNew) {
      return isSpouse
        ? html`
            <grampsjs-form-new-spouse
              noReset
              @object:save="${this._handleNewPersonSave}"
              @object:cancel="${this._cancelForm}"
              .appState="${this.appState}"
              dialogTitle="${this._('Add a new person')}"
            ></grampsjs-form-new-spouse>
          `
        : html`
            <grampsjs-form-new-person
              noReset
              @object:save="${this._handleNewPersonSave}"
              @object:cancel="${this._cancelForm}"
              .appState="${this.appState}"
              dialogTitle="${this._('Add a new person')}"
            ></grampsjs-form-new-person>
          `
    }

    return isSpouse
      ? html`
          <grampsjs-form-spouseref
            @object:save="${this._handleExistingPersonSave}"
            @object:cancel="${this._cancelForm}"
            .appState="${this.appState}"
            dialogTitle="${this._('Select an existing person')}"
          ></grampsjs-form-spouseref>
        `
      : html`
          <grampsjs-form-personref
            @object:save="${this._handleExistingPersonSave}"
            @object:cancel="${this._cancelForm}"
            .appState="${this.appState}"
            dialogTitle="${this._('Select an existing person')}"
          ></grampsjs-form-personref>
        `
  }

  render() {
    return html`${this._renderPickerDialog()} ${this._renderFormDialog()}`
  }
}

window.customElements.define(
  'grampsjs-tree-chart-add-person',
  GrampsjsTreeChartAddPerson
)
