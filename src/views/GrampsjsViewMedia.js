import {html} from 'lit'
import {cache} from 'lit/directives/cache.js'

import {GrampsjsViewObject} from './GrampsjsViewObject.js'
import '../components/GrampsjsMediaObject.js'
import {hiddenPhoto} from '../photoVisibility.js'

import {
  objectTypeToEndpoint,
  endpointToObjectClass,
  normalizeRect,
  addMediaRegion,
  replaceMediaRegion,
  removeMediaRegion,
  fireEvent,
  fileWithMimeType,
  toWritableObject,
} from '../util.js'

export class GrampsjsViewMedia extends GrampsjsViewObject {
  static get properties() {
    return {
      dbInfo: {type: Object},
      _photoStatus: {state: true},
      _fileSavePending: {state: true},
      _fileRefreshHandle: {state: true},
    }
  }

  constructor() {
    super()
    this.dbInfo = {}
    this._className = 'media'
  }

  getUrl() {
    return `/api/media/?gramps_id=${this.grampsId}&locale=${
      this.appState.i18n.lang || 'en'
    }&backlinks=true&extend=all&profile=all`
  }

  get _hidden() {
    return (
      hiddenPhoto(
        this.appState.hiddenPhotos,
        this._data?.handle,
        this._data?.checksum
      ) ||
      (this._photoStatus?.handle === this._data?.handle &&
        this._photoStatus?.media?.down)
    )
  }

  get canEdit() {
    return (
      super.canEdit &&
      !this._hidden &&
      !(
        this._photoStatus?.handle === this._data?.handle &&
        this._photoStatus?.media?.photo
      )
    )
  }

  renderElement() {
    const content = this._hidden
      ? this._renderHiddenPhoto()
      : this._renderMediaObject()
    // Keep an unfinished edit if a take-down temporarily hides this record.
    return this.edit ? cache(content) : content
  }

  _renderHiddenPhoto() {
    return html` <p role="status">
        ${this._('This photo is no longer available.')}
      </p>
      <grampsjs-photo-actions
        hideNotice
        .handle=${this._data.handle}
        .appState=${this.appState}
        @photo:loaded=${event => {
          this._photoStatus = event.detail
        }}
      ></grampsjs-photo-actions>`
  }

  _renderMediaObject() {
    return html`
      <grampsjs-media-object
        .data=${this._data}
        .appState="${this.appState}"
        .actions="${this.canEdit ? this.renderActions() : ''}"
        .dbInfo=${this.dbInfo}
        ?canEdit="${this.canEdit}"
        ?edit="${this.edit}"
        ?replacingFile="${this._fileSavePending ||
        this._fileRefreshHandle === this._data.handle}"
        @photo:loaded=${event => {
          this._photoStatus = event.detail
        }}
        @region:link="${this._handleRegionLink}"
        @region:update="${this._handleRegionUpdate}"
        @rect:delete="${this._handleDeleteRect}"
        @file:replace="${this._handleUploadFile}"
      ></grampsjs-media-object>
    `
  }

  async _handleRegionLink(e) {
    const data = e.detail
    e.stopPropagation()
    if (!('objHandle' in data)) {
      return
    }
    if (data.oldHandle) {
      if (data.oldHandle === data.objHandle && data.oldType === data.objType) {
        return
      }
      const added = await this.addMediaRef(
        data.objHandle,
        data.objType,
        data.mediaHandle,
        data.rect,
        false,
        false
      )
      if (!added) {
        return
      }
      await this.delMediaRef(
        data.oldHandle,
        data.oldType,
        data.mediaHandle,
        data.oldRect,
        false
      )
      this._updateData(false)
    } else {
      this.addMediaRef(
        data.objHandle,
        data.objType,
        data.mediaHandle,
        data.rect
      )
    }
  }

  // Saves one after the other, so that a save reads the media list as the
  // previous one left it
  async _handleRegionUpdate(e) {
    const data = e.detail
    e.stopPropagation()
    this._regionSave = (this._regionSave ?? Promise.resolve()).then(() =>
      this.updateMediaRef(
        data.objHandle,
        data.objType,
        data.mediaHandle,
        data.oldRect,
        data.rect
      )
    )
  }

  async _handleDeleteRect(e) {
    const data = e.detail
    e.stopPropagation()
    if (!('objHandle' in data)) {
      return
    }
    return this.delMediaRef(
      data.objHandle,
      data.objType,
      data.mediaHandle,
      data.rect,
      true,
      data.record
    )
  }

  async addMediaRef(
    objHandle,
    objType,
    mediaHandle,
    rect,
    reload = true,
    fireChanged = true
  ) {
    const normalizedRect = normalizeRect(rect)
    if (!normalizedRect) {
      fireEvent(this, 'grampsjs:error', {
        message: this._('Invalid region coordinates'),
      })
      return false
    }
    const endpoint = objectTypeToEndpoint[objType]
    const url = `/api/${endpoint}/${objHandle}`
    let resp = await this.appState.apiGet(url)
    if ('error' in resp) {
      return false
    }
    const obj = {
      _class: endpointToObjectClass[endpoint],
      ...toWritableObject(resp.data),
    }
    obj.media_list = addMediaRegion(
      obj.media_list || [],
      mediaHandle,
      normalizedRect
    )
    resp = await this.appState.apiPut(url, obj, {dbChanged: fireChanged})
    if ('error' in resp) {
      return false
    }
    if (reload) {
      this._updateData(false)
    }
    return true
  }

  // Reloads even if saving fails, so that the media object shows the
  // regions as they are stored
  async updateMediaRef(objHandle, objType, mediaHandle, oldRect, rect) {
    const normalizedRect = normalizeRect(rect)
    if (!normalizedRect) {
      fireEvent(this, 'grampsjs:error', {
        message: this._('Invalid region coordinates'),
      })
      this._updateData(false)
      return
    }
    const url = `/api/${objectTypeToEndpoint[objType]}/${objHandle}`
    const resp = await this.appState.apiGet(url)
    if (!('error' in resp)) {
      const obj = toWritableObject(resp.data)
      obj.media_list = replaceMediaRegion(
        obj.media_list,
        mediaHandle,
        oldRect,
        normalizedRect
      )
      await this.appState.apiPut(url, obj)
    }
    this._updateData(false)
  }

  async delMediaRef(
    objHandle,
    objType,
    mediaHandle,
    rect,
    reload = true,
    record
  ) {
    const url = `/api/${objectTypeToEndpoint[objType]}/${objHandle}`
    let resp = record ? {data: record} : await this.appState.apiGet(url)
    if ('error' in resp) return
    const obj = toWritableObject(resp.data)
    obj.media_list = removeMediaRegion(obj.media_list, mediaHandle, rect)
    resp = await this.appState.apiPut(url, obj, {
      refresh: () => this._updateData(false),
    })
    if ('error' in resp) {
      fireEvent(this, 'grampsjs:error', {message: resp.error})
      return
    }
    if (reload) {
      this._updateData(false)
    }
  }

  async _handleUploadFile(e) {
    if (this._fileSavePending) return
    const {record, data: selectedFile} = e.detail
    if (this._fileRefreshHandle === record.handle) return
    const url = `/api/media/${record.handle}`
    const query = new URLSearchParams()
    if (record.record_version !== undefined)
      query.set('record_version', record.record_version)
    const file = fileWithMimeType(selectedFile)
    this._fileSavePending = true
    try {
      const data = await this.appState.apiPut(
        `${url}/file${query.size ? `?${query}` : ''}`,
        file,
        {
          isJson: false,
          draft: record,
          refresh: () => this._updateData(false),
        }
      )
      if ('data' in data) {
        this.error = false
      } else if ('error' in data) {
        fireEvent(this, 'grampsjs:error', {message: data.error})
      }
      if (this._data?.handle === record.handle) {
        this._fileRefreshHandle = record.handle
        await this._updateData(false, record.handle)
      }
    } finally {
      this._fileSavePending = false
    }
  }

  _handleObjectLoaded(record) {
    if (record.handle !== this._fileRefreshHandle) return
    this._fileRefreshHandle = undefined
    this._reloadImage()
  }

  _reloadImage() {
    this.renderRoot
      .querySelectorAll(`grampsjs-media-object`)
      .forEach(obj => obj.reloadImage())
  }
}

window.customElements.define('grampsjs-view-media', GrampsjsViewMedia)
