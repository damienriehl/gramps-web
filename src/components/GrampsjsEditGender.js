import {LitElement, html} from 'lit'

import '@material/web/iconbutton/icon-button.js'
import '@material/web/dialog/dialog'
import '@material/web/button/text-button'
import {
  mdiGenderFemale,
  mdiGenderMale,
  mdiGenderNonBinary,
  mdiHelp,
} from '@mdi/js'

import './GrampsjsIcon.js'
import {sharedStyles, buttonColorStyles} from '../SharedStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

const icons = {
  0: mdiGenderFemale,
  1: mdiGenderMale,
  2: mdiHelp,
  3: mdiGenderNonBinary,
}

const labels = {0: 'Female', 1: 'Male', 2: 'Unknown', 3: 'Other'}

export class GrampsjsEditGender extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [sharedStyles, buttonColorStyles]
  }

  static get properties() {
    return {
      gender: {type: Number},
      edit: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.gender = 2 // unknown
    this.edit = false
  }

  // The other values the recorded sex can take.
  get _choices() {
    return Object.keys(labels)
      .map(Number)
      .filter(value => value !== Number(this.gender))
  }

  render() {
    if (!this.edit) {
      return ''
    }
    const choices = this._choices
    const single = choices.length === 1
    return html`
      <md-icon-button @click="${this._handleClick}" class="edit">
        <grampsjs-icon path="${icons[this.gender] ?? icons[2]}"></grampsjs-icon>
      </md-icon-button>
      <md-dialog id="confirm" @cancel="${this._handleCancel}">
        <div slot="headline">
          ${single
            ? this._('Change recorded sex to %s?', this._(labels[choices[0]]))
            : this._('Change recorded sex')}
        </div>
        <div slot="content">
          ${single
            ? ''
            : html`<p>
                ${this._(
                  'Currently %s. Change it to:',
                  this._(labels[this.gender] ?? labels[2])
                )}
              </p>`}
        </div>
        <div slot="actions">
          <md-text-button class="cancel" @click="${this._handleCancel}"
            >${this._('Cancel')}</md-text-button
          >
          ${single
            ? html`<md-text-button
                class="choice"
                @click="${() => this._confirm(choices[0])}"
                >${this._('Change')}</md-text-button
              >`
            : choices.map(
                value => html`<md-text-button
                  class="choice"
                  data-gender="${value}"
                  @click="${() => this._confirm(value)}"
                  >${this._(labels[value])}</md-text-button
                >`
              )}
        </div>
      </md-dialog>
    `
  }

  _handleClick() {
    this.renderRoot.querySelector('md-dialog').show()
  }

  _handleCancel(event) {
    event?.preventDefault?.()
    this.renderRoot.querySelector('md-dialog').close()
  }

  _confirm(value) {
    this.renderRoot.querySelector('md-dialog').close()
    fireEvent(this, 'edit:action', {
      action: 'updateProp',
      data: {gender: value},
    })
  }
}

window.customElements.define('grampsjs-edit-gender', GrampsjsEditGender)
