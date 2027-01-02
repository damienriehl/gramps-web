import {css, html, LitElement, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {companionItemPath, companionRequest} from '../companionApi.js'
import {
  companionAuthorName,
  companionErrorMessage,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

class GrampsjsCompanionDisagreements extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      item: {attribute: false},
      review: {type: Boolean},
      kinConfirmation: {type: Boolean},
      hideDisagree: {type: Boolean, attribute: 'hide-disagree'},
      disagreements: {attribute: false},
      capabilities: {attribute: false},
      _capabilities: {state: true},
      _comments: {state: true},
      _show: {state: true},
      _form: {state: true},
      _draftText: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _saved: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: contents;
        }
        section {
          flex: 1 0 100%;
          min-width: 0;
          overflow-wrap: anywhere;
        }
        ul {
          list-style: none;
          margin: 0;
          padding: 0;
        }
        li {
          padding-block: 8px;
          border-bottom: 1px solid var(--companion-border);
        }
        p,
        blockquote {
          margin-inline: 0;
          margin-block: 6px;
        }
        #disagreement-thread {
          margin-block-end: 16px;
        }
        li p {
          white-space: pre-wrap;
        }
        time {
          color: var(--companion-muted);
        }
        summary {
          display: list-item;
          cursor: pointer;
          box-sizing: border-box;
          min-height: 44px;
          padding-block: 12px;
        }
        form {
          display: grid;
          gap: 8px;
          margin-block: 8px;
        }
        textarea {
          box-sizing: border-box;
          width: 100%;
          min-height: 72px;
          padding: 8px;
          resize: vertical;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 4px;
          background: var(--md-sys-color-surface);
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: max(1em, 16px);
        }
        .controls {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }
        .side {
          text-align: start;
          white-space: pre-wrap;
        }
      `,
    ]
  }

  disconnectedCallback() {
    this._cancelRead()
    super.disconnectedCallback()
  }

  willUpdate(changed) {
    if (
      (changed.has('item') && changed.get('item')?.id !== this.item.id) ||
      (changed.has('appState') &&
        changed.get('appState')?.auth !== this.appState.auth)
    ) {
      this._cancelRead()
      this._comments = undefined
      this._capabilities = undefined
      this._detailKey = null
      this._refreshDetail = false
      this._show = Boolean(this.disagreements)
      this._form = null
      this._draftText = ''
      this._draftDirty = false
      this._busy = false
      this._error = ''
      this._saved = false
    }
    if (changed.has('disagreements') && Array.isArray(this.disagreements)) {
      this._mergeComments(this.disagreements)
    }
    if (changed.has('capabilities') && this.capabilities) {
      this._capabilities = this.capabilities
    }
  }

  updated() {
    // List entries fetch their thread only after it has been opened.
    if (
      !this.isConnected ||
      this._busy ||
      this.disagreements ||
      (!this._show && this._comments === undefined)
    )
      return
    const key = this._currentDetailKey()
    if (this._refreshDetail || key !== this._detailKey) {
      this._readDetail()
    }
  }

  _currentDetailKey() {
    const {id, revision, state, parked, open_disagreements: count} = this.item
    return JSON.stringify([id, revision, state, parked, count])
  }

  _readDetail() {
    this._detailKey = this._currentDetailKey()
    this._refreshDetail = false
    return this._request()
  }

  _cancelRead() {
    if (!this._read) return
    this._read.abort()
    this._read = null
    this._detailKey = null
    this._busy = false
  }

  render() {
    const count = this._comments?.length ?? this.item.open_disagreements ?? 0
    const comments = this._show ? this._comments ?? [] : []
    const open = comments.filter(comment => comment.state === 'open')
    const review = this.review && open.length > 0
    const resolved = comments.filter(comment => comment.state === 'resolved')
    const canToggle = count > 0 || !this.disagreements
    const empty =
      this._show &&
      !this.disagreements &&
      !this._form &&
      this._comments?.length === 0
    const loading = this._show && this._busy && !this._comments
    const showSection =
      comments.length ||
      this._form ||
      this._error ||
      this._saved ||
      empty ||
      loading
    return html`
      ${!this.hideDisagree &&
      (this._capabilities?.can_post ||
        (this.kinConfirmation && this._capabilities === undefined))
        ? html`<md-outlined-button
            id="disagree"
            aria-expanded=${this._form?.mode === 'post'}
            ?disabled=${this._busy || !!this._form}
            @click=${this._startComment}
            >${this._(
              this.kinConfirmation ? 'That’s not right' : 'Disagree'
            )}</md-outlined-button
          >`
        : ''}
      ${canToggle
        ? html`<md-text-button
            id="show-comments"
            aria-expanded=${!!this._show}
            aria-controls="disagreement-thread"
            ?disabled=${this._busy || !!this._form}
            @click=${this._toggleComments}
            >${count > 0
              ? this._(
                  this.review ? 'Disagreement (%s)' : 'Disagreements (%s)',
                  this.review && open.length ? open.length : count
                )
              : this._('View discussion')}</md-text-button
          >`
        : ''}
      <section
        id="disagreement-thread"
        aria-labelledby=${canToggle ? 'show-comments' : nothing}
        ?hidden=${!showSection}
      >
        ${this._form ? this._renderForm() : ''}
        ${empty
          ? html`<p role="status">${this._('No disagreements.')}</p>`
          : ''}
        ${loading ? html`<p role="status">${this._('Loading…')}</p>` : ''}
        ${this._error
          ? html`<p id="comment-error" role="alert" tabindex="-1">
              ${this._error}
            </p>`
          : ''}
        ${this._saved
          ? html`<p id="comment-saved" role="status" tabindex="-1">
              ${this._('Saved.')}
            </p>`
          : ''}
        ${open.length
          ? html`${review
                ? this._side(
                    companionAuthorName(this.item.author, this._.bind(this)),
                    this.item.proposed
                  )
                : nothing}
              <ul>
                ${this._renderComments(open)}
              </ul>`
          : ''}
        ${resolved.length
          ? html`<details>
              <summary>${this._('Resolved')}</summary>
              <ul>
                ${this._renderComments(resolved)}
              </ul>
            </details>`
          : ''}
      </section>
    `
  }

  _side(author, text, id) {
    const name = html`<strong>${author}</strong>`
    return html`<p class="side" id=${id ?? nothing}>${name}: ${text}</p>`
  }

  _renderComments(comments) {
    return repeat(
      comments,
      comment => comment.id,
      comment => html`<li>
        ${this.review && comment.state === 'open'
          ? this._side(
              comment.author || this._('A relative'),
              comment.reason,
              'reason-' + comment.id
            )
          : html`<strong>${comment.author || this._('A relative')}</strong> ·
              ${this._renderDate(comment.created_at)}
              <p id="reason-${comment.id}">${comment.reason}</p>`}
        ${comment.state === 'open'
          ? this._renderControls(comment)
          : html`
              ${comment.resolved_at
                ? html`${this._('Resolved')} ·
                  ${this._renderDate(comment.resolved_at)}`
                : ''}
              ${comment.note ? html`<p>${comment.note}</p>` : ''}
            `}
      </li>`
    )
  }

  _renderDate(value) {
    return html`<time datetime=${value}>
      ${new Intl.DateTimeFormat(this.appState.i18n.lang || 'en', {
        dateStyle: 'medium',
      }).format(new Date(value))}
    </time>`
  }

  _renderControls(comment) {
    return html`<div class="controls">
      ${comment.mine && this._capabilities?.can_edit
        ? html`<md-text-button
            data-comment-action="edit"
            ?disabled=${this._busy || !!this._form}
            @click=${event =>
              this._openForm('edit', comment, event.currentTarget)}
            >${this._('Edit')}</md-text-button
          >`
        : ''}
      ${comment.mine
        ? html`<md-text-button
            data-comment-action="withdraw"
            ?disabled=${this._busy || !!this._form}
            @click=${() => this._mutate('/mine', 'DELETE')}
            >${this._('Withdraw')}</md-text-button
          >`
        : ''}
      ${this._capabilities?.can_resolve
        ? html`<md-outlined-button
            data-comment-action="resolve"
            aria-describedby="reason-${comment.id}"
            ?disabled=${this._busy || !!this._form}
            @click=${event =>
              this._openForm('resolve', comment, event.currentTarget)}
            >${this._('Mark resolved')}</md-outlined-button
          >`
        : ''}
    </div>`
  }

  _renderForm() {
    const resolving = this._form.mode === 'resolve'
    const showLimit = [...this._draftText].length >= 400
    const help = this._(
      'This comment does not stop the change. An admin will see it.'
    )
    const description = [
      !resolving && 'comment-help',
      showLimit && 'comment-limit',
    ]
      .filter(Boolean)
      .join(' ')
    return html`<form novalidate @submit=${this._submit}>
      ${resolving
        ? html`<blockquote>${this._form.comment.reason}</blockquote>`
        : ''}
      <label for="comment-text">
        ${this._(
          resolving ? 'Resolution note (optional)' : 'What looks wrong?'
        )}
      </label>
      <textarea
        id="comment-text"
        rows="3"
        aria-describedby=${description || nothing}
        ?required=${!resolving}
        ?disabled=${this._busy}
        .value=${this._draftText}
        @input=${event => this._onDraftInput(event.currentTarget.value)}
      ></textarea>
      ${resolving ? '' : html`<p id="comment-help">${help}</p>`}
      ${showLimit
        ? html`<span id="comment-limit"
            >${this._('Use 500 characters or fewer.')}</span
          >`
        : ''}
      <div class="controls">
        ${this.review
          ? html`<md-text-button type="submit" ?disabled=${this._busy}>
              ${this._(resolving ? 'Mark resolved' : 'Send')}
            </md-text-button>`
          : html`<md-filled-button type="submit" ?disabled=${this._busy}>
              ${this._(resolving ? 'Mark resolved' : 'Send')}
            </md-filled-button>`}
        <md-text-button
          data-comment-action="cancel"
          type="button"
          ?disabled=${this._busy}
          @click=${this._cancel}
          >${this._('Cancel')}</md-text-button
        >
      </div>
    </form>`
  }

  async _toggleComments() {
    this._show = !this._show
    this._error = ''
    if (this._show && !this.disagreements && !this._comments) {
      await this._readDetail()
    }
  }

  async _startComment(event) {
    const trigger = event.currentTarget
    if (!this._comments && !(await this._readDetail())) return
    if (!this._capabilities?.can_post) return
    this._show = true
    this._openForm('post', null, trigger)
  }

  async _openForm(mode, comment, trigger) {
    if (this._busy || this._form) return
    this._error = ''
    this._saved = false
    const initialText = mode === 'edit' ? comment.reason : ''
    this._draftText = initialText
    this._form = {mode, comment, trigger, initialText}
    await this.updateComplete
    this.renderRoot.querySelector('textarea')?.focus()
  }

  async _cancel() {
    const {trigger} = this._form
    this._setDraftDirty(false)
    this._form = null
    this._draftText = ''
    this._error = ''
    await this.updateComplete
    if (trigger.isConnected) trigger.focus()
    else this._focusThread()
  }

  _onDraftInput(value) {
    this._draftText = value
    this._error = ''
    this._setDraftDirty(value !== this._form.initialText)
  }

  _setDraftDirty(dirty) {
    if (dirty === !!this._draftDirty) return
    this._draftDirty = dirty
    fireEvent(this, 'companion:discussion-draft', {id: this.item.id, dirty})
  }

  _submit(event) {
    event.preventDefault()
    if (this._busy || !this._form) return
    const textarea = event.currentTarget.querySelector('textarea')
    const text = textarea.value
    this._onDraftInput(text)
    const value = text.trim()
    if ([...value].length > 500) {
      this._error = this._('Use 500 characters or fewer.')
      focusCompanionMessage(this, '#comment-error')
      return
    }
    const {mode, comment} = this._form
    if (mode === 'resolve') {
      this._mutate(`/${encodeURIComponent(comment.id)}/resolve`, 'POST', {
        revision: comment.revision,
        ...(value ? {note: value} : {}),
      })
    } else if (value) {
      this._mutate('', 'POST', {reason: value})
    } else {
      this._error = this._('Enter a comment.')
      focusCompanionMessage(this, '#comment-error')
    }
  }

  async _mutate(suffix, method, body) {
    if (this._busy) return
    this._saved = false
    if (await this._request(method, suffix, body)) {
      this._saved = true
      focusCompanionMessage(this, '#comment-saved')
    } else if (this._error) {
      focusCompanionMessage(this, '#comment-error')
    }
  }

  _focusThread() {
    const root = this.renderRoot
    const target =
      root.querySelector('#show-comments') ?? root.querySelector('#disagree')
    target?.focus()
  }

  async _request(method = 'GET', suffix = '', body) {
    if (this._busy) return false
    const {id} = this.item
    const {auth} = this.appState
    const session = auth?.session
    const read = method === 'GET' ? new AbortController() : null
    this._read = read
    const itemPath = companionItemPath(id)
    const path =
      method === 'GET' ? itemPath : `${itemPath}/disagreements${suffix}`
    const withdrawnId =
      method === 'DELETE'
        ? this._comments?.find(
            comment => comment.mine && comment.state === 'open'
          )?.id
        : undefined
    const isCurrent = () =>
      !read?.signal.aborted &&
      id === this.item.id &&
      auth === this.appState.auth &&
      session === auth?.session
    this._busy = true
    this._error = ''
    try {
      const result = await companionRequest(auth, path, {
        method,
        body,
        signal: read?.signal,
      })
      if (!isCurrent() || !this.isConnected) return false
      if (method === 'GET') {
        if (this.disagreements) return false
        this._mergeComments(result.disagreements ?? [])
        this._capabilities = result.discussion
      } else {
        if (method === 'DELETE') {
          this._comments = this._comments.filter(
            comment => comment.id !== withdrawnId || comment.state !== 'open'
          )
        } else {
          this._mergeComments([result.disagreement], {fullSnapshot: false})
        }
        this._show = true
        this._setDraftDirty(false)
        this._form = null
        this._draftText = ''
        this._refreshDetail = !this.disagreements
        fireEvent(this, 'companion:discussion-changed', {id})
      }
      return true
    } catch (error) {
      if (isCurrent() && this.isConnected) {
        const disagreement = error.disagreement
        if (
          error.status === 409 &&
          this._form?.mode === 'resolve' &&
          disagreement?.id === this._form.comment.id
        ) {
          this._mergeComments([disagreement], {fullSnapshot: false})
          const comment = this._comments.find(row => row.id === disagreement.id)
          this._form = {...this._form, comment}
          this._error = this._(
            'The comment changed. Review the updated reason before resolving it.'
          )
        } else {
          this._error = companionErrorMessage(error, this._.bind(this))
        }
      }
      return false
    } finally {
      if (this._read === read) this._read = null
      if (isCurrent()) this._busy = false
    }
  }

  _mergeComments(comments, {fullSnapshot = true} = {}) {
    const previous = new Map(
      this._comments?.map(comment => [comment.id, comment])
    )
    const merged = fullSnapshot ? new Map() : previous
    for (const comment of comments) {
      const existing = previous.get(comment.id)
      // Resolution can change the row without bumping its reason revision.
      const keepExisting =
        existing &&
        ((existing.revision ?? 0) > (comment.revision ?? 0) ||
          (existing.state === 'resolved' && comment.state === 'open'))
      merged.set(comment.id, keepExisting ? existing : comment)
    }
    this._comments = [...merged.values()]
  }
}

customElements.define(
  'grampsjs-companion-disagreements',
  GrampsjsCompanionDisagreements
)
