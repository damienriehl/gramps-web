/* eslint-disable class-methods-use-this */
/*
Base class for Components that fetch data when first loaded
*/

import {fetchPages} from '../paging.js'
import {LitElement} from 'lit'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from '../SharedStyles.js'
import {GrampsjsStaleDataMixin} from '../mixins/GrampsjsStaleDataMixin.js'

import {fireEvent} from '../util.js'

export class GrampsjsConnectedComponent extends GrampsjsStaleDataMixin(
  GrampsjsAppStateMixin(LitElement)
) {
  static get styles() {
    return [sharedStyles]
  }

  static get properties() {
    return {
      loading: {type: Boolean},
      // reflected, so a container can hide what renders nothing on error
      error: {type: Boolean, reflect: true},
      loadWithoutLocale: {type: Boolean},
      _errorMessage: {type: String},
      _errorDetail: {type: Object},
      _data: {type: Object},
      _oldUrl: {type: String},
      method: {type: String},
      postData: {type: Object},
      _oldPostData: {type: Object},
      active: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.loading = true
    this.error = false
    this.renderOnError = false
    this.loadWithoutLocale = false
    this._errorMessage = ''
    this._errorDetail = {}
    this._errorDispatched = false
    this._data = {}
    this._oldUrl = ''
    this._boundHandleOnline = this._handleOnline.bind(this)
    this.method = 'GET'
    this.postData = {}
    this._oldPostData = {}
    this.active = true
  }

  render() {
    if (this.error && !this.renderOnError) {
      return ''
    }
    if ((this.loading || this._interrupted) && !this._data.data) {
      return this.renderLoading()
    }
    return this.renderContent()
  }

  updated(changed) {
    if (
      changed.has('error') ||
      changed.has('_errorMessage') ||
      changed.has('_errorDetail')
    ) {
      this._errorDispatched = false
    }
    if (this.error && !this._errorDispatched) {
      this._errorDispatched = true
      fireEvent(this, 'grampsjs:error', {
        message: this._errorMessage,
        detail: this._errorDetail ?? {},
      })
    }
  }

  renderLoading() {
    return ''
  }

  getUrl() {
    return ''
  }

  update(changed) {
    super.update(changed)
    if (this.method !== 'POST' && this.getUrl() !== this._oldUrl) {
      this._updateData()
    }
    if (this.method === 'POST' && this.postData !== this._oldPostData) {
      this._updateData()
    }
  }

  async _updateData(clearData = true) {
    const url = this.getUrl()
    const changed = url !== this._oldUrl || this.postData !== this._oldPostData
    this._oldUrl = url
    this._oldPostData = this.postData
    if (url === '') {
      return
    }
    if (clearData && changed) {
      this._clearData()
    }
    this.loading = true
    this._interrupted = false
    if (this.method === 'POST') {
      if (Object.keys(this.postData).length > 0) {
        await this._updatePostData(url)
      }
    } else {
      await this._updateGetData(url)
    }
    this.loading = false
  }

  _getData(url) {
    return this.appState.apiGet(url)
  }

  async _updateGetData(url) {
    const data = await this._getData(url)
    this._readingStalled = data.stalled
    this._interrupted = Boolean(data.error && this.appState.auth?.readingBlock)
    if ('data' in data) {
      this._data = {data: data.data}
      this.error = false
      this._fireUpdateEvent()
    } else if ('error' in data && !this._interrupted) {
      this.error = true
      this._errorMessage = data.error
      this._errorDetail = data.errorDetail ?? {}
    }
  }

  async _updatePostData(url) {
    const data = await this.appState.apiPost(url, this.postData, {
      dbChanged: false,
      saving: false,
    })
    this._readingStalled = data.stalled
    this._interrupted = Boolean(data.error && this.appState.auth?.readingBlock)
    if ('data' in data) {
      this._data = {data: data.data}
      this.error = false
      this._fireUpdateEvent()
    } else if ('error' in data && !this._interrupted) {
      this.error = true
      this._errorMessage = data.error
      this._errorDetail = data.errorDetail ?? {}
    }
  }

  _fireUpdateEvent() {
    fireEvent(this, 'connected-component:updated', {data: this._data})
  }

  _clearData() {
    this._data = {}
  }

  _handleOnline() {
    if (this.error) {
      this._updateData()
    }
  }

  handleUpdateStaleData() {
    // reload with 0.1 second delay so the views are prioritized
    setTimeout(() => this._updateData(false), 100)
  }

  firstUpdated() {
    // the active property, used for lazy loading of stale data, is set
    // based on visibility of the element in the viewport
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          this.active = true
        } else {
          this.active = false
        }
      })
    })
    observer.observe(this)
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('online', this._boundHandleOnline)
  }

  disconnectedCallback() {
    window.removeEventListener('online', this._boundHandleOnline)
    super.disconnectedCallback()
  }
}

export class GrampsjsPagedComponent extends GrampsjsConnectedComponent {
  _getData(url) {
    return fetchPages(this.appState.apiGet, url)
  }
}
