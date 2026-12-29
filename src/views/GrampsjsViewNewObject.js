import {html, css} from 'lit'

import '@material/web/button/outlined-button.js'
import '@material/web/button/filled-button.js'

import {mdiClose, mdiContentSave} from '@mdi/js'

import {GrampsjsView} from './GrampsjsView.js'
import '../components/GrampsjsIcon.js'
import {clearDraftsWithPrefix} from '../api.js'
import {saveUnknown} from '../appState.js'
import {fireEvent, makeHandle, objectTypeToEndpoint} from '../util.js'
import {GrampsjsNewObjectTagsMixin} from '../mixins/GrampsjsNewObjectTagsMixin.js'

function duplicateHandle({status, response} = {}) {
  // The server also uses this error for duplicate Gramps IDs, which these six forms never send.
  const message = response?.error?.message ?? response?.message
  return (
    (status === 400 && message === 'Error while adding object') ||
    (status === 409 && message === 'Handle already exists.')
  )
}

export class GrampsjsViewNewObject extends GrampsjsNewObjectTagsMixin(
  GrampsjsView
) {
  static get styles() {
    return [
      super.styles,
      css`
        div.spacer {
          margin-top: 2em;
        }

        p.right {
          text-align: right;
        }

        h3 {
          font-size: 1.35em;
        }
      `,
    ]
  }

  static get properties() {
    return {
      data: {type: Object},
      postUrl: {type: String},
      itemPath: {type: String},
      objClass: {type: String},
      isFormValid: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.data = {}
    this.postUrl = ''
    this.itemPath = ''
    this.objClass = ''
    this.isFormValid = false
  }

  _reset() {
    delete this._createAttempt
    this.shadowRoot
      .querySelectorAll(
        [
          'grampsjs-form-select-type',
          'grampsjs-form-private',
          'grampsjs-form-object-list',
          'grampsjs-form-select-object',
          'grampsjs-form-select-object-list',
          'grampsjs-form-select-date',
          'grampsjs-form-string',
          'grampsjs-form-upload',
          'grampsjs-form-name',
        ].join(', ')
      )
      .forEach(element => element.reset())
    this.shadowRoot
      .querySelectorAll('md-filled-text-field')
      .forEach(element => {
        // eslint-disable-next-line no-param-reassign
        element.value = ''
      })
    this.isFormValid = false
  }

  async _createRecord(payload) {
    const {appState} = this
    const session = appState.auth?.session
    const account = JSON.stringify([session?.subject, session?.tree])
    const record = Array.isArray(payload) ? payload[0] : payload
    const content = JSON.stringify(this.data)
    if (this._createAttempt?.account !== account) delete this._createAttempt
    const attempt = (this._createAttempt ??= {
      account,
      content,
      handle: record.handle || makeHandle(),
    })
    if (attempt.running) return {}
    const {handle, unknown} = attempt
    if (attempt.content !== content) attempt.content = null
    record.handle = handle
    const saveKey = `/api/${objectTypeToEndpoint[this.itemPath]}/${handle}`
    const current = () =>
      this.appState.auth?.session === session && !session?.signal?.aborted
    const matches = item => item?.handle === handle && item.gramps_id
    attempt.running = true
    attempt.unknown = true
    try {
      const result = await appState.apiPost(this.postUrl, payload)
      if (!current()) return {}
      const {data, errorDetail} = result
      let saved = Array.isArray(data)
        ? data.find(entry => matches(entry?.new))?.new
        : data
      const recovered = !matches(saved) && unknown
      if (recovered) {
        const stored = await appState.apiGet(saveKey, {cache: 'no-store'})
        if (!current()) return {}
        saved = stored.data
      }
      const identified = matches(saved)
      attempt.unknown =
        !identified &&
        (unknown ||
          result.saveOutcome === 'unknown' ||
          !('error' in result) ||
          duplicateHandle(errorDetail))
      const replaced = this._createAttempt !== attempt
      if (!replaced && !attempt.unknown) delete this._createAttempt
      if (identified) {
        if (recovered)
          fireEvent(this, 'grampsjs:notification', {
            message: this._('This was already saved. Please check it.'),
          })
        const preserveForm =
          replaced ||
          (recovered && attempt.content !== JSON.stringify(this.data))
        return {data: [{new: {...saved, _class: this.objClass}}], preserveForm}
      }
      if (!attempt.unknown) return result
      fireEvent(this, 'grampsjs:error', {
        message: this._(saveUnknown),
        detail: {...errorDetail, saveKey},
      })
      return {}
    } finally {
      attempt.running = false
    }
  }

  _submit() {
    return this._createRecord({...this.data}).then(data => {
      if ('data' in data) {
        if (!data.preserveForm) this.error = false
        const grampsId = data.data.filter(
          obj => obj.new._class === this.objClass
        )[0].new.gramps_id

        // Clear drafts after successful save
        // Compute prefix from current path
        const {page, pageId} = this.appState?.path || {page: '', pageId: ''}
        const prefix = `${page}:${pageId}:`
        if (!data.preserveForm) clearDraftsWithPrefix(prefix)

        this.dispatchEvent(
          new CustomEvent('nav', {
            bubbles: true,
            composed: true,
            detail: {path: this._getItemPath(grampsId)},
          })
        )
        if (!data.preserveForm) this._reset()
      } else if ('error' in data) {
        this.error = true
        this._errorMessage = data.error
      }
    })
  }

  // eslint-disable-next-line class-methods-use-this
  _getItemPath(grampsId) {
    return `${this.itemPath}/${grampsId}`
  }

  renderButtons() {
    return html`
      <div class="spacer"></div>
      <p class="right">
        <md-outlined-button @click="${this._reset}">
          <grampsjs-icon
            slot="icon"
            path="${mdiClose}"
            color="currentColor"
          ></grampsjs-icon>
          ${this._('Reset')}
        </md-outlined-button>
        <md-filled-button
          @click="${this._submit}"
          ?disabled=${!this.isFormValid}
        >
          <grampsjs-icon
            slot="icon"
            path="${mdiContentSave}"
            color="currentColor"
          ></grampsjs-icon>
          ${this._('Add')}
        </md-filled-button>
      </p>
    `
  }

  _renderCitationForm() {
    return html`
      <h3 class="label">${this._('Citation')}</h3>

      <grampsjs-form-select-object-list
        multiple
        id="object-citation"
        objectType="citation"
        .appState="${this.appState}"
      ></grampsjs-form-select-object-list>
    `
  }

  _renderMediaForm(label = 'Media') {
    return html`
      <h3 class="label">${this._(label)}</h3>

      <grampsjs-form-select-object-list
        multiple
        allowNew
        id="object-media"
        objectType="media"
        .appState="${this.appState}"
      ></grampsjs-form-select-object-list>
    `
  }

  connectedCallback() {
    super.connectedCallback()
    this.addEventListener('formdata:changed', this._handleFormData.bind(this))
  }

  disconnectedCallback() {
    this.removeEventListener(
      'formdata:changed',
      this._handleFormData.bind(this)
    )
    super.disconnectedCallback()
  }

  _handleFormData(e) {
    const originalTarget = e.composedPath()[0]
    if (originalTarget.id === 'private') {
      this.data = {...this.data, private: e.detail.checked}
    }
    if (
      ['author', 'pubinfo', 'abbrev', 'page', 'desc', 'description'].includes(
        originalTarget.id
      )
    ) {
      this.data = {...this.data, [originalTarget.id]: e.detail.data}
    }
    if (originalTarget.id === 'object-citation-list') {
      this.data = {
        ...this.data,
        citation_list: e.detail.data ?? [],
      }
    }
    if (originalTarget.id === 'object-media-list') {
      this.data = {
        ...this.data,
        media_list: (e.detail.data ?? []).map(ref => ({
          _class: 'MediaRef',
          ref,
        })),
      }
    }
  }
}
