import {css, html, LitElement, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import {styleMap} from 'lit/directives/style-map.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import {checkImageReading} from '../api.js'
import {
  companionStyles,
  focusCompanionMessage,
  photoError,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {
  canReusePhotoCrop,
  createPhotoCrop,
  isPhotoCropConflict,
  movePhotoCrop,
  photoCropLimits,
  photoCropPixelEdges,
  photoCropRect,
} from '../photoCrop.js'

export class GrampsjsPhotoCrop extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      _photo: {state: true},
      _frame: {state: true},
      _imageReady: {state: true},
      _imageFailed: {state: true},
      _saving: {state: true},
      _error: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        dialog {
          color: var(--md-sys-color-on-surface);
          background: var(--md-sys-color-surface);
          box-sizing: border-box;
          width: min(calc(100% - 16px), 32rem);
          max-width: 100%;
          max-height: calc(100dvh - 16px);
          padding: clamp(12px, 4vw, 24px);
          border: 0;
          border-radius: 16px;
          overflow: auto;
          overscroll-behavior: contain;
          overflow-wrap: anywhere;
        }
        dialog::backdrop {
          background: rgb(0 0 0 / 60%);
        }
        h2,
        p {
          margin: 0 0 0.65em;
        }
        #crop-area {
          position: relative;
          margin: 4px auto 12px;
          overflow: hidden;
          background: var(--companion-border);
          cursor: move;
          touch-action: none;
          user-select: none;
        }
        #crop-area:focus-visible {
          outline: 3px solid var(--companion-accent);
          outline-offset: 3px;
        }
        img {
          display: block;
          image-orientation: from-image;
          pointer-events: none;
        }
        #crop-area img {
          width: 100%;
          height: 100%;
        }
        #frame {
          position: absolute;
          box-sizing: border-box;
          border: 2px solid white;
          box-shadow: 0 0 0 1px #222 inset, 0 0 0 100vmax rgb(0 0 0 / 48%);
          pointer-events: none;
        }
        .adjustments,
        .actions {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px 12px;
        }
        .adjustments {
          margin-bottom: 12px;
        }
        .zoom {
          flex: 1 1 7em;
          min-width: 0;
        }
        input[type='range'] {
          display: block;
          width: 100%;
          height: 44px;
          margin: 0;
          accent-color: var(--companion-accent);
        }
        figure {
          margin: 0;
          text-align: center;
          max-width: 100%;
        }
        .preview {
          width: 72px;
          height: 72px;
          margin-inline: auto;
          position: relative;
          overflow: hidden;
          border-radius: 50%;
          background: var(--companion-border);
        }
        .preview img {
          position: absolute;
          max-width: none;
        }
        md-filled-button,
        md-outlined-button,
        md-text-button {
          min-width: 44px;
          max-width: 100%;
          min-height: 44px;
          height: auto;
          line-height: 1.3;
          text-align: center;
          text-wrap: wrap;
          --md-filled-button-container-height: 44px;
          --md-outlined-button-container-height: 44px;
          --md-text-button-container-height: 44px;
          --md-sys-typescale-label-large-size: 0.875em;
          --md-sys-typescale-label-large-line-height: 1.2em;
        }
        .status {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
        }
      `,
    ]
  }

  open({src, width, height, crop}, save, reload) {
    this.dismiss()
    const photo = {
      src,
      width,
      height,
      crop: canReusePhotoCrop(crop, width, height) ? crop : null,
    }
    this._photo = photo
    this._save = save
    this._reload = reload
    this._fromCrop = crop?.slice() ?? null
    this._cropChanged = false
    this._freshKey = false
    this._frame = createPhotoCrop(width, height, crop)
    this._initial = this._frame
    this._imageReady = false
    this._imageFailed = false
    this._saving = false
    this._error = ''
    this._pointers = new Map()
    this.updateComplete.then(() => {
      if (this._photo !== photo || !this.isConnected) return
      this.renderRoot.querySelector('dialog').showModal()
      this.renderRoot.querySelector('#crop-area, #whole').focus()
    })
  }

  dismiss() {
    if (!this._photo) return
    this._pointers.clear()
    this.renderRoot?.querySelector('dialog')?.close()
    this._photo = null
    this._save = null
    this._reload = null
  }

  disconnectedCallback() {
    this.dismiss()
    super.disconnectedCallback()
  }

  _cancel() {
    if (!this._photo || this._saving) return
    const reload = this._reload
    this.dismiss()
    if (this._cropChanged) reload?.()
  }

  async _submit(crop) {
    const photo = this._photo
    if (!photo || this._saving) return
    this._saving = true
    this._error = ''
    const options = {fromCrop: this._fromCrop, freshKey: this._freshKey}
    this._freshKey = false
    try {
      const error = await this._save(crop, options)
      if (this._photo !== photo) return
      if (error) this._error = error
      else this.dismiss()
    } catch (error) {
      if (this._photo !== photo) return
      if (isPhotoCropConflict(error)) {
        this._fromCrop = error.crop
        this._cropChanged = true
        this._freshKey = true
        this._error = photoError(error.code, this._.bind(this))
      } else {
        this._error = this._('We could not save this photo.')
      }
    } finally {
      if (this._photo === photo) {
        this._saving = false
        if (this._error) focusCompanionMessage(this, '#crop-error')
      }
    }
  }

  get _rect() {
    const {width, height, crop} = this._photo
    return (
      (this._frame === this._initial && crop) ||
      photoCropRect(this._frame, width, height)
    )
  }

  _adjust(change) {
    if (this._saving) return
    const {width, height} = this._photo
    this._frame = movePhotoCrop(this._frame, width, height, change)
  }

  _setZoom(zoom) {
    const {width, height} = this._photo
    this._adjust({size: (Math.min(width, height) * 100) / zoom})
  }

  _onKey(event) {
    const step = this._frame.size * (event.shiftKey ? 0.1 : 0.02)
    const changes = {
      ArrowLeft: {dx: -step},
      ArrowRight: {dx: step},
      ArrowUp: {dy: -step},
      ArrowDown: {dy: step},
      '+': {size: this._frame.size / 1.1},
      '=': {size: this._frame.size / 1.1},
      '-': {size: this._frame.size * 1.1},
    }
    if (!Object.hasOwn(changes, event.key)) return
    event.preventDefault()
    this._adjust(changes[event.key])
  }

  _pointerDown(event) {
    if (this._saving || event.button !== 0 || this._pointers.size >= 2) return
    event.currentTarget.focus({preventScroll: true})
    event.currentTarget.setPointerCapture(event.pointerId)
    this._pointers.set(event.pointerId, {x: event.clientX, y: event.clientY})
  }

  _pointerMove(event) {
    const old = this._pointers.get(event.pointerId)
    if (!old) return
    const point = {x: event.clientX, y: event.clientY}
    this._pointers.set(event.pointerId, point)
    const {width, height} = this._photo
    const area = event.currentTarget.getBoundingClientRect()
    if (!area.width || !area.height) return
    let dx = (point.x - old.x) * (width / area.width)
    let dy = (point.y - old.y) * (height / area.height)
    let {size} = this._frame
    if (this._pointers.size === 2) {
      const other = [...this._pointers.entries()].find(
        ([id]) => id !== event.pointerId
      )[1]
      const before = Math.hypot(old.x - other.x, old.y - other.y)
      const after = Math.hypot(point.x - other.x, point.y - other.y)
      if (before > 0 && after > 0) size *= before / after
      dx /= 2
      dy /= 2
    }
    this._adjust({dx, dy, size})
  }

  _pointerEnd(event) {
    this._pointers.delete(event.pointerId)
  }

  _editor() {
    const {src, width, height} = this._photo
    const {size} = this._frame
    const {min, max} = photoCropLimits(width, height)
    const rect = this._rect
    const [left, top, right, bottom] = rect
    const [x1, y1, x2, y2] = photoCropPixelEdges(rect, width, height)
    const previewSize = Math.min(x2 - x1, y2 - y1)
    const previewX = (x1 + x2 - previewSize) / 2
    const previewY = (y1 + y2 - previewSize) / 2
    return html`
      <p id="instructions">
        ${this._(
          'Drag the frame to move it. Pinch or use the zoom slider. On a keyboard, use the arrow keys to move and plus or minus to zoom.'
        )}
      </p>
      <div
        id="crop-area"
        role="application"
        tabindex="0"
        aria-label=${this._('Crop frame')}
        aria-describedby="instructions crop-size"
        style=${styleMap({
          aspectRatio: `${width} / ${height}`,
          width: `min(100%, calc(max(128px, 42dvh) * ${width / height}))`,
        })}
        @keydown=${this._onKey}
        @pointerdown=${this._pointerDown}
        @pointermove=${this._pointerMove}
        @pointerup=${this._pointerEnd}
        @pointercancel=${this._pointerEnd}
        @lostpointercapture=${this._pointerEnd}
      >
        <img
          src=${src}
          alt=""
          referrerpolicy="no-referrer"
          draggable="false"
          @load=${() => {
            this._imageReady = true
          }}
          @error=${() => {
            this._imageFailed = true
            checkImageReading(this.appState)
          }}
        />
        <div
          id="frame"
          style=${styleMap({
            left: `${left}%`,
            top: `${top}%`,
            width: `${right - left}%`,
            height: `${bottom - top}%`,
          })}
        ></div>
      </div>
      <div class="adjustments">
        <figure>
          <div class="preview">
            <img
              src=${src}
              alt=""
              referrerpolicy="no-referrer"
              style=${styleMap({
                width: `${(width / previewSize) * 100}%`,
                height: `${(height / previewSize) * 100}%`,
                left: `${(-previewX / previewSize) * 100}%`,
                top: `${(-previewY / previewSize) * 100}%`,
              })}
            />
          </div>
          <figcaption>${this._('Preview')}</figcaption>
        </figure>
        <div class="zoom">
          <label for="zoom">${this._('Zoom')}</label>
          <input
            id="zoom"
            type="range"
            min="100"
            max=${(max / min) * 100}
            step="any"
            ?disabled=${this._saving}
            .value=${String((max / size) * 100)}
            aria-valuetext=${this._('%s% zoom', Math.round((max / size) * 100))}
            @input=${event => this._setZoom(event.target.valueAsNumber)}
          />
        </div>
      </div>
      <div id="crop-size" class="status" role="status">
        ${this._(
          'Crop covers %s% of the shorter side',
          Math.round((size / max) * 100)
        )}
      </div>
    `
  }

  render() {
    return html`<dialog
      aria-labelledby="crop-title"
      @keydown=${event => event.stopPropagation()}
      @cancel=${event => {
        event.preventDefault()
        this._cancel()
      }}
    >
      <h2 id="crop-title">${this._('Crop main picture')}</h2>
      ${this._photo && this._frame && !this._imageFailed
        ? keyed(this._photo, this._editor())
        : this._photo
        ? html`<p role="status">
            ${this._(
              this._imageFailed
                ? 'We could not read this picture.'
                : 'This photo is too small, too wide, or too tall for a crop.'
            )}
          </p>`
        : nothing}
      ${this._error
        ? html`<p id="crop-error" role="alert" tabindex="-1">${this._error}</p>`
        : nothing}
      ${this._saving && this._photo
        ? html`<p role="status">${this._('Saving…')}</p>`
        : nothing}
      <div class="actions">
        <md-filled-button
          id="save"
          ?disabled=${!this._photo ||
          !this._frame ||
          !this._imageReady ||
          this._imageFailed ||
          this._saving}
          @click=${() => this._submit(this._rect)}
          >${this._('Save')}</md-filled-button
        >
        <md-outlined-button
          id="whole"
          ?disabled=${this._saving}
          @click=${() => this._submit(null)}
          >${this._('Use whole photo')}</md-outlined-button
        >
        <md-text-button
          id="cancel"
          ?disabled=${this._saving}
          @click=${this._cancel}
          >${this._('Cancel')}</md-text-button
        >
      </div>
    </dialog>`
  }
}

customElements.define('grampsjs-photo-crop', GrampsjsPhotoCrop)
