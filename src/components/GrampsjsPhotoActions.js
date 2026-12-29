import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {companionRequest} from '../companionApi.js'
import {companionStyles, photoError, photoResult} from '../companionDisplay.js'
import {photoLink} from '../reviewCard.js'
import {fireEvent} from '../util.js'
import {checkImageReading, getThumbnailUrl} from '../api.js'
import './GrampsjsCompanionPhotoReport.js'

const removals = {
  take_back: ['Take back my photo', 'You’ll remove your links to this photo.'],
  take_down: [
    'Please take this picture of me down',
    'You’ll take this photo down now. An admin will review it.',
  ],
  remove: [
    'Remove this photo',
    'You’ll remove this photo from the site. An admin can restore it later.',
  ],
}
const decisions = {
  agree: 'Yes',
  accept: 'Yes',
  close: 'Not this person',
  take_back_agreement: 'Take back my agreement',
  restore: 'Restore',
  keep: 'Keep it down',
}

export class GrampsjsPhotoActions extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      handle: {type: String},
      item: {attribute: false},
      suggestion: {attribute: false},
      person: {type: String},
      compact: {type: Boolean},
      hideNotice: {type: Boolean},
      news: {type: Boolean},
      recent: {attribute: false},
      _media: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _confirm: {state: true},
      _answered: {state: true},
      _description: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
          min-width: 0;
        }
        .controls {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
        }
        p {
          margin-block: 8px;
        }
        img {
          display: block;
          max-width: 100%;
          width: 240px;
          height: 160px;
          object-fit: contain;
        }
        dialog {
          width: min(24rem, 90vw);
          box-sizing: border-box;
          max-height: 90dvh;
          overflow: auto;
          overflow-wrap: anywhere;
          color: var(--md-sys-color-on-surface);
          background: var(--md-sys-color-surface);
          border: 0;
          border-radius: 12px;
          padding: 20px;
        }
        dialog::backdrop {
          background: rgb(0 0 0 / 45%);
        }
        md-outlined-button,
        md-text-button {
          height: auto;
          text-wrap: wrap;
          text-align: center;
        }
      `,
    ]
  }

  willUpdate(changed) {
    const {auth, permissions} = this.appState
    const session = permissions?.canViewPrivate && (auth?.session ?? auth)
    if (
      session !== this._session ||
      changed.has('handle') ||
      changed.has('recent') ||
      changed.has('item') ||
      changed.has('suggestion')
    ) {
      const sameItem = this.item && changed.get('item')?.id === this.item.id
      if (!this._conflict || !sameItem || session !== this._session)
        this._error = ''
      this._session = session
      this.renderRoot?.querySelector('dialog')?.close()
      this._media = this.recent
        ? {
            photo: this.recent,
            actions: this.recent.actions,
            handle: this.recent.handle,
          }
        : null
      this._answered = false
      this._confirm = null
      this._busy = false
      this._request = null
      this._key = null
      this._description = ''
      if (this.item?.type === 'photo_down' && !this.item.photo)
        this._loadDescription(this.item)
      if (this.handle && !this.item && !this.suggestion && !this.recent)
        this._load()
    } else if (
      this.handle &&
      !this.item &&
      !this.suggestion &&
      !this.recent &&
      changed.has('appState') &&
      changed.get('appState')?.hiddenPhotos !== this.appState.hiddenPhotos
    )
      this._load()
  }

  async _loadDescription(item) {
    const {apiGet, permissions} = this.appState
    if (!item.handle || !apiGet || !permissions?.canViewPrivate) return
    try {
      const result = await apiGet(
        `/api/media/${encodeURIComponent(item.handle)}`,
        {background: true}
      )
      if (this.item === item) this._description = result?.data?.desc
    } catch {
      // The saved preview and the objections are enough to review the case.
    }
  }

  async _load() {
    const {auth, permissions} = this.appState
    if (!auth || !permissions?.canViewPrivate) return
    const request = {}
    this._request = request
    const media = await companionRequest(
      auth,
      `/photos/media/${encodeURIComponent(this.handle)}`,
      {signal: AbortSignal.timeout(10000)}
    ).catch(() => null)
    if (this._request !== request) return
    if (!media && this._media) return
    this._media = media
    fireEvent(this, 'photo:loaded', {handle: this.handle, media})
  }

  get _photo() {
    return this.item?.photo ?? this.suggestion ?? this._media?.photo
  }

  get _link() {
    return this.item
      ? photoLink(this.item)
      : this.suggestion?.people?.find(link => link.handle === this.person)
  }

  get _down() {
    return this._media?.down ?? this.item?.down
  }

  _button(action, label, handler) {
    return html`<md-outlined-button
      data-action=${action}
      ?disabled=${this._busy}
      @click=${handler}
      >${this._(label)}</md-outlined-button
    >`
  }

  _review() {
    const photo = this._photo
    const author = photo?.author?.display_name?.trim()
    const description = photo?.description?.trim()
    const link = this._link
    const down = this._down
    const actions = down
      ? this._media?.actions ?? this.item?.actions ?? photo?.actions
      : link?.actions
    const canRestore = down?.version != null && actions?.includes('restore')
    const choices = down
      ? canRestore
        ? ['keep', 'restore']
        : []
      : (this.suggestion
          ? ['agree', 'take_back_agreement']
          : ['accept', 'close', 'agree', 'take_back_agreement']
        ).filter(action => actions?.includes(action))
    return html` ${down
        ? html`
            ${down.preview
              ? html`<img src=${down.preview} alt=${this._('Photo')} />`
              : nothing}
            ${this._description ? html`<p>${this._description}</p>` : nothing}
            ${down.objections?.map(
              person => html`<p>
                  ${this._('Taken down by %s', person.display_name)}
                </p>
                ${person.note ? html`<p>${person.note}</p>` : nothing}`
            )}
          `
        : html`
            ${photo?.handle
              ? html`<img
                  alt=${this._('Photo')}
                  @error=${() => checkImageReading(this.appState)}
                  src=${getThumbnailUrl(
                    photo.handle,
                    300,
                    false,
                    photo.checksum
                  )}
                />`
              : nothing}
            ${this.suggestion && link
              ? html`<p>${this._('Is this a photo of %s?', link.name)}</p>`
              : nothing}
            ${author ? html`<p>${this._('Added by %s', author)}</p>` : nothing}
            ${description ? html`<p>${description}</p>` : nothing}
          `}
      <div class="controls">
        ${choices.map(action =>
          this._button(action, decisions[action], () => this._act(action))
        )}
        ${this.suggestion && choices.includes('agree')
          ? this._button('unsure', "I'm not sure", () => {
              this._answered = true
            })
          : nothing}
      </div>`
  }

  _removal(action) {
    this._confirm = action
    this._error = ''
    this.renderRoot.querySelector('dialog').showModal()
  }

  _cancel() {
    this.renderRoot.querySelector('dialog').close()
    this._confirm = null
  }

  async _act(action) {
    if (this._busy) return
    const photo = this._photo
    const link = this._link
    const restoring = action === 'restore' || action === 'keep'
    const handle = encodeURIComponent(
      this._media?.handle ?? this.item?.handle ?? this.handle ?? photo?.handle
    )
    let path = `/photos/media/${handle}/removal`
    let body = {action}
    if (link && !this._down) {
      body = {link_id: link.link_id ?? undefined}
      path = `/photos/${photo.id}/people/${encodeURIComponent(
        link.handle
      )}/${action.replaceAll('_', '-')}`
    } else if (restoring) {
      path = `/photos/media/${handle}/restore`
      body = {version: this._down.version}
      if (action === 'keep') body.kept_down = true
    }
    const key = JSON.stringify([path, body, action])
    if (this._key?.request !== key)
      this._key = {request: key, id: crypto.randomUUID()}
    const attempt = this._key
    this._busy = true
    this._error = ''
    try {
      const result = await companionRequest(this.appState.auth, path, {
        method: 'POST',
        body,
        idempotencyKey: attempt.id,
      })
      if (attempt !== this._key) return
      this._key = null
      this._request = null
      if (this._confirm) this._cancel()
      if (this.handle) this._media = result
      const state = result?.people?.find(
        person => person.link_id === link?.link_id
      )?.state
      const restoreMessage = restoring && result?.message
      const message =
        restoreMessage ||
        (state && state !== 'closed'
          ? photoResult(state, this._.bind(this))
          : this._('Done'))
      this._answered =
        this.handle && result?.down && !restoreMessage ? false : message
      fireEvent(this, 'photo:answered', {message})
      if (this.handle)
        fireEvent(this, 'photo:loaded', {handle: this.handle, media: result})
      fireEvent(window, 'db:changed')
    } catch (error) {
      if (attempt !== this._key) return
      this._conflict = error.code === 'conflict'
      this._error = photoError(error.code, this._.bind(this))
      if (this._conflict && error.message) this._error = this._(error.message)
      if (this._conflict || error.code === 'case_changed') {
        if (!this._conflict && error.down)
          this._media = {
            ...this.item,
            handle: error.handle ?? this.item?.handle ?? this.handle,
            down: error.down,
          }
        else if (this.handle) this._load()
        else fireEvent(this, 'photo:changed')
      }
    } finally {
      if (!this._key || attempt === this._key) this._busy = false
    }
  }

  render() {
    if (!this.appState.permissions?.canViewPrivate) return nothing
    if (this._answered && this.suggestion)
      return html`<p role="status">
        ${this._answered === true ? this._('Done') : this._answered}
      </p>`
    if (this.item || this.suggestion)
      return html`${this._review()}
      ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}`
    if (!this._media)
      return this.handle &&
        !this.compact &&
        !this.news &&
        !this.appState.hiddenPhotos?.handles.includes(this.handle)
        ? html` <grampsjs-companion-photo-report
            .appState=${this.appState}
            .media=${[{handle: this.handle, mime: 'image/jpeg'}]}
          ></grampsjs-companion-photo-report>`
        : nothing
    const {actions, down} = this._media
    const available = Object.keys(removals).filter(
      action => actions?.includes(action) && (!this.news || action === 'remove')
    )
    const label = this.news ? 'Remove' : removals[this._confirm]?.[0]
    const controls = html` <div class="controls">
      ${available.map(action =>
        this._button(action, this.news ? 'Remove' : removals[action][0], () =>
          this._removal(action)
        )
      )}
      ${!this.news && actions?.includes('report') && !down
        ? html` <grampsjs-companion-photo-report
            data-action="report"
            .appState=${this.appState}
            .media=${[{handle: this.handle, mime: 'image/jpeg'}]}
          ></grampsjs-companion-photo-report>`
        : nothing}
    </div>`
    return html` ${this._answered
        ? html`<p role="status">${this._answered}</p>`
        : nothing}
      ${down && !this.compact && !this.hideNotice
        ? html`<p>${this._('This photo has been taken down.')}</p>`
        : nothing}
      ${this.compact && (available.length || actions?.includes('report'))
        ? this._button('actions', 'Photo actions', () => {
            this._confirm = 'actions'
            this.renderRoot.querySelector('dialog').showModal()
          })
        : this.compact
        ? nothing
        : controls}
      ${down?.version != null && !this.compact ? this._review() : nothing}
      ${this._error && !this._confirm
        ? html`<p role="alert">${this._error}</p>`
        : nothing}
      <dialog
        aria-label=${this._(label ?? 'Photo actions')}
        @cancel=${this._cancel}
        @keydown=${event => event.stopPropagation()}
      >
        ${this._confirm === 'actions'
          ? controls
          : this._confirm
          ? html` <p>${this._(removals[this._confirm][1])}</p>
              <md-outlined-button
                data-confirm
                ?disabled=${this._busy}
                @click=${() => this._act(this._confirm)}
              >
                ${this._(label)}
              </md-outlined-button>`
          : nothing}
        ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}
        <md-text-button @click=${this._cancel}
          >${this._('Cancel')}</md-text-button
        >
      </dialog>`
  }
}

customElements.define('grampsjs-photo-actions', GrampsjsPhotoActions)
