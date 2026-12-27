import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {companionRequest} from '../companionApi.js'
import {companionStyles, photoError, photoResult} from '../companionDisplay.js'
import {photoLink} from '../reviewCard.js'
import {fireEvent} from '../util.js'
import {getThumbnailUrl} from '../api.js'
import './GrampsjsCompanionPhotoReport.js'

const removals = {
  take_back: [
    'Take back my photo',
    'Your links to this photo will be removed.',
  ],
  take_down: [
    'Please take this picture of me down',
    'The photo will leave the site now and an admin will review it.',
  ],
  remove: [
    'Remove this photo',
    'The photo will leave the site and an admin can restore it later.',
  ],
}
const decisions = {
  agree: 'Yes',
  accept: 'Yes',
  close: 'Close suggestion',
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
      news: {type: Boolean},
      _media: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _confirm: {state: true},
      _answered: {state: true},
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
    const session = this.appState.auth?.session ?? this.appState.auth
    if (
      session !== this._session ||
      changed.has('handle') ||
      changed.has('item') ||
      changed.has('suggestion')
    ) {
      this._session = session
      this.renderRoot?.querySelector('dialog')?.close()
      this._media = null
      this._answered = false
      this._error = ''
      this._confirm = null
      this._busy = false
      this._request = null
      this._key = null
      if (this.handle && !this.item && !this.suggestion) this._load()
    } else if (
      this.handle &&
      !this.item &&
      !this.suggestion &&
      changed.has('appState') &&
      changed.get('appState')?.hiddenPhotos !== this.appState.hiddenPhotos
    )
      this._load()
  }

  async _load() {
    const {auth, permissions} = this.appState
    if (!auth || !permissions?.canViewPrivate) return
    const request = {}
    this._request = request
    const media = await companionRequest(
      auth,
      `/photos/media/${encodeURIComponent(this.handle)}`
    ).catch(() => null)
    if (this._request !== request) return
    this._media = media
    fireEvent(this, 'photo:loaded', {handle: this.handle, media})
  }

  get _photo() {
    return this.item?.photo ?? this.suggestion ?? this._media?.photo
  }

  get _link() {
    return this.item
      ? photoLink(this.item)
      : this.suggestion?.people.find(link => link.handle === this.person)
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
            ${down.objections?.map(
              person => html`<p>${person.display_name} ${person.note}</p>`
            )}
          `
        : html`
            ${photo?.handle
              ? html`<img
                  alt=${this._('Photo')}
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
            <p>${photo?.author?.display_name} ${photo?.description}</p>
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
    const handle = encodeURIComponent(this.handle ?? photo?.handle)
    let path = `/photos/media/${handle}/removal`
    let body = {}
    if (link && !this._down) {
      path = `/photos/${photo.id}/people/${encodeURIComponent(
        link.handle
      )}/${action.replaceAll('_', '-')}`
    } else if (action === 'restore' || action === 'keep') {
      path = `/photos/media/${handle}/restore`
      body =
        action === 'keep' ? {kept_down: true} : {version: this._down.version}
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
      this._answered = true
      if (this._confirm) this._cancel()
      if (this.handle) this._media = result
      const state = result.people?.find(
        person => person.link_id === link?.link_id
      )?.state
      const message =
        state && state !== 'closed'
          ? photoResult(state, this._.bind(this))
          : this._('Done')
      fireEvent(this, 'photo:answered', {message})
      if (this.handle)
        fireEvent(this, 'photo:loaded', {handle: this.handle, media: result})
      fireEvent(window, 'db:changed')
    } catch (error) {
      if (attempt !== this._key) return
      this._error = photoError(error.code, this._.bind(this))
      if (error.code === 'case_changed') {
        if (error.down) this._media = {...this.item, down: error.down}
        else if (this.handle) this._load()
        else fireEvent(this, 'photo:changed')
      }
    } finally {
      if (!this._key || attempt === this._key) this._busy = false
    }
  }

  render() {
    if (this._answered && this.suggestion)
      return html`<p role="status">${this._('Done')}</p>`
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
    return html` ${down && !this.compact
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
