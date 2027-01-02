import {changedMessage, showRecordChanged} from '../recordSave.js'
import {deepEqual} from '../chatProposal.js'
import {html, css} from 'lit'

import '@material/web/select/filled-select'
import {mdiEye, mdiPencil, mdiPlus} from '@mdi/js'

import '../components/GrampsjsYtreeLineage.js'
import '../components/GrampsjsFormNewYDna.js'
import '../components/GrampsjsFormEditYDna.js'
import {GrampsjsViewDnaBase} from './GrampsjsViewDnaBase.js'
import {fireEvent} from '../util.js'
import {personName} from '../personName.js'
import {renderPrivacyIcon, rowPrivacy} from '../objectRender.js'

// The index of the Y-DNA attribute in `attributes`, or -1 if there is none
function ydnaAttributeIndex(attributes) {
  return (attributes ?? []).findIndex(
    attr => attr.type === 'Y-DNA' || (attr.type && attr.type.string === 'Y-DNA')
  )
}

export class GrampsjsViewYDna extends GrampsjsViewDnaBase {
  /* Implemented abstract methods */

  static get styles() {
    return [
      super.styles,
      css`
        strong {
          font-weight: 450;
        }

        md-outlined-text-field {
          width: 100%;
          resize: both;
          min-width: 300px;
        }

        .raw-data {
          white-space: pre-wrap;
          overflow-wrap: anywhere;
        }
      `,
    ]
  }

  // eslint-disable-next-line class-methods-use-this
  renderLoading() {
    return ''
  }

  renderFab() {
    return html`<md-fab variant="primary" @click="${this._handleClickAdd}">
      <grampsjs-icon
        slot="icon"
        .path="${mdiPlus}"
        color="currentColor"
      ></grampsjs-icon>
    </md-fab>`
  }

  get _leafCladeName() {
    return this._dnaData?.data?.clade_lineage?.at(-1)?.name
  }

  renderContent() {
    if (this._selectDataLoading || this._dnaDataLoading) {
      return this.renderLoading()
    }
    return html`
      ${this._leafCladeName
        ? html`
            <h3>${this._('Haplogroup')}</h3>
            <p>
              ${this._(
                'Most specific position on the human Y chromosome tree'
              )}:
              <strong>
                <a
                  href="https://yfull.com/tree/${this._leafCladeName}"
                  target="_blank"
                  >${this._leafCladeName}</a
                >
              </strong>
              <br />
              (<a href="https://yfull.com/" target="_blank">YFull</a>${this
                ._dnaData?.data?.tree_version
                ? html` v${this._dnaData?.data?.tree_version}`
                : ''})
            </p>
          `
        : ''}
      <h3>${this._('Paternal Lineage')}</h3>
      <grampsjs-ytree-lineage
        .appState="${this.appState}"
        .data="${this._dnaData?.data?.clade_lineage ?? []}"
        .person="${this._data.find(p => p.gramps_id === this.grampsId) || {}}"
      ></grampsjs-ytree-lineage>
      <h3>
        ${this._('Raw SNP data')}${renderPrivacyIcon(
          rowPrivacy(this._ydnaAttribute),
          this.appState
        )}
      </h3>

      <p>
        <md-text-button @click="${this._showRawSnpData}">
          <grampsjs-icon
            .path="${mdiEye}"
            slot="icon"
            color="currentColor"
          ></grampsjs-icon>
          ${this._('View')}
        </md-text-button>
        ${this.appState.permissions.canEdit
          ? html`
              <md-text-button @click="${this._editRawSnpData}">
                <grampsjs-icon
                  .path="${mdiPencil}"
                  slot="icon"
                  color="currentColor"
                ></grampsjs-icon>
                ${this._('Edit')}
              </md-text-button>
            `
          : ''}
      </p>
    `
  }

  // The attribute of the selected person that holds the Y-DNA data
  get _ydnaAttribute() {
    const attributes = this.selectedPerson?.attribute_list
    return attributes?.[ydnaAttributeIndex(attributes)] ?? null
  }

  _showRawSnpData() {
    const rawData = this._dnaData?.data?.raw_data ?? ''
    this.dialogContent = html`
      <md-dialog open @cancel="${this._handleCancelDialog}">
        <div slot="headline">${this._('Raw SNP data')}</div>
        <div slot="content" class="raw-data">${rawData}</div>
        <div slot="actions">
          <md-text-button @click="${this._handleCancelDialog}"
            >${this._('Close')}</md-text-button
          >
          ${this.appState.permissions.canEdit
            ? html`<md-text-button @click="${this._editRawSnpData}"
                >${this._('Edit')}</md-text-button
              >`
            : ''}
        </div>
      </md-dialog>
    `
  }

  _editRawSnpData() {
    const currentPerson = this.selectedPerson
    if (!currentPerson) return
    const original = this._ydnaAttribute
    const opening = this.appState.apiGet(
      `/api/people/${currentPerson.handle}`,
      {cache: 'no-store'}
    )

    this.dialogContent = html`
      <grampsjs-form-edit-ydna
        .appState="${this.appState}"
        .data="${{
          raw_data: original?.value ?? this._dnaData?.data?.raw_data ?? '',
          private: !!original?.private,
        }}"
        .personHandle="${currentPerson.handle}"
        @object:save="${event =>
          this._handleClickSaveYDna(event, original, opening)}"
        @dialog:cancel="${this._handleCancelDialog}"
      ></grampsjs-form-edit-ydna>
    `
  }

  _handleCancelDialog() {
    this.dialogContent = ''
  }

  _renderNoData() {
    return html`<div>
      ${this._('No Y-DNA data found.')}
      ${this.grampsId && this._data.length
        ? this._('Please select a different person.')
        : ''}
    </div>`
  }

  // eslint-disable-next-line class-methods-use-this
  get page() {
    return 'ydna'
  }

  _renderSelect() {
    if (this._selectDataLoading) {
      return html`<md-filled-select disabled id="placeholder"
        >${this._('Loading items...')}</md-filled-select
      >`
    }
    return html`
      <md-filled-select
        label="${this._selectLabel}"
        @change="${this._handleSelectChange}"
      >
        ${this._data.map(
          person => html`
            <md-select-option
              value="${person.gramps_id}"
              ?selected="${person.gramps_id === this.grampsId}"
              >${personName(person)}</md-select-option
            >
          `
        )}
      </md-filled-select>
    `
  }

  get _selectUrl() {
    const rules = {
      rules: [
        {
          name: 'HasAttribute',
          values: ['Y-DNA', '*'],
          regex: true,
        },
      ],
    }
    const uri = `/api/people/?rules=${encodeURIComponent(
      JSON.stringify(rules)
    )}&locale=${
      this.appState.i18n.lang || 'en'
    }&sort=name&extend=event_ref_list&keys=handle,gramps_id,primary_name,attribute_list,birth_ref_index,extended`
    return uri
  }

  _dnaUrl() {
    const uri = `/api/people/${this.selectedHandle}/ydna?locale=${
      this.appState.i18n.lang || 'en'
    }&raw=1`
    return uri
  }

  _shouldLoadDnaData() {
    return this._selectDataHasGrampsId() && !this._dnaDataLoading
  }

  _handleClickAdd() {
    this.dialogContent = html`
      <grampsjs-form-new-ydna
        noReset
        .appState="${this.appState}"
        @object:save="${this._handleClickSaveYDna}"
        @object:cancel="${this._handleCancelDialog}"
        dialogTitle="${this._('Add Y-DNA data')}"
      >
      </grampsjs-form-new-ydna>
    `
  }

  async _handleClickSaveYDna(e, original, opening = e?.target?.openingPerson) {
    const form = e.target
    if (form?.saving) return
    if (form) form.saving = true
    const {
      person_handle: personHandle,
      raw_data: rawSnpData,
      private: isPrivate,
    } = e.detail.data
    try {
      if (
        await this._saveYdnaData(
          personHandle,
          rawSnpData,
          !!isPrivate,
          original,
          opening
        )
      ) {
        this.dialogContent = ''
      }
    } finally {
      if (form) form.saving = false
    }
  }

  async _saveYdnaData(personHandle, rawData, isPrivate, original, opening) {
    if (!rawData || !personHandle) return

    const url = `/api/people/${personHandle}`
    const res = await (opening ?? this.appState.apiGet(url))
    if ('error' in res) {
      fireEvent(this, 'grampsjs:error', {message: res.error})
      return
    }

    const personData = res.data ?? {}

    // Update the Y-DNA attribute
    const existingAttrs = [...(personData.attribute_list || [])]
    const ydnaAttrIndex = ydnaAttributeIndex(existingAttrs)

    const ydnaAttribute = {
      type: 'Y-DNA',
      value: rawData,
      private: isPrivate,
    }

    if (ydnaAttrIndex >= 0) {
      // Update existing attribute
      existingAttrs[ydnaAttrIndex] = {
        ...existingAttrs[ydnaAttrIndex],
        ...ydnaAttribute,
      }
    } else {
      // Add new attribute
      existingAttrs.push(ydnaAttribute)
    }

    // Update the person with the new/updated attribute
    const updatedPersonData = {
      ...personData,
      _class: 'Person',
      attribute_list: existingAttrs,
    }

    const stored = personData.attribute_list?.[ydnaAttrIndex] ?? null
    if (
      personData.record_version !== undefined &&
      original !== undefined &&
      !deepEqual(stored, original)
    ) {
      const before = {attribute_list: original ? [original] : []}
      const draft = {attribute_list: [ydnaAttribute]}
      showRecordChanged(this.appState, url, draft, before)
      fireEvent(this, 'grampsjs:error', {message: this._(changedMessage)})
      return false
    }
    const result = await this.appState.apiPut(url, updatedPersonData)
    if ('error' in result) {
      fireEvent(this, 'grampsjs:error', {message: result.error})
      return false
    }
    // if we just created Y-DNA for a different person, navigate to that person
    const newGrampsId = result?.data?.[0]?.new?.gramps_id
    if (newGrampsId && newGrampsId !== this.grampsId) {
      fireEvent(this, 'nav', {
        path: `ydna/${newGrampsId}`,
      })
    }
    return true
  }
}

window.customElements.define('grampsjs-view-ydna', GrampsjsViewYDna)
