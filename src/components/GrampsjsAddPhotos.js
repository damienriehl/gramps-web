import {css, html, LitElement, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import {live} from 'lit/directives/live.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/textfield/outlined-text-field.js'
import {getMediaUrl, getThumbnailUrl} from '../api.js'
import {
  companionRequest,
  photosUnsupported,
  uploadPhoto,
} from '../companionApi.js'
import {
  isPhotoCropConflict,
  mainPhotoBody,
  mainPhotoMatches,
  photoCropAction,
} from '../photoCrop.js'
import {
  photoReceiptKey,
  photoReceipts,
  readPhotoReceipts,
  savePhotoReceipts,
} from '../photoReceipts.js'
import {companionStyles, photoError, photoResult} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import './GrampsjsFormSelectObject.js'
import './GrampsjsPhotoActions.js'
import './GrampsjsPhotoCrop.js'

const uploadPhotoLink = (photo, person) =>
  photo.people.find(link => link.handle === person && photoCropAction(link)) ??
  photo.people.find(link => link.handle === person)

export class GrampsjsAddPhotos extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      person: {type: String},
      grampsId: {type: String},
      personName: {type: String},
      _options: {state: true},
      _suggestions: {state: true},
      _rows: {state: true},
      _choosing: {state: true},
      _busy: {state: true},
      _announcement: {state: true},
      _interrupted: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
          margin-block: 12px;
        }
        dialog {
          box-sizing: border-box;
          width: min(100%, 32rem);
          max-width: 100%;
          max-height: 92dvh;
          margin: auto auto 0;
          padding: 0;
          border: 0;
          border-radius: 16px 16px 0 0;
          color: var(--md-sys-color-on-surface);
          background: var(--md-sys-color-surface);
        }
        dialog::backdrop {
          background: rgb(0 0 0 / 45%);
        }
        header,
        .controls,
        .summary {
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
          align-items: center;
        }
        header {
          position: sticky;
          top: 0;
          z-index: 1;
          background: var(--md-sys-color-surface);
          padding: 12px 16px;
          justify-content: space-between;
        }
        h3,
        p {
          margin: 0;
        }
        h3 {
          font-size: 1.125em;
        }
        main {
          padding: 4px 16px max(16px, env(safe-area-inset-bottom));
        }
        article,
        section {
          margin-top: 16px;
          padding: 12px;
          border: 1px solid var(--companion-border);
          border-radius: 10px;
          background: var(--companion-surface);
        }
        .summary {
          align-items: flex-start;
        }
        .summary div {
          flex: 1 1 8rem;
          min-width: 0;
        }
        img,
        .tile {
          width: 72px;
          height: 72px;
          object-fit: cover;
          border-radius: 6px;
        }
        .tile {
          background: var(--companion-border);
        }
        progress {
          width: 100%;
          accent-color: var(--companion-accent);
        }
        form {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 12px;
          margin-top: 12px;
        }
        form .controls > span {
          min-width: 0;
        }
        md-outlined-text-field {
          width: 100%;
          min-width: 0;
        }
        dialog [role='status'] {
          position: absolute;
          clip-path: inset(50%);
          width: 1px;
          height: 1px;
          overflow: hidden;
        }
        md-outlined-button,
        md-filled-button,
        md-text-button {
          max-width: 100%;
          height: auto;
          text-wrap: wrap;
          text-align: center;
        }
        grampsjs-photo-actions {
          margin-top: 12px;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._rows = []
    this._choosing = 0
    this._suggestions = []
    this._deferred = []
    this._resume = () => {
      if (document.hidden || !this._sheetId) return
      this._announcement = [...this._announcement, ...this._deferred]
      this._deferred = []
      if (this._rows.some(row => row.pending)) this._send()
    }
    this._refresh = () => this._load()
    this._resumeReading = ({detail}) => {
      if (detail.auth === this.appState.auth) this._retryOptions()
    }
    this._reopen = event => {
      if (event.persisted) this._retryOptions()
    }
    this._stopLoading = () => {
      this._session?.signal?.removeEventListener('abort', this._stopLoading)
      clearTimeout(this._loadTimer)
      this._loadTimer = undefined
      this._request?.abort()
      this._request = null
    }
    this._warn = event => {
      if (!this._unfinished) return
      event.preventDefault()
      event.returnValue = true
    }
    this._leave = event => {
      if (
        !this._unfinished ||
        !event.composedPath().some(node => node.tagName === 'A')
      )
        return
      if (!this._confirmLeave()) event.preventDefault()
    }
    this._onBack = event => {
      if (!this.renderRoot.querySelector('dialog')?.open) return
      if (event.state?.photoSheet === this._sheetId) return
      if (!this._confirmLeave()) {
        window.history.pushState(
          {...window.history.state, photoSheet: this._sheetId},
          ''
        )
        event.stopImmediatePropagation()
        return
      }
      this._finish()
      event.stopImmediatePropagation()
    }
  }

  connectedCallback() {
    super.connectedCallback()
    this._session = null
    this.requestUpdate()
    window.addEventListener('db:changed', this._refresh)
    window.addEventListener('reading:resumed', this._resumeReading)
    window.addEventListener('pageshow', this._reopen)
    document.addEventListener('visibilitychange', this._resume)
    window.addEventListener('beforeunload', this._warn)
    window.addEventListener('click', this._leave, true)
    window.addEventListener('popstate', this._onBack, true)
  }

  disconnectedCallback() {
    window.removeEventListener('db:changed', this._refresh)
    window.removeEventListener('reading:resumed', this._resumeReading)
    window.removeEventListener('pageshow', this._reopen)
    document.removeEventListener('visibilitychange', this._resume)
    window.removeEventListener('beforeunload', this._warn)
    window.removeEventListener('click', this._leave, true)
    window.removeEventListener('popstate', this._onBack, true)
    this._stopLoading()
    this._reset()
    super.disconnectedCallback()
  }

  get _photoSession() {
    const {auth, permissions} = this.appState
    return permissions?.canViewPrivate && (auth?.session ?? auth)
  }

  willUpdate(changed) {
    if (!this.isConnected) return
    const {auth, hiddenPhotos, photoStatus} = this.appState
    const session = this._photoSession
    const previous = changed.get('appState')
    if (session !== this._session || this.person !== this._person) {
      this._stopLoading()
      this._reset()
      this._session = session
      session?.signal?.addEventListener('abort', this._stopLoading, {
        once: true,
      })
      this._person = this.person
      this._completed = []
      this._journal = session && photoReceiptKey(auth, this.person)
      const receipt = readPhotoReceipts(this._journal)
      this._interrupted = receipt.rows
      this._receiptName = receipt.name
      this._options = undefined
      this._optionsFailed = false
      this._retried = false
      this._suggestions = []
      this._load()
    } else if (
      previous &&
      (previous.hiddenPhotos !== hiddenPhotos ||
        (previous.photoStatus === 'pending' &&
          photoStatus !== 'pending' &&
          !this._request) ||
        (previous.photoStatus !== 'ready' &&
          photoStatus === 'ready' &&
          this._optionsFailed))
    )
      this._load()
  }

  _record() {
    savePhotoReceipts(
      this._journal,
      this.grampsId,
      this._rows,
      this._receiptName
    )
  }

  _retryOptions() {
    if (this._optionsFailed) this._load()
  }

  async _load(skipVisibility = false) {
    const {auth, photoStatus} = this.appState
    const session = this._photoSession
    if (
      !this.isConnected ||
      !this.person ||
      this.person !== this._person ||
      !session ||
      session !== this._session ||
      session.signal?.aborted
    )
      return
    if (photoStatus === 'pending' && !this._request && !skipVisibility) {
      this._loadTimer ??= setTimeout(() => this._load(true), 1000)
      return
    }
    clearTimeout(this._loadTimer)
    this._loadTimer = undefined
    this._request?.abort()
    const request = new AbortController()
    this._request = request
    this._optionsFailed = false
    const current = () =>
      this._request === request &&
      this.person === this._person &&
      this._photoSession === session
    const person = encodeURIComponent(this.person)
    let missing = false
    const options = await companionRequest(
      auth,
      `/photos/options?person=${person}`,
      {signal: request.signal}
    ).catch(error => {
      missing = error?.status === 404
      return null
    })
    if (!current()) return
    if (photosUnsupported(auth)) {
      this._options = null
      this._suggestions = []
      return
    }
    if (typeof options?.enabled !== 'boolean') {
      this._optionsFailed = true
      this._options ??= null
      if (!missing && !this._retried) {
        this._loadTimer = setTimeout(() => {
          this._retried = true
          this._retryOptions()
        }, 2000)
      }
      return
    }
    this._options = options
    this._retried = false
    const result = await companionRequest(
      auth,
      `/photos?person=${person}&state=suggested`,
      {signal: request.signal}
    ).catch(() => null)
    if (current() && Array.isArray(result?.photos))
      this._suggestions = result.photos.filter(photo =>
        Array.isArray(photo?.people)
      )
  }

  _reset() {
    this.renderRoot?.querySelector('grampsjs-photo-crop')?.dismiss()
    if (this._hasChanges) this._changed()
    if (this._sheetId && window.history.state?.photoSheet === this._sheetId) {
      const {photoSheet, ...state} = window.history.state
      window.history.replaceState(state, '')
    }
    this._sheetId = null
    this._transfer?.abort()
    this._transfer = null
    this._busy = false
    this._choosing = 0
    this._rows.forEach(row => {
      if (row.url) URL.revokeObjectURL(row.url)
      if (row.state && !this._completed.some(entry => entry.id === row.id)) {
        const {id, name, size, modified, state, digest} = row
        this._completed.push({id, name, size, modified, state, digest})
      }
    })
    this._rows = []
    this._announcement = []
    this._deferred = []
    this.renderRoot?.querySelector('dialog')?.close()
  }

  get _unfinished() {
    return (
      this._busy ||
      this._choosing > 0 ||
      this._rows.some(
        row =>
          row.pending ||
          row.error ||
          row.saving ||
          row.detailError ||
          row.dirty?.size
      )
    )
  }

  _confirmLeave() {
    return (
      !this._unfinished ||
      window.confirm(
        this._(
          this._busy
            ? 'Stop sending photos and leave?'
            : 'You have unsaved changes. Leave anyway?'
        )
      )
    )
  }

  _close(event) {
    event.preventDefault()
    if (!this._confirmLeave()) return
    const onTop =
      this._sheetId && window.history.state?.photoSheet === this._sheetId
    this._finish()
    if (onTop) window.history.back()
  }

  _finish() {
    const interrupted = this._unfinished ? photoReceipts(this._rows) : []
    this._reset()
    if (!interrupted.length) this._record()
    this._interrupted = interrupted
    this.updateComplete.then(() =>
      this.renderRoot.querySelector('#add, #reason')?.focus()
    )
  }

  _nativeClose() {
    if (this._sheetId && !this.renderRoot.querySelector('dialog').open)
      this._finish()
  }

  _open() {
    if (!this._interrupted.length) this._receiptName = undefined
    this._rows = this._interrupted
      .filter(row => row.id)
      .map(row => ({
        ...row,
        person: this.person,
        writes: new Map(),
        result: row.state ? photoResult(row.state, this._.bind(this)) : null,
        error: row.state ? null : this._retryMessage(row.uncertain),
      }))
    this._interrupted = []
    const dialog = this.renderRoot.querySelector('dialog')
    dialog.showModal()
    this._sheetId = crypto.randomUUID()
    window.history.pushState(
      {...window.history.state, photoSheet: this._sheetId},
      ''
    )
    this.renderRoot.querySelector('#choose').focus()
  }

  _retryMessage(uncertain) {
    return this._(
      uncertain
        ? 'Check whether your photo arrived.'
        : 'Choose this photo again.'
    )
  }

  async _choose(files) {
    const sheet = this._sheetId
    if (!sheet || !files.length) return
    this._choosing += 1
    for (const file of Array.from(files)) {
      let digest
      try {
        // eslint-disable-next-line no-await-in-loop
        const bytes = await crypto.subtle.digest(
          'SHA-256',
          await file.arrayBuffer()
        )
        digest = Array.from(new Uint8Array(bytes), byte =>
          byte.toString(16).padStart(2, '0')
        ).join('')
      } catch {
        // A file we cannot compare must never be mistaken for a previous one.
      }
      if (sheet !== this._sheetId) return
      const matches = row =>
        digest &&
        row.digest === digest &&
        row.name === file.name &&
        row.size === file.size &&
        row.modified === file.lastModified
      const existing = this._rows.find(matches)
      if (existing?.file || existing?.state) continue
      const completed = this._completed.find(matches)
      if (completed) {
        const result = photoResult(completed.state, this._.bind(this))
        this._rows = [...this._rows, {...completed, result}]
        this._announce(completed, result)
        continue
      }
      const row = existing ?? {
        id: crypto.randomUUID(),
        person: this.person,
        writes: new Map(),
        name: file.name,
        size: file.size,
        modified: file.lastModified,
        digest,
      }
      row.file = file
      row.url = URL.createObjectURL(file)
      row.pending = true
      if (!existing) this._rows = [...this._rows, row]
    }
    this._choosing -= 1
    this._receiptName ??= this.personName
    this._record()
    this._send()
  }

  _discard(row) {
    if (row.uncertain || row.sending || row.pending) return
    if (row.url) URL.revokeObjectURL(row.url)
    this._rows = this._rows.filter(entry => entry !== row)
    this._record()
    this._announce(row, this._('You skipped this photo.'))
    this.updateComplete.then(() =>
      this.renderRoot.querySelector('#choose')?.focus()
    )
  }

  async _send() {
    if (this._busy || document.hidden) return
    this._busy = true
    const controller = this._transfer ?? new AbortController()
    this._transfer = controller
    const {auth} = this.appState
    while (!document.hidden && this._rows.some(row => row.pending)) {
      const row = this._rows.find(entry => entry.pending)
      row.pending = false
      row.sending = true
      row.error = null
      const checkFirst = row.uncertain
      row.uncertain = true
      this._record()
      const slow = setTimeout(() => {
        row.slow = true
        this.requestUpdate()
      }, 20000)
      this.requestUpdate()
      try {
        // eslint-disable-next-line no-await-in-loop
        const photo = await uploadPhoto(
          auth,
          row.person,
          row.file,
          row.id,
          controller.signal,
          checkFirst
        )
        if (controller.signal.aborted) return
        row.photo = photo
        row.date = photo.date ?? ''
        row.place = photo.place ?? ''
        row.description = photo.description ?? ''
        const link = uploadPhotoLink(photo, row.person)
        row.state = link?.state ?? photo.state
        row.uncertain = false
        row.result = photoResult(row.state, this._.bind(this))
        this._hasChanges = true
      } catch (error) {
        if (controller.signal.aborted) return
        const {code, status} = error
        row.uncertain =
          !['send_again', 'review_limit', 'no_room', 'account_full'].includes(
            code
          ) &&
          (checkFirst || !code || status === 401)
        row.error =
          row.uncertain || code === 'send_again'
            ? this._retryMessage(row.uncertain)
            : photoError(code, this._.bind(this))
      } finally {
        clearTimeout(slow)
        row.slow = false
      }
      row.sending = false
      this._record()
      this._announce(row, row.result ?? row.error)
      // Let each result reach the live region before the next one.
      // eslint-disable-next-line no-await-in-loop
      await this.updateComplete
      if (controller.signal.aborted) return
    }
    this._busy = false
    if (this._hasChanges) this._changed()
  }

  _announce(row, message) {
    const text = `${row.name}. ${message}`
    if (document.hidden) this._deferred.push(text)
    else this._announcement = [...this._announcement, text]
    this.requestUpdate()
  }

  _changed() {
    this._hasChanges = false
    fireEvent(this, 'photo:updated')
    fireEvent(window, 'db:changed', {companionPhotoChanged: true})
  }

  async _write(row, path, body, method = 'POST', freshKey = false) {
    if (row.saving) return
    row.saving = true
    row.detailError = ''
    row.saved = ''
    const key = JSON.stringify([method, path, body])
    const {id} = row.photo
    const photoPath = `/photos/${id}`
    const signal = this._transfer.signal
    if (freshKey || !row.writes.has(key))
      row.writes.set(key, crypto.randomUUID())
    this.requestUpdate()
    try {
      const photo = await companionRequest(
        this.appState.auth,
        `${photoPath}${path}`,
        {
          method,
          body,
          idempotencyKey: row.writes.get(key),
          signal,
        }
      )
      if (signal.aborted || !this._rows.includes(row)) return
      if (
        !Array.isArray(photo?.people) ||
        !Array.isArray(photo.actions) ||
        (path === '/main' &&
          body.crop !== undefined &&
          !mainPhotoMatches(photo, id, body))
      )
        throw new Error()
      row.writes.delete(key)
      row.photo = photo
      if (method === 'PATCH')
        Object.keys(body).forEach(field => row.dirty?.delete(field))
      row.saved = this._(method === 'PATCH' ? 'Details saved' : 'Done')
      this._announce(row, row.saved)
      this._changed()
      return true
    } catch (error) {
      if (signal.aborted || !this._rows.includes(row)) return
      if (
        path === '/main' &&
        body.from_crop !== undefined &&
        isPhotoCropConflict(error)
      ) {
        row.writes.delete(key)
        throw error
      }
      row.detailError = photoError(error.code, this._.bind(this))
      if (
        method === 'DELETE' &&
        error.status === 409 &&
        error.code === 'conflict'
      ) {
        row.detailError = error.message || row.detailError
        row.writes.delete(key)
        this.requestUpdate()
        await this._reloadPhoto(row)
      }
    } finally {
      row.saving = false
      this.requestUpdate()
    }
  }

  async _reloadPhoto(row) {
    const previous = row.photo
    const {signal} = this._transfer
    const photo = await companionRequest(
      this.appState.auth,
      `/photos/${previous.id}`,
      {signal}
    ).catch(() => null)
    if (
      !signal.aborted &&
      this._rows.includes(row) &&
      row.photo === previous &&
      Array.isArray(photo?.people) &&
      Array.isArray(photo.actions)
    ) {
      row.photo = photo
      this.requestUpdate()
    }
  }

  _chooseMain(row, link) {
    const photo = row.photo
    if (!photoCropAction(link)) {
      this._write(row, '/main', mainPhotoBody(link))
      return
    }
    this.renderRoot.querySelector('grampsjs-photo-crop').open(
      {
        src: getMediaUrl(photo.handle),
        width: photo.width,
        height: photo.height,
        crop: link.crop,
      },
      async (crop, {fromCrop, freshKey}) => {
        if (!this._rows.includes(row) || row.photo !== photo)
          return this._('We could not save this photo.')
        const saved = await this._write(
          row,
          '/main',
          mainPhotoBody(link, crop, fromCrop),
          'POST',
          freshKey
        )
        return saved
          ? null
          : row.detailError || this._('We could not save this photo.')
      },
      () => {
        this._reloadPhoto(row)
        this._changed()
      }
    )
  }

  _details(row) {
    const {photo} = row
    const link = uploadPhotoLink(photo, row.person)
    const mainAction =
      photoCropAction(link) ||
      (link?.actions?.includes('make_main') &&
      !link.main &&
      this._options?.can_choose_main
        ? 'Use as main picture'
        : null)
    const editable = photo.actions.includes('edit')
    const field = (name, label, max) => html`<md-outlined-text-field
      label=${this._(label)}
      maxlength=${max}
      .value=${live(row[name])}
      ?disabled=${row.saving}
      @input=${event => {
        row[name] = event.target.value
        row.dirty ??= new Set()
        row.dirty.add(name)
        row.saved = ''
        this.requestUpdate()
      }}
    ></md-outlined-text-field>`
    return html`<form
      @submit=${event => {
        event.preventDefault()
        this._write(
          row,
          '',
          {
            date: row.date.trim() || null,
            place: row.place.trim(),
            description: row.description.trim(),
          },
          'PATCH'
        )
      }}
    >
      ${photo.actions.includes('add_person')
        ? html` <grampsjs-form-select-object
            objectType="person"
            .appState=${this.appState}
            .objects=${photo.people}
            .label=${this._('Who else is in this photo?')}
            ?disabled=${row.saving}
            @select-object:changed=${event => {
              const selected = event.detail.objects[0]
              if (!selected) return
              this._write(row, '/people', {
                person: selected.handle ?? selected.object.handle,
              })
            }}
          ></grampsjs-form-select-object>`
        : nothing}
      ${photo.people
        .filter(person => person.handle !== row.person)
        .map(
          person => html` <div class="controls">
            <span
              >${person.name} ${person.years} ·
              ${photoResult(person.state, this._.bind(this))}</span
            >
            ${person.actions.includes('unlink') &&
            Number.isInteger(person.revision)
              ? html`<md-text-button
                  type="button"
                  ?disabled=${row.saving}
                  @click=${() => {
                    let path = `/people/${encodeURIComponent(
                      person.handle
                    )}?revision=${person.revision}`
                    if (person.link_id != null)
                      path += `&link_id=${encodeURIComponent(person.link_id)}`
                    this._write(row, path, undefined, 'DELETE')
                  }}
                  >${this._('Remove')}</md-text-button
                >`
              : nothing}
          </div>`
        )}
      ${editable
        ? html`
            ${field('date', 'When', 16)}
            ${photo.camera_date && photo.camera_date !== photo.date
              ? html` <md-text-button
                  type="button"
                  data-camera
                  ?disabled=${row.saving}
                  @click=${() => {
                    row.date = photo.camera_date
                    this._write(row, '', {date: row.date}, 'PATCH')
                  }}
                  >${this._(
                    'Use the camera date %s',
                    photo.camera_date
                  )}</md-text-button
                >`
              : nothing}
            ${field('place', 'Where', 120)}
            ${field('description', 'Description', 300)}
            <md-outlined-button type="submit" ?disabled=${row.saving}
              >${this._('Save details')}</md-outlined-button
            >
          `
        : nothing}
      ${mainAction
        ? html` <md-outlined-button
            type="button"
            ?disabled=${row.saving}
            @click=${() => this._chooseMain(row, link)}
            >${this._(mainAction)}</md-outlined-button
          >`
        : nothing}
      ${row.detailError
        ? html`<p role="alert">${row.detailError}</p>`
        : row.saved
        ? html`<p>${row.saved}</p>`
        : nothing}
    </form>`
  }

  _tile(row) {
    return html`<article>
      <div class="summary">
        ${row.url
          ? html`<img
              src=${row.url}
              alt=""
              @error=${() => {
                if (row.url) URL.revokeObjectURL(row.url)
                row.url = null
                this.requestUpdate()
              }}
            />`
          : row.photo?.handle && !row.thumbnailFailed
          ? html`<img
              src=${getThumbnailUrl(
                row.photo.handle,
                100,
                false,
                row.photo.checksum
              )}
              alt=""
              @error=${() => {
                row.thumbnailFailed = true
                this.requestUpdate()
              }}
            />`
          : html`<span class="tile"></span>`}
        <div>
          <strong>${row.name}</strong>
          ${row.sending
            ? html`<progress aria-label=${row.name}></progress>`
            : nothing}
          <p>
            ${row.result ??
            row.error ??
            this._(
              row.slow
                ? 'Large photos can take a few minutes.'
                : row.sending
                ? 'Sending'
                : 'Waiting to send'
            )}
          </p>
          ${row.error && (row.file || row.uncertain)
            ? html`<md-text-button
                data-retry
                ?disabled=${this._busy}
                @click=${() => {
                  if (this._busy || !row.error) return
                  row.pending = true
                  this._send()
                }}
                >${this._('Try again')}</md-text-button
              >`
            : nothing}
          ${row.error && !row.uncertain
            ? html`<md-text-button
                data-discard
                @click=${() => this._discard(row)}
                >${this._('Skip this photo')}</md-text-button
              >`
            : nothing}
        </div>
      </div>
      ${row.photo ? this._details(row) : nothing}
    </article>`
  }

  render() {
    const options = this._options
    const label = this._(options?.own_page ? 'Add my picture' : 'Add a photo')
    const picker = camera => html` <input
        hidden
        type="file"
        id=${camera ? 'camera' : 'files'}
        accept="image/*,.heic,.heif"
        ?multiple=${!camera}
        ?capture=${camera}
        @change=${event => {
          this._choose(event.target.files)
          event.target.value = ''
        }}
      />
      <md-outlined-button
        id=${camera ? 'take' : 'choose'}
        @click=${() =>
          this.renderRoot.querySelector(camera ? '#camera' : '#files').click()}
      >
        ${this._(camera ? 'Take a photo' : 'Choose photos')}
      </md-outlined-button>`
    return html`
      ${this._interrupted.length
        ? html`<p id="interrupted" role="status">
            ${this._('Check your photos. Some may still need to be sent.')}
          </p>`
        : nothing}
      ${(options?.enabled && options.can_add) ||
      this._interrupted.some(row => row.id)
        ? html`<md-outlined-button id="add" @click=${this._open}
            >${label}</md-outlined-button
          >`
        : options?.enabled && options.reason
        ? html`<p id="reason" tabindex="-1">
            ${photoError(options.reason, this._.bind(this))}
          </p>`
        : nothing}
      <dialog
        aria-labelledby="title"
        @cancel=${this._close}
        @close=${this._nativeClose}
      >
        <header>
          <h3 id="title">${label}</h3>
          <md-filled-button id="done" @click=${this._close}
            >${this._('Done')}</md-filled-button
          >
        </header>
        <main>
          <div class="controls">${picker(false)}${picker(true)}</div>
          ${this._choosing
            ? html`<p>${this._('Waiting to send')}</p>`
            : nothing}
          <div role="status" aria-atomic="false" aria-relevant="additions">
            ${this._announcement}
          </div>
          ${repeat(
            this._rows,
            row => row.id,
            row => this._tile(row)
          )}
        </main>
      </dialog>
      <grampsjs-photo-crop .appState=${this.appState}></grampsjs-photo-crop>
      ${this._suggestions.length
        ? html`<section>
            <h3>${this._('Suggested photos')}</h3>
            ${this._suggestions.map(
              photo => html`<grampsjs-photo-actions
                .appState=${this.appState}
                .suggestion=${photo}
                .person=${this.person}
                @photo:answered=${() => fireEvent(this, 'photo:updated')}
              ></grampsjs-photo-actions>`
            )}
          </section>`
        : nothing}
    `
  }
}

customElements.define('grampsjs-add-photos', GrampsjsAddPhotos)
