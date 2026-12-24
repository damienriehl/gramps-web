/*
Form for adding a new event reference
*/

import {html} from 'lit'

import './GrampsjsFormName.js'
import './GrampsjsFormSelectType.js'
import './GrampsjsFormSelectObjectList.js'

import {GrampsjsObjectForm} from './GrampsjsObjectForm.js'

class GrampsjsFormEditName extends GrampsjsObjectForm {
  static get properties() {
    return {
      isFormValid: {type: Boolean},
      // the primary name has no privacy switch, since the person would
      // then show as "Private"
      primary: {type: Boolean},
      // a married name without a surname says nothing
      surnameRequired: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.isFormValid = false
    this.primary = false
    this.surnameRequired = false
  }

  renderForm() {
    return html`
      <grampsjs-form-select-type
        required
        id="name-type"
        noheading
        label="${this._('Name type')}"
        .appState="${this.appState}"
        typeName="name_types"
        defaultValue="Birth Name"
        value=${this.data?.type?.string || this.data?.type || null}
        @formdata:changed="${this._handleFormData}"
      >
      </grampsjs-form-select-type>

      <grampsjs-form-name
        origintype
        id="name"
        @formdata:changed="${this._handleFormData}"
        .appState="${this.appState}"
        .data="${this.data}"
      >
      </grampsjs-form-name>
      ${this.surnameRequired || this._hasName()
        ? ''
        : html`<p id="name-missing" class="alert" role="status">
            ${this._('Enter a given name or surname.')}
          </p>`}
      ${this.renderRefCitationsAndNotes()}
      ${this.primary ? '' : this.renderPrivate()}
    `
  }

  _handleFormData(e) {
    super._handleFormData(e)
    this.checkFormValidity()
  }

  checkFormValidity() {
    const selectType = this.shadowRoot.querySelector(
      'grampsjs-form-select-type'
    )
    this.isFormValid =
      (selectType === null || !!selectType.isValid()) &&
      (this.surnameRequired ? this._hasSurname() : this._hasName())
  }

  _hasSurname() {
    return !!this.data?.surname_list?.some(({surname}) => surname?.trim())
  }

  // a name with neither part would leave the person without any name
  _hasName() {
    return !!this.data?.first_name?.trim() || this._hasSurname()
  }

  get isValid() {
    return this.isFormValid
  }
}

window.customElements.define('grampsjs-form-edit-name', GrampsjsFormEditName)
