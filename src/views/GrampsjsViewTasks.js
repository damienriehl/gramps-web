import {fetchPages} from '../paging.js'
import {css, html} from 'lit'
import {mdiPlus} from '@mdi/js'

import '@material/web/fab/fab.js'
import {GrampsjsView} from './GrampsjsView.js'
import '../components/GrampsjsTasks.js'
import '../components/GrampsjsIcon.js'
import {GrampsjsStaleDataMixin} from '../mixins/GrampsjsStaleDataMixin.js'

import {fireEvent, toWritableObject} from '../util.js'
import {savedRecord} from '../recordSave.js'
import {rulesEqual} from '../filterDefinitions.js'

export class GrampsjsViewTasks extends GrampsjsStaleDataMixin(GrampsjsView) {
  static get styles() {
    return [
      super.styles,
      css`
        md-fab {
          position: fixed;
          bottom: max(32px, var(--snackbar-room, 0px));
          right: 32px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _data: {type: Array},
      _filters: {type: Array},
    }
  }

  constructor() {
    super()
    this._data = []
    this._filters = []
    // URI of the latest request of the task list
    this._latestUri = ''
    this._taskSaves = new Map()
    this._savedTasks = new WeakMap()
  }

  render() {
    return html`
      <grampsjs-tasks
        .appState="${this.appState}"
        .data="${this._data}"
        ?loading="${this.loading}"
        @tasks:update-attribute="${this._handleUpdateAttribute}"
        @filters:changed="${this._handleFiltersChanged}"
      ></grampsjs-tasks>

      ${this.appState.permissions.canAdd ? this.renderFab() : ''}
    `
  }

  renderFab() {
    return html`
      <md-fab variant="primary" @click=${this._handleClickAdd}>
        <grampsjs-icon
          slot="icon"
          .path="${mdiPlus}"
          color="currentColor"
        ></grampsjs-icon>
      </md-fab>
    `
  }

  _handleClickAdd() {
    fireEvent(this, 'nav', {path: 'new_task'})
  }

  async _fetchData() {
    this.loading = true
    const rules = {
      rules: [
        {
          name: 'HasTag',
          values: ['ToDo'],
        },
        ...this._filters,
      ],
    }
    const uri = `/api/sources/?rules=${encodeURIComponent(
      JSON.stringify(rules)
    )}&locale=${
      this.appState.i18n.lang || 'en'
    }&sort=-gramps_id&extend=tag_list`
    this._latestUri = uri
    const data = await fetchPages(this.appState.apiGet, uri)
    this._readingStalled = data.stalled
    // a later request has replaced this one
    if (uri !== this._latestUri) {
      return
    }
    this.loading = false
    if ('data' in data) {
      this.error = false
      this._data = data.data
    }
    if ('error' in data) {
      this.error = true
      this._errorMessage = data.error
    }
  }

  // Updates the tasks one after another and reports the first failure
  async _handleUpdateAttribute(event) {
    const {objects, key, value} = event.detail
    let error = ''
    for (const object of objects) {
      // eslint-disable-next-line no-await-in-loop
      const result = await this._saveTaskAttribute(object, key, value)
      if (result) this._taskNeedsRefresh = true
      if (result?.error && !error) {
        error = result.error
      }
    }
    if (!this._taskSaves.size && this._taskNeedsRefresh) {
      this._taskNeedsRefresh = false
      fireEvent(this, 'db:changed')
    }
    if (error) {
      fireEvent(this, 'grampsjs:error', {message: error})
    }
  }

  async _saveTaskAttribute(object, key, value) {
    const state = this.appState
    const session = state.auth?.session
    const {handle} = object
    const previous = this._taskSaves.get(handle)
    const save = (previous ?? Promise.resolve()).then(async () => {
      if (this.appState.auth !== state.auth || state.auth?.session !== session)
        return undefined
      const base = this._savedTasks.get(object) ?? object
      if (base.attribute_list.find(att => att.type === key)?.value === value)
        return undefined
      const payload = toWritableObject(base)
      payload.attribute_list = [
        ...payload.attribute_list.filter(att => att.type !== key),
        {_class: 'SrcAttribute', type: key, value},
      ]
      const result = await state.apiPut(`/api/sources/${handle}`, payload, {
        dbChanged: false,
        refresh: () => this._fetchData(),
      })
      const saved = savedRecord(result, handle)
      if (saved?.record_version !== undefined)
        this._savedTasks.set(object, saved)
      return result
    })
    this._taskSaves.set(handle, save)
    try {
      return await save
    } finally {
      if (this._taskSaves.get(handle) === save) this._taskSaves.delete(handle)
    }
  }

  // the list filters the status and priority itself, so only a change of
  // the other filters needs a new request
  _handleFiltersChanged(e) {
    e.stopPropagation()
    if (rulesEqual(e.detail.filters, this._filters)) {
      return
    }
    this._filters = e.detail.filters
    this._fetchData()
  }

  _onLangChanged() {
    this._fetchData()
  }

  handleUpdateStaleData() {
    this._fetchData()
  }
}

window.customElements.define('grampsjs-view-tasks', GrampsjsViewTasks)
