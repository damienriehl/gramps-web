import {css, html, LitElement, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import {live} from 'lit/directives/live.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/textfield/outlined-text-field.js'
import {companionRequest, uploadPhoto} from '../companionApi.js'
import {companionStyles, photoError, photoResult} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import './GrampsjsFormSelectObject.js'
import './GrampsjsPhotoActions.js'

export class GrampsjsAddPhotos extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      person: {type: String},
      _options: {state: true},
      _suggestions: {state: true},
      _rows: {state: true},
      _busy: {state: true},
      _announcement: {state: true},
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
        md-outlined-text-field {
          width: 100%;
          min-width: 0;
        }
        [role='status'] {
          position: absolute;
          clip-path: inset(50%);
          width: 1px;
          height: 1px;
          overflow: hidden;
        }
        md-outlined-button,
        md-filled-button,
        md-text-button {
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
    this._suggestions = []
    this._refresh = () => this._load()
    this._warn = event => {
      if (!this._busy) return
      event.preventDefault()
      event.returnValue = true
    }
    this._leave = event => {
      if (
        !this._busy ||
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
      this._reset()
      this.renderRoot.querySelector('#add')?.focus()
    }
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('db:changed', this._refresh)
    window.addEventListener('beforeunload', this._warn)
    window.addEventListener('click', this._leave, true)
    window.addEventListener('popstate', this._onBack, true)
  }

  disconnectedCallback() {
    window.removeEventListener('db:changed', this._refresh)
    window.removeEventListener('beforeunload', this._warn)
    window.removeEventListener('click', this._leave, true)
    window.removeEventListener('popstate', this._onBack, true)
    this._reset()
    super.disconnectedCallback()
  }

  willUpdate() {
    const session = this.appState.auth?.session ?? this.appState.auth
    if (session !== this._session || this.person !== this._person) {
      this._reset()
      this._session = session
      this._person = this.person
      this._options = undefined
      this._suggestions = []
      this._load()
    }
  }

  async _load() {
    const {auth, permissions} = this.appState
    if (!auth || !permissions?.canViewPrivate || !this.person) return
    this._request?.abort()
    const request = new AbortController()
    this._request = request
    const person = encodeURIComponent(this.person)
    const options = await companionRequest(
      auth,
      `/photos/options?person=${person}`,
      {signal: request.signal}
    ).catch(() => null)
    if (request !== this._request) return
    this._options = options
    if (!options || typeof options.enabled !== 'boolean') return
    const result = await companionRequest(
      auth,
      `/photos?person=${person}&state=suggested`,
      {signal: request.signal}
    ).catch(() => null)
    if (request === this._request) this._suggestions = result?.photos ?? []
  }

  _reset() {
    if (this._hasChanges) this._changed()
    if (this._sheetId && window.history.state?.photoSheet === this._sheetId) {
      const {photoSheet, ...state} = window.history.state
      window.history.replaceState(state, '')
    }
    this._sheetId = null
    if (
      !this.isConnected ||
      this.person !== this._person ||
      (this.appState.auth?.session ?? this.appState.auth) !== this._session
    ) {
      this._request?.abort()
      this._request = null
    }
    this._transfer?.abort()
    this._transfer = null
    this._busy = false
    this._rows.forEach(row => URL.revokeObjectURL(row.url))
    this._rows = []
    this._announcement = []
    this.renderRoot?.querySelector('dialog')?.close()
  }

  _confirmLeave() {
    return (
      !this._busy || window.confirm(this._('Stop sending photos and leave?'))
    )
  }

  _close(event) {
    event.preventDefault()
    if (!this._confirmLeave()) return
    const onTop =
      this._sheetId && window.history.state?.photoSheet === this._sheetId
    this._reset()
    if (onTop) window.history.back()
    this.renderRoot.querySelector('#add')?.focus()
  }

  _open() {
    const dialog = this.renderRoot.querySelector('dialog')
    dialog.showModal()
    this._sheetId = crypto.randomUUID()
    window.history.pushState(
      {...window.history.state, photoSheet: this._sheetId},
      ''
    )
    this.renderRoot.querySelector('#choose').focus()
  }

  _choose(files) {
    const rows = Array.from(files, file => ({
      file,
      id: crypto.randomUUID(),
      url: URL.createObjectURL(file),
      person: this.person,
      pending: true,
      writes: new Map(),
    }))
    this._rows = [...this._rows, ...rows]
    this._send()
  }

  async _send() {
    if (this._busy) return
    this._busy = true
    const controller = this._transfer ?? new AbortController()
    this._transfer = controller
    const {auth} = this.appState
    while (this._rows.some(row => row.pending)) {
      const row = this._rows.find(entry => entry.pending)
      row.pending = false
      row.sending = true
      row.error = null
      this.requestUpdate()
      try {
        // eslint-disable-next-line no-await-in-loop
        const photo = await uploadPhoto(
          auth,
          row.person,
          row.file,
          row.id,
          controller.signal
        )
        if (controller.signal.aborted) return
        row.photo = photo
        row.date = photo.date ?? ''
        row.place = photo.place ?? ''
        row.description = photo.description ?? ''
        const link = photo.people?.find(person => person.handle === row.person)
        row.result = photoResult(link?.state ?? photo.state, this._.bind(this))
        this._hasChanges = true
      } catch (error) {
        if (controller.signal.aborted) return
        row.error = photoError(error.code, this._.bind(this))
      }
      row.sending = false
      row.announcement = `${row.file.name}. ${row.result ?? row.error}`
      this._announcement = [...this._announcement, row.announcement]
      this.requestUpdate()
      // Let each result reach the live region before the next one.
      // eslint-disable-next-line no-await-in-loop
      await this.updateComplete
    }
    this._busy = false
    if (this._hasChanges) this._changed()
  }

  _changed() {
    this._hasChanges = false
    fireEvent(this, 'photo:updated')
    fireEvent(window, 'db:changed')
  }

  async _write(row, path, body, method = 'POST') {
    if (row.saving) return
    row.saving = true
    row.detailError = ''
    const key = JSON.stringify([method, path, body])
    if (!row.writes.has(key)) row.writes.set(key, crypto.randomUUID())
    this.requestUpdate()
    try {
      const photo = await companionRequest(
        this.appState.auth,
        `/photos/${row.photo.id}${path}`,
        {
          method,
          body,
          idempotencyKey: row.writes.get(key),
          signal: this._transfer.signal,
        }
      )
      row.writes.delete(key)
      row.photo = photo
      this._changed()
    } catch (error) {
      row.detailError = photoError(error.code, this._.bind(this))
    } finally {
      row.saving = false
      this.requestUpdate()
    }
  }

  _details(row) {
    const {photo} = row
    const link = photo.people.find(person => person.handle === row.person)
    const editable = photo.actions.includes('edit')
    const field = (name, label, max) => html`<md-outlined-text-field
      label=${this._(label)}
      maxlength=${max}
      .value=${live(row[name])}
      ?disabled=${row.saving}
      @input=${event => {
        row[name] = event.target.value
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
            ${person.actions.includes('unlink')
              ? html`<md-text-button
                  type="button"
                  ?disabled=${row.saving}
                  @click=${() =>
                    this._write(
                      row,
                      '/people/' + encodeURIComponent(person.handle),
                      undefined,
                      'DELETE'
                    )}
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
      ${link?.actions?.includes('make_main') &&
      !link.main &&
      this._options?.can_choose_main
        ? html` <md-outlined-button
            type="button"
            ?disabled=${row.saving}
            @click=${() => this._write(row, '/main', {person: row.person})}
            >${this._('Use as main picture')}</md-outlined-button
          >`
        : nothing}
      ${row.detailError
        ? html`<p role="alert">${row.detailError}</p>`
        : nothing}
    </form>`
  }

  _tile(row) {
    return html`<article>
      <div class="summary">
        ${row.unreadable
          ? html`<span class="tile"></span>`
          : html` <img
              src=${row.url}
              alt=""
              @error=${() => {
                row.unreadable = true
                this.requestUpdate()
              }}
            />`}
        <div>
          <strong>${row.file.name}</strong>
          ${row.sending
            ? html`<progress aria-label=${row.file.name}></progress>`
            : nothing}
          <p>${row.result ?? row.error ?? this._('Waiting to send')}</p>
          ${row.error
            ? html`<md-text-button
                data-retry
                ?disabled=${this._busy}
                @click=${() => {
                  row.pending = true
                  this._send()
                }}
                >${this._('Try again')}</md-text-button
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
      ${options?.enabled && options.can_add
        ? html`<md-outlined-button id="add" @click=${this._open}
            >${label}</md-outlined-button
          >`
        : options?.enabled && options.reason
        ? html`<p>${photoError(options.reason, this._.bind(this))}</p>`
        : nothing}
      <dialog aria-labelledby="title" @cancel=${this._close}>
        <header>
          <h3 id="title">${label}</h3>
          <md-filled-button id="done" @click=${this._close}
            >${this._('Done')}</md-filled-button
          >
        </header>
        <main>
          <div class="controls">${picker(false)}${picker(true)}</div>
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
