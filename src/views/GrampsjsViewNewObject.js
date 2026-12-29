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

function mayBeDuplicate({status, response} = {}) {
  if (response === undefined) return status === 400 || status === 409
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

  updated(changed) {
    super.updated(changed)
    const attempt = this._createAttempt
    if (attempt?.running && attempt.path !== this.appState.path)
      attempt.reopened = true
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
    const {path} = appState
    const session = appState.auth?.session
    const account = JSON.stringify([session?.subject, session?.tree])
    const record = Array.isArray(payload) ? payload[0] : payload
    const content = JSON.stringify(this.data)
    if (this._createAttempt?.account !== account) delete this._createAttempt
    if (
      this._createAttempt?.running &&
      this._createAttempt.running !== content
    ) {
      this._createAttempt.superseded = true
      delete this._createAttempt
    }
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
    const findSaved = data => {
      if (Array.isArray(data))
        return data.find(entry => matches(entry?.new))?.new
      return matches(data) ? data : undefined
    }
    attempt.path = path
    attempt.running = content
    attempt.reopened = false
    try {
      const result = await appState.apiPost(this.postUrl, payload, {
        confirmSave: ({data}) => Boolean(findSaved(data)),
      })
      if (!current()) return {}
      const {data, errorDetail} = result
      let saved = findSaved(data)
      const recovered = !saved && unknown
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
          mayBeDuplicate(errorDetail))
      const replaced = this._createAttempt !== attempt
      const changed = content !== JSON.stringify(this.data)
      const currentPath = this.appState.path
      const reopened =
        attempt.reopened ||
        (currentPath !== path &&
          currentPath?.page === path?.page &&
          currentPath?.pageId === path?.pageId)
      if (!replaced && !attempt.unknown) delete this._createAttempt
      if (identified) {
        if (recovered) {
          fireEvent(this, 'grampsjs:notification', {
            message: this._('This was already saved. Please check it.'),
          })
        } else if (!replaced && changed && !reopened && currentPath === path) {
          fireEvent(this, 'grampsjs:notification', {
            message: this._(
              'The first version was saved. Your later changes were not.'
            ),
          })
        }
        return {
          grampsId: saved.gramps_id,
          preserveForm:
            replaced ||
            changed ||
            reopened ||
            (recovered && attempt.content !== content),
          openRecord:
            !reopened && !attempt.superseded && (replaced || !changed),
        }
      }
      if (!attempt.unknown) {
        if (!changed && !reopened && !attempt.superseded) return result
        fireEvent(this, 'grampsjs:error', {message: result.error})
        return {}
      }
      fireEvent(this, 'grampsjs:error', {
        message: this._(saveUnknown),
        detail: {...errorDetail, saveKey},
      })
      return {}
    } finally {
      delete attempt.running
    }
  }

  _submit() {
    const {page = '', pageId = ''} = this.appState.path ?? {}
    const prefix = `${page}:${pageId}:`
    const editor = this.shadowRoot.querySelector('grampsjs-editor')
    return this._createRecord({...this.data}).then(data => {
      if ('grampsId' in data) {
        const {grampsId, preserveForm, openRecord} = data
        if (!preserveForm) {
          this.error = false
          if (editor) editor.discardDraft(`${prefix}${editor.id}`)
          else clearDraftsWithPrefix(prefix)
          this._reset()
        }
        if (openRecord)
          fireEvent(this, 'nav', {path: this._getItemPath(grampsId)})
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
