import {css, html, LitElement} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {companionItemPath, companionRequest} from '../companionApi.js'
import {companionErrorMessage, companionStyles} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'

const commentableStates = new Set([
  'pending',
  'tentative',
  'parked',
  'applied',
  'validated',
])

class GrampsjsCompanionDisagreements extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      item: {attribute: false},
      disagreements: {attribute: false},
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

  get _canComment() {
    return !this.item.mine && commentableStates.has(this.item.state)
  }

  willUpdate(changed) {
    if (
      (changed.has('item') && changed.get('item')?.id !== this.item.id) ||
      (changed.has('appState') &&
        changed.get('appState')?.auth !== this.appState.auth)
    ) {
      this._comments = undefined
      this._show = false
      this._form = null
      this._busy = false
      this._error = ''
    }
    // Detail seeds the thread. The comment endpoints own it once it is shown,
    // so a concurrent agreement refresh cannot restore older comments.
    if (!this._comments && Array.isArray(this.disagreements)) {
      this._comments = this.disagreements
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
      ${this._canComment
        ? html`<md-outlined-button
            id="disagree"
            aria-expanded=${this._form?.mode === 'edit'}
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
      ${comment.mine && this._canComment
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
      ${this.appState.permissions?.canEdit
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
        .value=${resolving ? '' : this._form.comment?.reason ?? ''}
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
    if (this._show && !this._comments) await this._request()
  }

  async _startComment(event) {
    const trigger = event.currentTarget
    if (!this._comments && !(await this._request())) return
    if (!this._canComment) return
    this._show = true
    this._openForm(
      'edit',
      this._comments.find(comment => comment.mine && comment.state === 'open'),
      trigger
    )
  }

  async _openForm(mode, comment, trigger) {
    if (this._busy || this._form) return
    this._error = ''
    this._form = {mode, comment, trigger}
    await this.updateComplete
    this.renderRoot.querySelector('textarea')?.focus()
  }

  async _cancel() {
    const {trigger} = this._form
    this._form = null
    this._error = ''
    await this.updateComplete
    trigger.focus()
  }

  _submit(event) {
    event.preventDefault()
    if (this._busy || !this._form) return
    const value = event.currentTarget.querySelector('textarea').value.trim()
    if ([...value].length > 500) {
      this._error = this._('Use 500 characters or fewer.')
      return
    }
    const {mode, comment} = this._form
    if (mode === 'resolve') {
      this._mutate(
        `/${encodeURIComponent(comment.id)}/resolve`,
        'POST',
        value ? {note: value} : {}
      )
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
    const itemPath = companionItemPath(id)
    const path =
      method === 'GET' ? itemPath : `${itemPath}/disagreements${suffix}`
    const isCurrent = () => id === this.item.id && auth === this.appState.auth
    this._busy = true
    this._error = ''
    try {
      const result = await companionRequest(auth, path, {method, body})
      if (!isCurrent() || !this.isConnected) return false
      if (method === 'GET') {
        this._comments = result.disagreements ?? []
      } else {
        this._updateComments(method, result?.disagreement)
        this._show = true
        this._form = null
      }
      return true
    } catch (error) {
      if (isCurrent() && this.isConnected) {
        this._error = companionErrorMessage(error, this._.bind(this))
      }
      return false
    } finally {
      if (isCurrent()) this._busy = false
    }
  }

  _updateComments(method, disagreement) {
    if (method === 'DELETE') {
      this._comments = this._comments.filter(
        comment => !(comment.mine && comment.state === 'open')
      )
    } else if (this._comments.some(comment => comment.id === disagreement.id)) {
      this._comments = this._comments.map(comment =>
        comment.id === disagreement.id ? disagreement : comment
      )
    } else {
      this._comments = [...this._comments, disagreement]
    }
  }
}

customElements.define(
  'grampsjs-companion-disagreements',
  GrampsjsCompanionDisagreements
)
