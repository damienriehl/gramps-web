import {css, html, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import {mdiChevronDown, mdiChevronUp} from '@mdi/js'
import {activityDate, activityStyles} from '../activity.js'
import {companionRequest} from '../companionApi.js'
import {
  companionErrorMessage,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {joinAccountKey} from '../companionJoin.js'
import {openQuestionDrafts} from '../identityDraft.js'
import {canOpenPage} from '../routing.js'
import {fireEvent} from '../util.js'
import '../components/GrampsjsIcon.js'
import '../components/GrampsjsPagination.js'
import {GrampsjsView} from './GrampsjsView.js'

const size = 20
const limit = 2000
const requestTimeout = 30_000
const refreshAfterHidden = 5 * 60_000
const strengths = new Map([
  ['weak', 'Weak clue'],
  ['medium', 'Medium clue'],
  ['strong', 'Strong clue'],
])
const scopedToken = error =>
  error.status === 403 && error.code === 'scoped_token'

function bookLink(value) {
  if (!value) return null
  try {
    const url = new URL(value, window.location.href)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

class GrampsjsViewOpenQuestions extends GrampsjsView {
  static get properties() {
    return {
      _list: {state: true},
      _detail: {state: true},
      _message: {state: true},
      _error: {state: true},
      _busy: {state: true},
      _retryWaiting: {state: true},
      _length: {state: true},
    }
  }

  static get styles() {
    return [
      ...GrampsjsView.styles,
      ...activityStyles,
      css`
        :host {
          max-width: 46rem;
          container-type: inline-size;
        }
        h1 {
          margin: 0 0 12px;
          font-size: 1.75rem;
          line-height: 1.25;
        }
        h2,
        h3,
        h4,
        label {
          color: inherit;
          margin: 0;
          font-weight: var(--grampsjs-font-weight-heading);
        }
        h3,
        h4,
        label {
          font-size: 1.0625rem;
        }
        article {
          border-top: 1px solid var(--companion-border);
          padding-block: 12px 20px;
        }
        .intro,
        .closed {
          margin-block: 0 24px;
        }
        .closed {
          margin-top: 32px;
        }
        .toggle {
          display: flex;
          width: calc(100% + 8px);
          max-width: none;
          justify-content: space-between;
          gap: 12px;
          margin-inline: -4px;
          padding-inline: 4px;
          color: inherit;
          line-height: 1.35;
        }
        .toggle:focus-visible {
          outline-offset: -2px;
        }
        .toggle:hover {
          text-decoration: underline;
        }
        grampsjs-icon {
          flex-shrink: 0;
        }
        .question,
        .answer,
        .text {
          white-space: pre-wrap;
        }
        .people,
        .actions {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px 20px;
        }
        a:link,
        a:visited {
          text-decoration: underline;
          text-underline-offset: 3px;
        }
        .comparison {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          background: var(--md-sys-color-surface-container-highest);
          margin-block: 20px;
        }
        .comparison > div {
          padding: 18px;
        }
        .comparison > div:only-child,
        .now {
          grid-column: 1 / -1;
        }
        .comparison > div + .now {
          border-top: 1px solid var(--companion-border);
        }
        .now {
          background: var(--companion-surface);
        }
        .comparison p {
          margin-top: 6px;
          font-size: 1.125rem;
        }
        @container (min-width: 440px) {
          .comparison > div + div:not(.now) {
            border-inline-start: 1px solid var(--companion-border);
          }
        }
        @container (width < 440px) {
          .comparison {
            grid-template-columns: minmax(0, 1fr);
          }
          .comparison > div + div {
            border-top: 1px solid var(--companion-border);
          }
        }
        .detail > section,
        form,
        .guidance {
          margin-top: 24px;
        }
        ul {
          padding-inline-start: 1.25em;
          list-style: disc;
        }
        li {
          margin-top: 10px;
        }
        label {
          min-height: 44px;
        }
        textarea {
          display: block;
          box-sizing: border-box;
          width: 100%;
          resize: vertical;
          font: inherit;
          color: inherit;
          background: var(--md-sys-color-surface);
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 6px;
          padding: 12px;
          margin-block: 8px 12px;
        }
        .send {
          border-radius: 24px;
          padding: 8px 22px;
          background: var(--md-sys-color-on-surface);
          color: var(--md-sys-color-surface);
        }
        .actions button {
          font-weight: var(--grampsjs-font-weight-medium);
        }
        [role='alert'],
        [role='status'] {
          margin-block: 12px;
        }
        [role='alert'] {
          color: var(--md-sys-color-error);
        }
        :focus-visible,
        textarea:focus {
          outline: 2px solid var(--companion-accent);
          outline-offset: 3px;
        }
        grampsjs-pagination {
          --md-icon-button-state-layer-width: 44px;
          --md-icon-button-state-layer-height: 44px;
          --md-icon-button-icon-size: 24px;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._drafts = new Map()
    this._closeDrafts = new Map()
    this._page = 1
  }

  disconnectedCallback() {
    document.removeEventListener('visibilitychange', this._onVisibilityChange)
    this._hiddenAt = null
    // Run the reader reset while the detached instance may still be held.
    this.requestUpdate()
    this.performUpdate()
    super.disconnectedCallback()
  }

  connectedCallback() {
    super.connectedCallback()
    document.addEventListener('visibilitychange', this._onVisibilityChange)
    this._onVisibilityChange()
    this.requestUpdate()
  }

  _onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      this._hiddenAt ??= Date.now()
      return
    }
    const hiddenAt = this._hiddenAt
    this._hiddenAt = null
    if (
      this.active &&
      this._auth &&
      hiddenAt != null &&
      Date.now() - hiddenAt >= refreshAfterHidden
    ) {
      this._refresh = true
      this.requestUpdate()
    }
  }

  shouldUpdate(changed) {
    return (
      !this.isConnected ||
      this.active ||
      changed.has('active') ||
      changed.has('appState')
    )
  }

  willUpdate(changed) {
    const {auth, permissions, path} = this.appState
    const admin = !!permissions?.canEdit
    const reader =
      this.isConnected && canOpenPage(this.appState, 'open-questions')
        ? auth
        : null
    const account = reader ? joinAccountKey(reader) : null
    const changedSession =
      this._auth !== reader ||
      this._session !== reader?.session ||
      this._account !== account
    const changedReader = changedSession || this._admin !== admin
    const id = this.active && reader ? path?.pageId || '' : ''
    const refresh = this._refresh
    this._refresh = false
    if (!changedReader && !changed.has('active') && id === this._id && !refresh)
      return

    if (this._answerUnavailable && (changedReader || id !== this._id)) {
      this._setDraft('')
      this._answerUnavailable = false
    }
    this._returnTo = this._id && !id && !changedReader ? this._id : ''
    if (
      this._busy ||
      changedReader ||
      changed.has('active') ||
      this._returnTo ||
      refresh
    )
      this._list = null
    this._stop()
    if (changedSession) {
      this._clearDrafts()
      this._account = account
      if (account)
        this._drafts = new Map(Object.entries(openQuestionDrafts.read(account)))
    }
    if (changedReader) {
      this._closeDrafts.clear()
      this._page = 1
      this._auth = reader
      this._session = reader?.session
      this._admin = admin
    }
    this._id = id
    this._detail = null
    this._length = this._drafts.get(id)?.length || 0
    this._message = ''
    this._error = ''
    this._errorStatus = null
    this._needsLoad = this.active && !!reader && (!this._list || !!id)
    this.loading = this._needsLoad
  }

  _setDraft(value) {
    if (value) this._drafts.set(this._id, value)
    else this._drafts.delete(this._id)
    if (this._drafts.size)
      openQuestionDrafts.save(this._account, Object.fromEntries(this._drafts))
    else openQuestionDrafts.clear(this._account)
  }

  _clearDrafts() {
    this._drafts.clear()
    if (this._account) openQuestionDrafts.clear(this._account)
  }

  updated(changed) {
    super.updated(changed)
    if (this._needsLoad) {
      this._needsLoad = false
      this._load()
    } else if (
      this.active &&
      this._auth &&
      !this.loading &&
      !this._error &&
      this._returnTo
    ) {
      focusCompanionMessage(this, '[data-return], [data-list]')
      this._returnTo = ''
    }
  }

  _stop() {
    this._request?.abort()
    this._request = null
    clearTimeout(this._retryTimer)
    this._failures = 0
    this._retryWaiting = false
    this._busy = false
  }

  _navigate(id) {
    fireEvent(this, 'nav', {
      path: id ? 'open-questions/' + id : 'open-questions',
      replace: !!this._id,
    })
  }

  _changePage({detail: {page}}) {
    this._stop()
    this._page = page
    this._list = null
    if (this._id) this._navigate('')
    else {
      this._load()
      focusCompanionMessage(this, 'h1')
    }
  }

  async _questionRequest(request, path, options) {
    const {signal} = request
    const auth = this._auth
    const session = auth.session
    signal.throwIfAborted()
    let onAbort
    const aborted = new Promise((resolve, reject) => {
      onAbort = () => reject(signal.reason)
      signal.addEventListener('abort', onAbort, {once: true})
    })
    const timer = setTimeout(() => {
      request.abort(new DOMException('Request timed out', 'TimeoutError'))
    }, requestTimeout)
    try {
      return await Promise.race([
        aborted,
        companionRequest(auth, '/questions' + path, {...options, signal}).catch(
          async error => {
            if (scopedToken(error)) {
              signal.throwIfAborted()
              const previous = auth.accessToken
              // The 401 recovery path does not refresh this stale role.
              const renewed = await auth
                .getValidAccessToken(true, undefined, session)
                .catch(() => null)
              if (renewed && renewed !== previous) error.retryRequired = true
            }
            throw error
          }
        ),
      ])
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
    }
  }

  async _load() {
    if (this._request || this._retryWaiting || !this.active || !this._auth)
      return
    const request = new AbortController()
    this._request = request
    this.loading = true
    this._error = ''
    const read = path => this._questionRequest(request, path)
    try {
      if (!this._list) {
        let list = await read(`?page=${this._page}&size=${size}`)
        request.signal.throwIfAborted()
        if (this._page > 1 && !list.questions.length) {
          this._page = 1
          list = await read(`?page=1&size=${size}`)
          request.signal.throwIfAborted()
        }
        this._list = list
      }
      if (this._id) {
        const path = '/' + encodeURIComponent(this._id)
        const detail = await read(path)
        const all = this._admin ? await read(path + '/answers') : null
        request.signal.throwIfAborted()
        if (detail.question.closed) this._closeDrafts.delete(this._id)
        this._answerUnavailable =
          detail.question.closed && !!this._drafts.get(this._id)
        this._detail = {...detail, all: all?.answers}
        this._updateRow(detail.question, all?.answers.length)
      }
      this._failures = 0
      if (this._id) {
        focusCompanionMessage(this, '[aria-expanded="true"]')
      }
    } catch (error) {
      if (this._request === request) this._showError(error)
    } finally {
      if (this._request === request) {
        this._request = null
        this.loading = false
      }
    }
  }

  _showError(error, action) {
    const retryAuth =
      (error.status === 401 || scopedToken(error)) && error.retryRequired
    this._errorStatus = retryAuth ? null : error.status
    if (retryAuth) {
      this._error = companionErrorMessage(error, this._.bind(this))
    } else if (scopedToken(error)) {
      this._error = this._('Please sign in again.')
    } else if (action === 'answer' && error.name === 'TimeoutError') {
      this._error = this._(
        'Your answer may have been sent. It is safe to send it again.'
      )
    } else if (error.status === 503 || (error.status === 404 && !this._list)) {
      if (error.status === 404) this._closeDrafts.clear()
      this._error = this._('Open questions are not available right now.')
    } else if (error.status === 404 && this._id && this._list) {
      this._closeDrafts.delete(this._id)
      this._answerUnavailable = !!this._drafts.get(this._id)
      this._error = this._('This question is no longer available.')
      this._detail = null
      const questions = this._list.questions.filter(q => q.id !== this._id)
      this._list = {
        ...this._list,
        questions,
        total:
          this._list.total - (this._list.questions.length - questions.length),
      }
    } else {
      const answerLimited =
        action === 'answer' &&
        error.status === 409 &&
        error.code === 'answer_limit'
      if (action && error.status === 409 && !answerLimited) this._detail = null
      if (error.status === 401 || error.status === 403) {
        this._clearDrafts()
        this._closeDrafts.clear()
        this._answerUnavailable = false
        this._detail = null
        this._list = null
      }
      this._error =
        error.status === 403
          ? this._('No access')
          : error.status === 401
          ? this._('Sign in again to see open questions.')
          : answerLimited
          ? this._('You have already sent many answers to this question.')
          : error.status === 409
          ? this._('This question changed. Please check it again.')
          : action === 'answer' &&
            error.status === 429 &&
            error.code !== 'member_break'
          ? this._(
              'Too many answers in a short time. Please try again in a moment.'
            )
          : error.status === 422 || error.status === 429 || error.retryRequired
          ? companionErrorMessage(error, this._.bind(this))
          : this._('Could not reach the site. Try again.')
      this._failures += 1
      if (this._failures > 1) {
        this._retryWaiting = true
        this._retryTimer = setTimeout(() => {
          this._retryWaiting = false
        }, 1000 * 2 ** Math.min(this._failures - 2, 6))
      }
    }
    focusCompanionMessage(this, '#question-error')
  }

  _updateRow(question, count) {
    this._list = {
      ...this._list,
      questions: this._list.questions.map(q =>
        q.id === question.id
          ? {...q, ...question, ...(this._admin && {answer_count: count})}
          : q
      ),
    }
  }

  async _post(action, body) {
    if (this._request || this._retryWaiting || !this._detail) return
    const request = new AbortController()
    this._request = request
    this._busy = true
    this._message = ''
    this._error = ''
    try {
      const result = await this._questionRequest(
        request,
        `/${encodeURIComponent(this._id)}/${action}`,
        {method: 'POST', body}
      )
      request.signal.throwIfAborted()
      const {question, answers, all} = this._detail
      if (action === 'answer') {
        const add = rows =>
          rows.some(row => row.id === result.answer.id)
            ? rows
            : [...rows, result.answer]
        this._detail = {
          ...this._detail,
          answers: add(answers),
          all: all && add(all),
        }
        this._setDraft('')
        this._length = 0
        this._message = this._('Answer sent. An admin will read it.')
      } else {
        this._detail = {
          ...this._detail,
          question: {...question, closed: result.closed},
        }
        this._closeDrafts.delete(this._id)
        this._message = this._(
          result.closed ? 'Question closed.' : 'Question reopened.'
        )
      }
      this._updateRow(this._detail.question, this._detail.all?.length)
      this._failures = 0
      focusCompanionMessage(this, '#question-status')
    } catch (error) {
      if (this._request === request) this._showError(error, action)
    } finally {
      if (this._request === request) {
        this._request = null
        this._busy = false
      }
    }
  }

  renderContent() {
    if (!this.isConnected || !this.active) return nothing
    if (!this._auth) return html`<p>${this._('No access')}</p>`
    if (
      !this._detail &&
      this._error &&
      (this._errorStatus === 503 || (this._errorStatus === 404 && !this._list))
    ) {
      return this._renderError()
    }
    const questions = this._list?.questions ?? []
    const selected = this._detail?.question
    const outside = this._id && !questions.some(q => q.id === this._id)
    const rows = outside && selected ? [selected] : questions
    const open = rows.filter(q => !q.closed)
    const closed = rows.filter(q => q.closed)
    return html`
      <h1
        tabindex="-1"
        ?data-list=${this._returnTo &&
        !questions.some(q => q.id === this._returnTo)}
      >
        ${this._('Open questions')}
      </h1>
      <p class="intro">
        ${this._(
          'Some things about our family are still uncertain. If you remember something or have a document, tell us.'
        )}
      </p>
      ${this.loading
        ? html`<p role="status">${this._('Loading…')}</p>`
        : nothing}
      ${!this._detail && (this._error || this._answerUnavailable)
        ? this._renderError()
        : nothing}
      ${outside
        ? html`<button
            type="button"
            data-back
            @click=${() => this._navigate('')}
          >
            ${this._('Back to open questions')}
          </button>`
        : nothing}
      ${!this.loading && !this._error && !open.length && !outside
        ? html`<p role="status">${this._('No open questions right now.')}</p>`
        : nothing}
      ${repeat(
        open,
        q => q.id,
        q => this._renderQuestion(q)
      )}
      ${closed.length
        ? html`
            <h2 class="closed">${this._('Closed questions')}</h2>
            ${repeat(
              closed,
              q => q.id,
              q => this._renderQuestion(q)
            )}
          `
        : nothing}
      ${this._list?.total > size && !outside
        ? html` <grampsjs-pagination
            .appState=${this.appState}
            .page=${this._page}
            .pageSize=${size}
            .pages=${Math.ceil(this._list.total / size)}
            .total=${this._list.total}
            @page:changed=${this._changePage}
          >
          </grampsjs-pagination>`
        : nothing}
    `
  }

  _renderError() {
    const message =
      this._error || this._('This question is no longer available.')
    return html`
      <p id="question-error" role="alert" tabindex="-1">${message}</p>
      ${this._answerUnavailable
        ? html`<label for="answer">${this._('What do you know?')}</label>
            <p class="muted" id="copy-answer-hint">
              ${this._('You can copy your text.')}
            </p>
            <textarea
              id="answer"
              rows="5"
              readonly
              aria-describedby="copy-answer-hint"
              .value=${this._drafts.get(this._id)}
            ></textarea>`
        : nothing}
      ${!this._detail &&
      this._error &&
      ![401, 403, 404].includes(this._errorStatus)
        ? html`<button
            type="button"
            ?disabled=${this._retryWaiting}
            @click=${this._load}
          >
            ${this._('Retry')}
          </button>`
        : nothing}
    `
  }

  _renderQuestion(q) {
    const expanded = this._id === q.id
    const toggle = html`
      <button
        type="button"
        class="toggle"
        aria-expanded=${expanded}
        ?data-return=${this._returnTo === q.id}
        @click=${() => this._navigate(expanded ? '' : q.id)}
      >
        <span>${q.title}</span>
        <grampsjs-icon
          aria-hidden="true"
          color="currentColor"
          .path=${expanded ? mdiChevronUp : mdiChevronDown}
        ></grampsjs-icon>
      </button>
    `
    const count = q.answer_count ?? this._detail?.all?.length
    return html`
      <article>
        ${q.closed ? html`<h3>${toggle}</h3>` : html`<h2>${toggle}</h2>`}
        <p class="question">${q.question}</p>
        ${this._admin && count != null
          ? html`<p class="muted">
              ${this._(count === 1 ? '1 answer' : '%s answers', count)}
            </p>`
          : nothing}
        ${expanded && this._detail ? this._renderDetail(q) : nothing}
      </article>
    `
  }

  _renderDetail(q) {
    const {tree_said: tree, book_says: book, shown_now: now, clues, people} = q
    const side = (label, value, current = false) =>
      value?.trim()
        ? html` <div class=${current ? 'now' : ''}>
            <strong>${this._(label)}</strong>
            <p class="text">${value}</p>
          </div>`
        : nothing
    const heading = label =>
      q.closed
        ? html`<h4>${this._(label)}</h4>`
        : html`<h3>${this._(label)}</h3>`
    const section = (label, value) =>
      value?.trim()
        ? html` <section>
            ${heading(label)}
            <p class="text">${value}</p>
          </section>`
        : nothing
    return html`
      <div class="detail">
        ${people.length
          ? html`<div class="people">
              ${people.map(person =>
                person.handle && person.tree_id
                  ? html`<a href="/person/${encodeURIComponent(person.tree_id)}"
                      >${person.name}</a
                    >`
                  : html`<span>${person.name}</span>`
              )}
            </div>`
          : nothing}
        ${tree?.trim() || book?.trim() || now?.trim()
          ? html` <div class="comparison">
              ${side('Our tree said', tree)} ${side('The book says', book)}
              ${side('What the site shows now', now, true)}
            </div>`
          : nothing}
        ${clues.length
          ? html`<section>
              ${heading('Clues')}
              <ul>
                ${clues.map(clue => {
                  const label = strengths.get(clue.strength)
                  const link = bookLink(clue.link)
                  return html`<li>
                    <strong>${label ? this._(label) : clue.strength}</strong>
                    <p class="text">${clue.text}</p>
                    ${link
                      ? html`<a
                          href=${link}
                          target="_blank"
                          rel="noopener noreferrer"
                          >${this._('See the family book')}</a
                        >`
                      : nothing}
                  </li>`
                })}
              </ul>
            </section>`
          : nothing}
        ${section('What the clues suggest', q.points_to)}
        ${section('What would settle it', q.would_settle)}
        ${q.closed ? nothing : this._renderAnswerForm()}
        ${this._message
          ? html`<p id="question-status" tabindex="-1" role="status">
              ${this._message}
            </p>`
          : nothing}
        ${this._error || this._answerUnavailable
          ? this._renderError()
          : nothing}
        ${this._renderAnswers(heading)}
        <p class="guidance muted">
          ${this._(
            "To change a date or name, open the person's page and suggest it there."
          )}
        </p>
        ${this._admin ? this._renderAdmin(q) : nothing}
      </div>
    `
  }

  _renderAnswerForm() {
    return html`
      <form
        @submit=${event => {
          event.preventDefault()
          const text = event.currentTarget.elements.answer.value.trim()
          if (text) this._post('answer', {text})
          else event.currentTarget.elements.answer.focus()
        }}
      >
        <label for="answer">${this._('What do you know?')}</label>
        <p class="muted" id="hint">
          ${this._('For example: who told you, or what the document says.')}
        </p>
        <textarea
          id="answer"
          name="answer"
          required
          rows="5"
          maxlength=${limit}
          aria-describedby="hint"
          ?readonly=${this._busy}
          .value=${this._drafts.get(this._id) ?? ''}
          @input=${event => {
            const {value} = event.target
            this._setDraft(value)
            this._length = value.length
            this._message = ''
            this._error = ''
          }}
        ></textarea>
        <div class="actions">
          <button
            class="send"
            type="submit"
            ?disabled=${this._busy || this._retryWaiting}
          >
            ${this._('Send answer')}
          </button>
          ${this._length >= limit - 200
            ? html`<span class="muted"
                >${this._('%s of %s characters', this._length, limit)}</span
              >`
            : nothing}
        </div>
      </form>
    `
  }

  _renderAnswers(heading) {
    const {answers, all} = this._detail
    const rows = all ?? answers
    if (!rows.length) return nothing
    return html`<section>
      ${heading(all ? 'All answers' : 'Your answers')}
      <ul>
        ${rows.map(
          answer => html`<li>
            <strong>${answer.author}</strong>
            <time class="muted" datetime=${answer.at}
              >${activityDate(this.appState, answer.at)}</time
            >
            <p class="answer">${answer.text}</p>
          </li>`
        )}
      </ul>
    </section>`
  }

  _renderAdmin(q) {
    const disabled = this._busy || this._retryWaiting
    if (q.closed)
      return html` <button
        type="button"
        ?disabled=${disabled}
        @click=${() => this._post('reopen', {})}
      >
        ${this._('Reopen question')}
      </button>`
    const draft = this._closeDrafts.get(this._id)
    if (!draft)
      return html` <button
        id="close"
        type="button"
        aria-expanded="false"
        ?disabled=${disabled}
        @click=${() => {
          this._closeDrafts.set(this._id, {outcome: '', source: ''})
          this.requestUpdate()
          focusCompanionMessage(this, '#outcome')
        }}
      >
        ${this._('Close question')}
      </button>`
    return html`
      <form
        @submit=${event => {
          event.preventDefault()
          const {outcome, source} = event.currentTarget.elements
          if (!outcome.value.trim()) outcome.focus()
          else if (!source.value.trim()) source.focus()
          else
            this._post('close', {
              outcome: outcome.value.trim(),
              source: source.value.trim(),
            })
        }}
      >
        <label for="outcome">${this._('Outcome')}</label>
        <textarea
          id="outcome"
          name="outcome"
          rows="3"
          maxlength=${limit}
          required
          ?readonly=${this._busy}
          .value=${draft.outcome}
          @input=${event => {
            draft.outcome = event.target.value
          }}
        ></textarea>
        <label for="source">${this._('Source')}</label>
        <textarea
          id="source"
          name="source"
          rows="2"
          maxlength=${limit}
          required
          ?readonly=${this._busy}
          .value=${draft.source}
          @input=${event => {
            draft.source = event.target.value
          }}
        ></textarea>
        <div class="actions">
          <button type="submit" ?disabled=${disabled}>
            ${this._('Close question')}
          </button>
          <button
            type="button"
            ?disabled=${this._busy}
            @click=${() => {
              this._closeDrafts.delete(this._id)
              this.requestUpdate()
              focusCompanionMessage(this, '#close')
            }}
          >
            ${this._('Cancel')}
          </button>
        </div>
      </form>
    `
  }
}

customElements.define('grampsjs-view-open-questions', GrampsjsViewOpenQuestions)
