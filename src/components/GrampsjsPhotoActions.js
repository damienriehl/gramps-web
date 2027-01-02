import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {companionRequest} from '../companionApi.js'
import {
  companionStyles,
  focusCompanionMessage,
  photoError,
  photoResult,
} from '../companionDisplay.js'
import {namesakeName, photoLink, photoReview} from '../reviewCard.js'
import {fireEvent} from '../util.js'
import {checkImageReading, getMediaUrl, getThumbnailUrl} from '../api.js'
import {
  isPhotoCropConflict,
  mainPhotoBody,
  mainPhotoMatches,
  photoCropAction,
} from '../photoCrop.js'
import './GrampsjsCompanionPhotoReport.js'
import './GrampsjsPersonPicker.js'
import './GrampsjsPhotoCrop.js'

const removals = {
  take_back: ['Take back my photo', 'You’ll remove your links to this photo.'],
  take_down: [
    'Please take this picture of me down',
    'An admin will review your request. The photo may be taken down right away.',
  ],
  remove: [
    'Remove this photo',
    'You’ll remove this photo from the site. An admin can restore it later.',
  ],
}
const takeDownRequest = [
  'Ask an admin to take this down',
  'An admin will look at your request. The photo stays up until then.',
]
const decisions = {
  agree: 'Yes',
  accept: 'Yes',
  close: 'Not this person',
  take_back_agreement: 'Take back my agreement',
  restore: 'Restore',
  keep: 'Keep it down',
  move: 'Move to another person',
}

export class GrampsjsPhotoActions extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      handle: {type: String},
      item: {attribute: false},
      suggestion: {attribute: false},
      person: {type: String},
      portraitOnly: {type: Boolean},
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
      _moveTarget: {state: true},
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
        grampsjs-person-picker {
          --md-outlined-button-container-height: 44px;
          --md-text-button-container-height: 44px;
        }
        md-outlined-button,
        md-text-button {
          height: auto;
          text-wrap: wrap;
          text-align: center;
        }
        @container (width < 600px) {
          :host([portraitonly]) [data-action='portrait'] {
            white-space: nowrap;
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this._refreshPortrait = () => {
      if (this.person && this.handle && !this.item && !this.suggestion)
        this._load()
    }
  }

  connectedCallback() {
    super.connectedCallback()
    this.requestUpdate()
    window.addEventListener('db:changed', this._refreshPortrait)
  }

  disconnectedCallback() {
    window.removeEventListener('db:changed', this._refreshPortrait)
    this._request = null
    this._portraitWrites = null
    this._session = null
    super.disconnectedCallback()
  }

  willUpdate(changed) {
    const {auth, permissions} = this.appState
    const session = permissions?.canViewPrivate && (auth?.session ?? auth)
    if (
      session !== this._session ||
      changed.has('handle') ||
      changed.has('person') ||
      changed.has('recent') ||
      changed.has('item') ||
      changed.has('suggestion')
    ) {
      const sameItem = this.item && changed.get('item')?.id === this.item.id
      if (!this._conflict || !sameItem || session !== this._session)
        this._error = ''
      this._session = session
      this.renderRoot?.querySelector('dialog')?.close()
      this.renderRoot?.querySelector('grampsjs-photo-crop')?.dismiss()
      this._media = this.recent
        ? {
            photo: this.recent,
            actions: this.recent.actions,
            handle: this.recent.handle,
          }
        : null
      this._answered = false
      this._confirm = null
      this._moveTarget = null
      this._busy = false
      this._request = null
      this._key = null
      this._portraitWrites = new Map()
      this._description = ''
      if (this.item?.type === 'photo_down' && !this.item.photo)
        this._loadDescription(this.item)
      if (this.handle && !this.item && !this.suggestion && !this.recent)
        this._load()
    } else if (this._confirm === 'move' && !this._canMove) {
      this._cancel()
      this._key = null
      this._busy = false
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
    let denied = false
    const media = await companionRequest(
      auth,
      `/photos/media/${encodeURIComponent(this.handle)}`,
      {signal: AbortSignal.timeout(10000)}
    ).catch(error => {
      denied = [401, 403, 404].includes(error.status)
      return null
    })
    if (this._request !== request) return
    const previous = this._portraitLink
    if (!media && this._media && !(denied && previous)) return
    this._media = media ?? (previous ? {...this._media, photo: null} : null)
    const current = this._portraitLink
    if (previous && (!current || current.link_id !== previous.link_id))
      this.renderRoot?.querySelector('grampsjs-photo-crop')?.dismiss()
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

  get _canMove() {
    return (
      this.appState.permissions?.canViewPrivate &&
      this.appState.permissions.canManageUsers &&
      this.item?.type === 'photo' &&
      !this._down &&
      this._link?.actions?.includes('move')
    )
  }

  get _portraitLink() {
    if (!this.person || this._down) return null
    return this._photo?.people?.find(
      link =>
        link.handle === this.person &&
        (!this.portraitOnly || link.main) &&
        photoCropAction(link)
    )
  }

  _choosePortrait(link) {
    const photo = this._photo
    this.renderRoot.querySelector('grampsjs-photo-crop').open(
      {
        src: getMediaUrl(photo.handle),
        width: photo.width,
        height: photo.height,
        crop: link.crop,
      },
      (crop, options) => this._savePortrait(photo.id, link, crop, options),
      () => {
        fireEvent(this, 'photo:updated')
        fireEvent(window, 'db:changed', {companionPhotoChanged: true})
      }
    )
  }

  async _savePortrait(id, link, crop, {fromCrop, freshKey}) {
    const current = this._portraitLink
    if (
      this._busy ||
      this._photo?.id !== id ||
      !current ||
      current.handle !== link.handle ||
      current.link_id !== link.link_id
    )
      return this._('We could not save this photo.')
    const writes = this._portraitWrites
    const body = mainPhotoBody(link, crop, fromCrop)
    const key = JSON.stringify([id, body])
    if (freshKey || !writes.has(key)) writes.set(key, crypto.randomUUID())
    this._busy = true
    this._error = ''
    this._answered = false
    try {
      const result = await companionRequest(
        this.appState.auth,
        `/photos/${id}/main`,
        {
          method: 'POST',
          body,
          idempotencyKey: writes.get(key),
        }
      )
      if (writes !== this._portraitWrites) return
      if (
        !Array.isArray(result?.people) ||
        !Array.isArray(result.actions) ||
        !mainPhotoMatches(result, id, body)
      )
        throw new Error()
      writes.delete(key)
      this._request = null
      this._media = {...this._media, photo: result}
      this._answered = this._('Done')
      fireEvent(this, 'photo:updated')
      fireEvent(window, 'db:changed', {companionPhotoChanged: true})
    } catch (error) {
      if (isPhotoCropConflict(error)) {
        writes.delete(key)
        throw error
      }
      return photoError(error.code, this._.bind(this))
    } finally {
      if (writes === this._portraitWrites) this._busy = false
    }
  }

  _button(action, label, handler) {
    return html`<md-outlined-button
      data-action=${action}
      aria-haspopup=${action === 'move' ? 'dialog' : nothing}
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
    const review = link && photoReview(link, this._.bind(this))
    const actions = down
      ? this._media?.actions ?? this.item?.actions ?? photo?.actions
      : review?.actions
    const canRestore = down?.version != null && actions?.includes('restore')
    const choices = down
      ? canRestore
        ? ['keep', 'restore']
        : []
      : (this.suggestion
          ? ['agree', 'take_back_agreement']
          : ['accept', 'close', 'agree', 'take_back_agreement']
        ).filter(action => actions?.includes(action))
    if (this._canMove) choices.push('move')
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
            ${this.suggestion && review
              ? html`<p>${review.question}</p>
                  ${review.explanation
                    ? html`<p>${review.explanation}</p>`
                    : nothing}`
              : nothing}
            ${author ? html`<p>${this._('Added by %s', author)}</p>` : nothing}
            ${description ? html`<p>${description}</p>` : nothing}
          `}
      <div class="controls">
        ${this._staleMove && this._staleMove === this.item
          ? nothing
          : choices.map(action =>
              this._button(action, decisions[action], () => {
                if (action === 'move') {
                  this._removal('move')
                  focusCompanionMessage(this, '#move-heading')
                } else this._act(action)
              })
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
    this._moveTarget = null
  }

  _pickMoveTarget({detail: {person}}) {
    if (!person?.handle || person.handle === this._link?.handle) return
    this._moveTarget = person
    this._error = ''
    focusCompanionMessage(this, '#move-heading')
  }

  _moveDialog() {
    const target = this._moveTarget
    const year = date => String(date ?? '').match(/\b\d{4}\b/)?.[0]
    const name =
      target &&
      namesakeName(
        {
          name: target.name,
          birth_year: year(target.born),
          death_year: year(target.died),
        },
        this._.bind(this)
      )
    return html`<dialog
      aria-labelledby="move-heading"
      @cancel=${event => {
        if (this._busy) event.preventDefault()
        else this._cancel()
      }}
      @keydown=${event => event.stopPropagation()}
    >
      <h3 id="move-heading" tabindex="-1">
        ${target
          ? this._('Move this tag to %s?', name)
          : this._(decisions.move)}
      </h3>
      ${this._confirm === 'move' && !target
        ? html`<grampsjs-person-picker
            .appState=${this.appState}
            who="relative"
            searchLabel=${this._('Search for someone else')}
            @person-picker:picked=${this._pickMoveTarget}
          ></grampsjs-person-picker>`
        : nothing}
      ${this._error && this._confirm === 'move'
        ? this._renderMoveError()
        : nothing}
      <div class="controls">
        ${target
          ? html`<md-outlined-button
              data-confirm="move"
              ?disabled=${this._busy}
              @click=${() => this._act('move')}
              >${this._(
                this._error ? 'Try again' : 'Move tag'
              )}</md-outlined-button
            >`
          : nothing}
        <md-text-button ?disabled=${this._busy} @click=${this._cancel}
          >${this._('Cancel')}</md-text-button
        >
      </div>
    </dialog>`
  }

  _renderMoveError() {
    return html`<p id="photo-action-error" role="alert" tabindex="-1">
      ${this._error}
    </p>`
  }

  _moveChanged() {
    this._cancel()
    this._key = null
    this._conflict = true
    this._staleMove = this.item
    this._error = this._(
      'The photo or its tags changed. Review the latest details before trying again.'
    )
    fireEvent(this, 'photo:changed', {action: 'move'})
    focusCompanionMessage(this, '#photo-action-error')
  }

  _moveFailed(error) {
    if (error.status === 409 && error.code === 'tag_closed') {
      this._moveTarget = null
      this._key = null
      this._error = this._(
        "This relative's tag for that person was closed earlier. Choose a different person."
      )
    } else if (error.status === 409) {
      this._moveChanged()
      return
    } else if (!error.status || error.status >= 500 || error.status < 300) {
      this._error = this._(
        "We don't know if the tag moved. Try again to check."
      )
    } else {
      this._cancel()
      this._key = null
      const refusals = {
        401: 'Sign in again to use suggestions.',
        403: 'You do not have permission to move this photo tag.',
        404: 'The photo or the chosen person is no longer available.',
      }
      this._error =
        error.code === 'review_limit'
          ? photoError(error.code, this._.bind(this))
          : this._(
              refusals[error.status] ?? 'We could not move this photo tag.'
            )
    }
    focusCompanionMessage(this, '#photo-action-error')
  }

  async _act(action) {
    if (this._busy) return
    const moving = action === 'move'
    if (
      moving &&
      (!this._canMove || this._confirm !== 'move' || !this._moveTarget)
    )
      return
    const photo = this._photo
    const link = this._link
    const takeDownAsks = this._media?.take_down_asks === true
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
      if (moving)
        Object.assign(body, {
          revision: link.revision,
          person: this._moveTarget.handle,
        })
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
        signal: moving ? AbortSignal.timeout(15000) : undefined,
      })
      if (attempt !== this._key) return
      if (moving) {
        if (result?.id !== photo.id || !Array.isArray(result.people))
          throw new Error()
        // A replay returns the current photo, which may reflect a later write.
        const moved = result.people.find(
          person => person.link_id === body.link_id
        )
        if (
          moved?.handle !== body.person ||
          moved.revision !== body.revision + 1
        ) {
          this._moveChanged()
          return
        }
      }
      this._key = null
      this._request = null
      if (this._confirm) this._cancel()
      if (this.handle) this._media = result
      const state = result?.people?.find(
        person => person.link_id === link?.link_id
      )?.state
      const restoreMessage = restoring && result?.message
      const referred =
        action === 'take_down' &&
        (takeDownAsks ? !result?.down : result?.down === null)
      const stillLinked =
        action === 'take_back' && result?.result === 'still_linked'
      const message = moving
        ? this._('Photo tag moved.')
        : stillLinked
        ? this._(
            'Your tag is gone, but the photo is still linked in the family tree. Ask a family admin if it should come down.'
          )
        : referred
        ? this._(
            'An admin will review your request. The photo is still visible.'
          )
        : restoreMessage ||
          (state && state !== 'closed'
            ? photoResult(state, this._.bind(this))
            : this._('Done'))
      this._answered =
        this.handle && result?.down && !restoreMessage ? false : message
      fireEvent(this, 'photo:answered', {message})
      if (this.handle)
        fireEvent(this, 'photo:loaded', {handle: this.handle, media: result})
      fireEvent(window, 'db:changed', {companionPhotoChanged: true})
      if (stillLinked) focusCompanionMessage(this, '#photo-action-status')
    } catch (error) {
      if (attempt !== this._key) return
      if (moving) {
        this._moveFailed(error)
        return
      }
      this._conflict = error.code === 'conflict'
      this._error =
        action === 'take_back' && error.code === 'duplicate_ref'
          ? this._(
              'We left the photo in place because we could not tell which link belongs to you.'
            )
          : photoError(error.code, this._.bind(this))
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
      ${this._canMove ? this._moveDialog() : nothing}
      ${this._error && this._confirm !== 'move'
        ? this._renderMoveError()
        : nothing}`
    const portrait = this._portraitLink
    const portraitButton = portrait
      ? this._button('portrait', photoCropAction(portrait), () =>
          this._choosePortrait(portrait)
        )
      : nothing
    const cropDialog = html`<grampsjs-photo-crop
      .appState=${this.appState}
    ></grampsjs-photo-crop>`
    if (this.portraitOnly)
      return html`${portraitButton}
      ${this._answered ? html`<p role="status">${this._answered}</p>` : nothing}
      ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}
      ${cropDialog}`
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
    const {actions, down, take_down_asks: takeDownAsks} = this._media
    const removalCopy =
      takeDownAsks === true
        ? {...removals, take_down: takeDownRequest}
        : removals
    const available = Object.keys(removals).filter(
      action => actions?.includes(action) && (!this.news || action === 'remove')
    )
    const label = this.news ? 'Remove' : removalCopy[this._confirm]?.[0]
    const controls = html` <div class="controls">
      ${portraitButton}
      ${available.map(action =>
        this._button(
          action,
          this.news ? 'Remove' : removalCopy[action][0],
          () => this._removal(action)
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
        ? html`<p id="photo-action-status" role="status" tabindex="-1">
            ${this._answered}
          </p>`
        : nothing}
      ${down && !this.compact && !this.hideNotice
        ? html`<p>${this._('This photo has been taken down.')}</p>`
        : nothing}
      ${this.compact &&
      (portrait || available.length || actions?.includes('report'))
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
          ? html` <p>${this._(removalCopy[this._confirm][1])}</p>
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
      </dialog>
      ${cropDialog}`
  }
}

customElements.define('grampsjs-photo-actions', GrampsjsPhotoActions)
