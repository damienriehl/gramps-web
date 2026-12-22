import {css, html, LitElement} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {companionItemPath, companionRequest} from '../companionApi.js'
import {companionErrorMessage, companionStyles} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'

class GrampsjsCompanionDisagreements extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      item: {attribute: false},
      disagreements: {attribute: false},
      capabilities: {attribute: false},
      _capabilities: {state: true},
      _comments: {state: true},
      _show: {state: true},
      _form: {state: true},
      _busy: {state: true},
      _error: {state: true},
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
        h3 {
          margin-block: 8px;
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
        p {
          margin-block: 6px;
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
        [role='alert'] {
          color: var(--md-sys-color-error);
        }
      `,
    ]
  }

  willUpdate(changed) {
    if (
      (changed.has('item') && changed.get('item')?.id !== this.item.id) ||
      (changed.has('appState') &&
        changed.get('appState')?.auth !== this.appState.auth)
    ) {
      this._comments = undefined
      this._capabilities = undefined
      this._detailKey = null
      this._refreshDetail = false
      this._show = false
      this._form = null
      this._draftText = ''
      this._draftDirty = false
      this._busy = false
      this._error = ''
    }
    if (changed.has('disagreements') && Array.isArray(this.disagreements)) {
      this._mergeComments(this.disagreements)
    }
    if (changed.has('capabilities') && this.capabilities) {
      this._capabilities = this.capabilities
    }
  }

  updated() {
    // Person cards have a summary item. Fetch the detail to obtain the
    // caller's controls, and refresh them after a vote or discussion write.
    if (this._busy || this.disagreements) return
    const {id, revision, state, parked, open_disagreements: count} = this.item
    const key = JSON.stringify([id, revision, state, parked, count])
    if (this._refreshDetail || key !== this._detailKey) {
      this._detailKey = key
      this._refreshDetail = false
      this._request()
    }
  }

  render() {
    const comments =
      this.disagreements || this._show ? this._comments ?? [] : []
    const open = comments.filter(comment => comment.state === 'open')
    const resolved = comments.filter(comment => comment.state === 'resolved')
    const showSection =
      comments.length || this._show || this._form || this._error
    return html`
      ${this._capabilities?.can_post
        ? html`<md-outlined-button
            id="disagree"
            aria-expanded=${this._form?.mode === 'post'}
            ?disabled=${this._busy || !!this._form}
            @click=${this._startComment}
            >${this._('Disagree')}</md-outlined-button
          >`
        : ''}
      ${!this.disagreements
        ? html`<md-text-button
            id="show-comments"
            aria-expanded=${!!this._show}
            ?disabled=${this._busy || !!this._form}
            @click=${this._toggleComments}
            >${this._('Disagreements')}</md-text-button
          >`
        : ''}
      ${showSection
        ? html`<section aria-labelledby="comments-heading">
            <h3 id="comments-heading" tabindex="-1">
              ${this._('Disagreements')}
            </h3>
            ${this._form ? this._renderForm() : ''}
            ${this._error ? html`<p role="alert">${this._error}</p>` : ''}
            ${this._show && this._comments && !comments.length && !this._form
              ? html`<p>${this._('No disagreements yet.')}</p>`
              : ''}
            ${open.length
              ? html`<ul>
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
          </section>`
        : ''}
    `
  }

  _renderComments(comments) {
    return repeat(
      comments,
      comment => comment.id,
      comment => html`<li>
        <strong>${comment.author || this._('A relative')}</strong>
        · ${this._renderDate(comment.created_at)}
        <p id="reason-${comment.id}">${comment.reason}</p>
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
    return html`<form @submit=${this._submit}>
      ${resolving
        ? html`<blockquote>${this._form.comment.reason}</blockquote>`
        : html`<p id="comment-help">
            ${this._('This comment does not stop the change.')}
          </p>`}
      <label for="comment-text">
        ${this._(
          resolving ? 'Resolution note (optional)' : 'What looks wrong?'
        )}
      </label>
      <textarea
        id="comment-text"
        rows="3"
        aria-describedby=${resolving
          ? 'comment-limit'
          : 'comment-help comment-limit'}
        ?required=${!resolving}
        ?disabled=${this._busy}
        .value=${this._draftText}
        @input=${event => this._onDraftInput(event.currentTarget.value)}
      ></textarea>
      <span id="comment-limit">${this._('Use 500 characters or fewer.')}</span>
      <div class="controls">
        <md-filled-button type="submit" ?disabled=${this._busy}>
          ${this._(resolving ? 'Mark resolved' : 'Send')}
        </md-filled-button>
        <md-text-button
          data-comment-action="cancel"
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
    if (this._show) await this._request()
  }

  async _startComment(event) {
    const trigger = event.currentTarget
    if (!this._comments && !(await this._request())) return
    if (!this._capabilities?.can_post) return
    this._show = true
    this._openForm('post', null, trigger)
  }

  async _openForm(mode, comment, trigger) {
    if (this._busy || this._form) return
    this._error = ''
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
    const target = trigger.isConnected
      ? trigger
      : this.renderRoot.querySelector('#comments-heading')
    target?.focus()
  }

  _onDraftInput(value) {
    this._draftText = value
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
    const text = event.currentTarget.querySelector('textarea').value
    this._onDraftInput(text)
    const value = text.trim()
    if ([...value].length > 500) {
      this._error = this._('Use 500 characters or fewer.')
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
    }
  }

  async _mutate(suffix, method, body) {
    if (!(await this._request(method, suffix, body))) return
    await this.updateComplete
    this.renderRoot.querySelector('#comments-heading')?.focus()
  }

  async _request(method = 'GET', suffix = '', body) {
    if (this._busy) return false
    const {id} = this.item
    const {auth} = this.appState
    const session = auth?.session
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
      id === this.item.id &&
      auth === this.appState.auth &&
      session === auth?.session
    this._busy = true
    this._error = ''
    try {
      const result = await companionRequest(auth, path, {method, body})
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
