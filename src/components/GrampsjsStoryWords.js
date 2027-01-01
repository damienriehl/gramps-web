import {css, html, LitElement, nothing} from 'lit'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {
  discard,
  draftAccount,
  draftFor,
  hasDraft,
  newDraft,
  remember,
  watchDraft,
} from '../recordings/drafts.js'
import {
  RecordingsError,
  recordingsRequest,
  storyPath,
} from '../recordings/api.js'
import {clock} from '../recordings/format.js'
import {isInterview, questionWords} from '../recordings/interview.js'
import {clockStarts, playableTakes, takeId} from '../recordings/playback.js'
import {recordingStyles} from '../recordings/styles.js'
import {
  correctedSegments,
  correctTranscript,
  paragraphText,
  paragraphs,
  readTranscript,
} from '../recordings/transcript.js'
import {storyProblem} from './storyProblem.js'
import {fireEvent, intlLocale} from '../util.js'

// The translation helper replaces %s repeatedly. Insert names last so that
// a name containing %s or a replacement pattern like $& stays literal.
export const withWriter = (sentence, name) =>
  sentence.replace('{name}', () => name)

const removedWriter = writer =>
  writer.person === null && writer.name === 'Someone'

export function writerNames(writers, someone) {
  const names = writers
    .filter(writer => !removedWriter(writer))
    .map(writer => writer.name)
  if (writers.some(removedWriter)) names.push(someone)
  return names
}

class GrampsjsStoryWords extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      story: {attribute: false},
      removalGuard: {attribute: false},
      interview: {type: Boolean},
      _open: {state: true},
      _takes: {state: true},
      _interrupted: {state: true},
      _loadError: {state: true},
      _draft: {state: true},
      _saved: {state: true},
      _removal: {state: true},
    }
  }

  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: block;
          line-height: 1.6;
        }
        #words {
          container-type: inline-size;
          max-height: 60vh;
          overflow: auto;
          overflow-anchor: none;
          scrollbar-gutter: stable;
          padding: 0 6px;
          scroll-behavior: auto;
        }
        #words[data-more] {
          border-bottom: 2px solid var(--recording-line);
        }
        #words button[data-clipped] {
          opacity: 0;
          pointer-events: none;
        }
        #words.editing {
          max-height: none;
          overflow: visible;
        }
        .source {
          align-items: center;
        }
        .source button {
          align-self: start;
          flex-basis: 15em;
          justify-content: flex-start;
          min-width: 0;
        }
        .source button,
        button.correct,
        button.remove {
          margin-inline-start: 0;
        }
        .correct ~ [role='status'] {
          align-self: center;
        }
        .actions {
          scroll-margin-block: 4rem 1rem;
        }
        .actions button.main {
          min-height: 52px;
          font-size: 1.0625rem;
          border-radius: 26px;
        }
        .actions [role='alert']:focus {
          outline: 3px solid var(--md-sys-color-primary);
        }
        #removal {
          grid-template-columns: minmax(0, 1fr);
          margin-block-start: 16px;
        }
        #removal,
        #removal [tabindex],
        #removal button,
        button.remove {
          scroll-margin-block: calc(var(--grampsjs-app-bar-height, 64px) + 8px)
            8px;
        }
        #removal h4 {
          margin: 0;
        }
        #removal button.plain {
          justify-self: start;
          margin-inline-start: 0;
        }
        #removal [tabindex]:focus {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 3px;
        }
        #words:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
        }
        p,
        h4 {
          margin: 12px 0;
        }
        .paragraph {
          display: grid;
          grid-template-columns: 4.75em minmax(0, 1fr);
          align-items: baseline;
        }
        @container (max-width: 16em) {
          .paragraph {
            grid-template-columns: minmax(0, 1fr);
          }
        }
        button.time {
          justify-self: start;
          margin-inline-start: 0;
          min-height: 44px;
          min-width: 44px;
          padding: 4px 8px;
          font-variant-numeric: tabular-nums;
        }
        textarea {
          display: block;
          width: 100%;
          box-sizing: border-box;
          min-height: 44px;
          padding: 8px;
          font: inherit;
          color: inherit;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 8px;
          background: transparent;
          resize: none;
          overflow: hidden;
          field-sizing: content;
        }
        textarea:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
        }
        [aria-current] {
          background: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
          text-decoration: underline;
          text-underline-offset: 0.2em;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._open = false
    this._resize = new ResizeObserver(() => {
      this._follow()
      this._edge()
    })
    this._logout = () => {
      this._request?.abort()
      this._removal = null
      this._removalWordsHeight = null
      this._open = false
      this._draft = null
      this._takes = null
      this._saved = false
    }
    this._readingBlocked = ({detail}) => {
      if (detail.auth === this.appState.auth && this._open) this.requestUpdate()
    }
    this._resumeReading = ({detail}) => {
      if (!this._open || detail.auth !== this.appState.auth) return
      if (this._interrupted && !this._pendingRemoval) this._load()
      else this.requestUpdate()
    }
  }

  get _dirty() {
    const draft = this._draft
    return draft && draftFor(draft.story, draft.take.take) === draft
  }

  disconnectedCallback() {
    this._unwatch?.()
    this._resize.disconnect()
    this._request?.abort()
    if (this._removal?.busy && this._pendingRemoval)
      this._removal = this._removalRetry(this._pendingRemoval)
    window.removeEventListener('user:loggedout', this._logout)
    window.removeEventListener('reading:blocked', this._readingBlocked)
    window.removeEventListener('reading:resumed', this._resumeReading)
    super.disconnectedCallback()
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('user:loggedout', this._logout)
    window.addEventListener('reading:blocked', this._readingBlocked)
    window.addEventListener('reading:resumed', this._resumeReading)
    if (this._open && !this._pendingRemoval) {
      this._takes = null
      this._load()
    }
  }

  get _pendingRemoval() {
    const pending = this.removalGuard?.pending
    return pending?.storyId === this.story?.id ? pending : null
  }

  // An open copy of the reader must drop its old words too.
  removalChanged() {
    this._request?.abort()
    this._takes = null
    this._draft = null
    const pending = this._pendingRemoval
    this._removal =
      pending && this.appState.permissions?.canEdit
        ? this._removalRetry(pending)
        : null
    if (this._open && !pending) this._load()
  }

  _removalRetry(action) {
    const {take, writer, account, storyId, conflict, closed} = action
    return {
      take,
      writer,
      account,
      storyId,
      conflict,
      closed,
      retry: true,
      error: this._(
        'No connection. Please check again whether it was removed.'
      ),
    }
  }

  willUpdate(changed) {
    if (changed.has('story') || changed.has('_takes') || changed.has('_draft'))
      this._clearWordsSpace()
    if (changed.has('_takes') || changed.has('_draft'))
      this._automatic = new Set()
    if (
      !changed.has('appState') &&
      !changed.has('story') &&
      !changed.has('interview') &&
      !changed.has('_open')
    )
      return
    const {auth} = this.appState
    const account = draftAccount(auth)
    const session = auth?.session
    const switched = account !== this._account
    const changedSession =
      switched || auth !== this._auth || session !== this._session
    // Keep an unanswered removal when the reader is hidden or opened again.
    const toggled =
      changed.has('_open') && !this._removal?.busy && !this._removal?.retry
    if (
      changedSession ||
      changed.has('story') ||
      changed.has('interview') ||
      toggled
    ) {
      this._account = account
      this._auth = auth
      this._session = session
      this._request?.abort()
      const pending = this._pendingRemoval
      this._removal =
        pending &&
        account === pending.account &&
        this.appState.permissions?.canEdit
          ? this._removalRetry(pending)
          : null
      this._removalWordsHeight = null
      this._takes = null
      this._draft = null
      this._current = null
      this._saved = false
      this._interrupted = false
      this._loadError = null
      this._following = true
      if (switched || changed.has('story')) {
        this._position = null
        if (switched) this._open = false
        if (hasDraft(this.story.id)) this._open = true
      }
      if (this._open) {
        if (!pending) this._load()
        else if (this._removal && !changedSession && changed.has('story'))
          this._checkRemoval()
        fireEvent(this, 'story-words:prepare', {})
      }
    }
  }

  async _load(checkingRemoval = false) {
    if (!checkingRemoval && this._pendingRemoval) return false
    this._request?.abort()
    if (!checkingRemoval) this._removal = null
    const request = new AbortController()
    this._request = request
    this._loadError = null
    this._interrupted = false
    const {auth} = this.appState
    const session = auth?.session
    const {story, _account: account} = this
    const current = () =>
      !request.signal.aborted &&
      story === this.story &&
      this._isReader(auth, session, account)
    try {
      const {takes, can_correct: canCorrect} = await readTranscript(
        auth,
        story.id,
        request.signal,
        account
      )
      if (!current()) return
      const byId = new Map(takes.map(take => [take.take, take]))
      const starts = clockStarts(story, this.interview)
      this._takes = playableTakes(story).flatMap(item => {
        const take = byId.get(takeId(item))
        if (!take || !starts.has(take.take)) return []
        return [
          {
            can_correct: canCorrect,
            ...take,
            offset: starts.get(take.take),
            duration: item.duration_ms ?? 0,
            groups: paragraphs(take.segments ?? []),
          },
        ]
      })
      for (const take of this._takes) {
        if (take.groups.length || take.can_correct)
          fireEvent(this, 'story-words:prepare', {take: take.take})
      }
      this._restore()
    } catch (error) {
      if (!current()) return false
      if (checkingRemoval) throw error
      this._interrupted = Boolean(auth?.readingBlock)
      if (!this._interrupted)
        this._loadError =
          error?.code === 'missing_removals'
            ? 'The words are being checked. Please try again in a few minutes.'
            : "The words didn't load."
    }
    return current()
  }

  _isReader(auth, session, account) {
    return (
      auth === this.appState.auth &&
      session === auth?.session &&
      !session?.signal?.aborted &&
      account === auth?.claims?.sub
    )
  }

  _breakMessage() {
    const block = this.appState.auth?.readingBlock
    if (block?.code !== 'member_break') return nothing
    if (!block.until) return this._('Please take a short break.')
    const time = new Date(block.until).toLocaleTimeString(
      intlLocale(this.appState.i18n?.lang),
      {hour: 'numeric', minute: '2-digit', second: '2-digit'}
    )
    return this._('Please take a short break. You can read again at %s.', time)
  }

  async _retryLoad() {
    const root = this.renderRoot
    const active = document.activeElement
    const focused = root.activeElement
    const load = this._load()
    const {signal} = this._request
    if (!(await load)) return
    await this.updateComplete
    if (signal.aborted) return
    // The retry button disappears during loading, which can leave focus on body.
    if (
      document.activeElement !== document.body &&
      (document.activeElement !== active || root.activeElement !== focused)
    )
      return
    const selector = this._loadError
      ? '[role=alert]'
      : this._draft
      ? 'textarea'
      : '#words'
    root.querySelector(selector)?.focus({preventScroll: true})
  }

  render() {
    return html`
      <button
        class="plain"
        type="button"
        aria-expanded=${this._open}
        @click=${() => {
          this._open = !this._open
        }}
      >
        ${this._(this._open ? 'Hide the words' : 'Read along')}
      </button>
      ${this._open ? this._renderWords() : nothing}
    `
  }

  _renderWords() {
    if (!this._takes && this._pendingRemoval) {
      if (this._removal && this.appState.permissions?.canEdit)
        return this._removal.closed
          ? this._removeButton(this._removal.take)
          : this._renderRemoval()
      return html`<p>
        ${this._(
          'The words are being checked. Please try again in a few minutes.'
        )}
      </p>`
    }
    const message = this._breakMessage()
    if (!this._takes && message !== nothing) return html`<p>${message}</p>`
    if (this._interrupted) return nothing
    if (this._loadError)
      return html`
        <p role="alert" tabindex="-1">${this._(this._loadError)}</p>
        <button type="button" @click=${this._retryLoad}>
          ${this._('Try again')}
        </button>
      `
    if (!this._takes)
      return html`<p role="status">${this._('Getting the words…')}</p>`
    const sources = this._takes.map(take => this._source(take))
    const common =
      sources.every(source => source === sources[0]) &&
      !this._takes.some(take => take.automatic_segments)
    return html`
      ${common && sources[0]
        ? html`<p class="quiet">${sources[0]}</p>`
        : nothing}
      <div
        id="words"
        class=${this._draft ? 'editing' : ''}
        tabindex=${this._draft ? nothing : '0'}
        role="region"
        aria-label=${this._('Read along')}
        @scroll=${this._scrolled}
        @focusin=${event => {
          const button = event.target
          if (button.hasAttribute('data-clipped')) {
            button.removeAttribute('data-clipped')
            button.scrollIntoView({block: 'nearest'})
          }
        }}
      >
        ${this._takes.map(
          (take, index) => html`
            <section>
              ${isInterview(this.story) &&
              (!index ||
                take.question_index !== this._takes[index - 1].question_index)
                ? html`<h4>
                      ${questionWords(
                        {index: take.question_index, text: take.question_text},
                        this._.bind(this)
                      )}
                    </h4>
                    ${take.left_out
                      ? html`<p class="quiet">
                          ${this._('Left out of the story.')}
                        </p>`
                      : nothing}`
                : nothing}
              ${!common && sources[index] && !take.automatic_segments
                ? html`<p class="quiet">${sources[index]}</p>`
                : nothing}
              ${this._note(take)}
              ${this._draft?.take.take === take.take && take.can_correct
                ? this._renderEditor(take)
                : this._renderTake(take)}
              ${take.automatic_segments && !this._pendingRemoval
                ? this._renderSource(take, sources[index])
                : nothing}
              ${take.can_correct || this._canRemove(take)
                ? html`<div class="row">
                    ${take.can_correct && !this._draft
                      ? html`<button
                          class="plain correct"
                          type="button"
                          ?disabled=${this._removal?.busy ||
                          this._removal?.retry}
                          @click=${event =>
                            this._edit(take, event.currentTarget)}
                        >
                          ${this._(
                            take.groups.length
                              ? 'Correct the words'
                              : 'Write it yourself'
                          )}
                        </button>`
                      : nothing}
                    ${this._canRemove(take)
                      ? this._removeButton(take)
                      : nothing}
                    <div role="status">
                      ${this._saved === take.take ? this._('Saved.') : nothing}
                    </div>
                  </div>`
                : nothing}
            </section>
          `
        )}
        <div id="words-space" aria-hidden="true"></div>
      </div>
      ${this._removal &&
      !this._removal.closed &&
      this.appState.permissions?.canEdit &&
      !this._draft
        ? this._renderRemoval()
        : nothing}
    `
  }

  _source(take) {
    if (this._pendingRemoval) return ''
    const names =
      take.changed_by && writerNames(take.changed_by, this._('Someone'))
    if (names?.length) {
      const list = new Intl.ListFormat(intlLocale(this.appState.i18n?.lang))
      return withWriter(this._('Changed by %s.', '{name}'), list.format(names))
    }
    if (take.corrected)
      return withWriter(this._('Changed by %s.', '{name}'), take.corrected.name)
    return take.groups.length
      ? this._('Written automatically, so some words may be wrong.')
      : ''
  }

  _note(take) {
    const editor = take.can_correct && take.earlier_removed
    if (take.state === 'empty')
      return html`<p>
        ${editor
          ? this._(
              'No automatic text, because earlier words were removed. You can write it here.'
            )
          : this._('This part has no text.')}
      </p>`
    if (!take.outdated) return nothing
    return html`<p class="note">
      ${editor
        ? this._(
            "The recording changed after this text was written. New words aren't added automatically, because earlier words were removed. You can add them here."
          )
        : this._(
            'More of this recording arrived after it was corrected. Please check that nothing is missing.'
          )}
    </p>`
  }

  _canRemove(take) {
    return (
      !this._draft &&
      this.appState.permissions?.canEdit &&
      Array.isArray(take.removals) &&
      (take.removals.length || this._canAct(take))
    )
  }

  _canAct(take) {
    return this.story.state === 'saved' && take.corrected
  }

  _removeButton(take) {
    const same = this._removal?.take === take
    return html`<button
      type="button"
      class="plain remove"
      aria-expanded=${same && !this._removal.closed}
      aria-controls="removal"
      ?disabled=${this._removal?.busy || (this._removal?.retry && !same)}
      @click=${() => {
        if (same && !this._removal.closed) return this._closeRemoval()
        this._following = false
        this._removal = same ? {...this._removal, closed: false} : {take}
        return this._showRemoval(
          this._removal.retry ? '[role=alert]' : '#removal-heading'
        )
      }}
    >
      ${this._('Remove something…')}
    </button>`
  }

  _renderRemoval() {
    const {confirming, busy, retry, error, added} = this._removal
    const take = this._takes && this._removal.take
    return html`<section
      id="removal"
      class="sure"
      aria-labelledby="removal-heading"
      @keydown=${event => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        if (busy) return
        if (confirming) this._keep()
        else this._closeRemoval()
      }}
      @focusin=${event => this._revealFocus(event.target)}
    >
      ${take && isInterview(this.story)
        ? html`<h4>
            ${questionWords(
              {index: take.question_index, text: take.question_text},
              this._.bind(this)
            )}
          </h4>`
        : nothing}
      ${confirming
        ? this._confirmation()
        : html`
            <h4 id="removal-heading" tabindex="-1">
              ${this._('What should be removed?')}
            </h4>
            ${error
              ? html`<p role="alert" tabindex="-1">${error}</p>`
              : nothing}
            ${retry
              ? html`
                  <button
                    type="button"
                    aria-disabled=${busy ? 'true' : nothing}
                    @click=${() => this._checkRemoval()}
                  >
                    ${this._('Try again')}
                  </button>
                  ${busy
                    ? html`<p role="status" tabindex="-1">
                        ${this._('Getting the words…')}
                      </p>`
                    : nothing}
                `
              : take && this._choices(take)}
            ${take?.removals?.length
              ? this._renderHistory(take.removals, added, retry)
              : nothing}
            <button
              type="button"
              class="plain"
              ?disabled=${busy}
              @click=${this._closeRemoval}
            >
              ${this._('Close')}
            </button>
          `}
    </section>`
  }

  _choices(take) {
    if (!this._canAct(take) || !Array.isArray(take.removals)) return nothing
    const {removals, corrected} = take
    const second = at => Math.floor(Date.parse(at) / 1000)
    const earlier = !removals.some(
      item => item.kind === 'earlier' && second(item.at) > second(corrected.at)
    )
    const writers = take.changed_by?.filter(
      writer =>
        writer.name &&
        writer.user_id &&
        !removedWriter(writer) &&
        !removals.some(
          item => item.kind === 'name' && item.user_id === writer.user_id
        )
    )
    const choice = (label, index, writer) => html`<button
      type="button"
      class="choice"
      @click=${() => {
        this._removal = {take, writer, index, confirming: true}
        this._showRemoval('#removal-heading')
      }}
    >
      ${label}
    </button>`
    return html`
      ${earlier ? choice(this._('Earlier words'), 0) : nothing}
      ${writers?.map((writer, index) =>
        choice(
          withWriter(this._('Name: %s', '{name}'), writer.name),
          earlier ? index + 1 : index,
          writer
        )
      )}
      <p class="quiet">
        ${this._(
          'To remove something from the words shown now, change them first.'
        )}
      </p>
      <p class="quiet">
        ${this._(
          'Copies made before a removal can still hold the words or the name.'
        )}
      </p>
    `
  }

  _renderHistory(removals, added, hideNames) {
    const pending = removals.some(item => item.state === 'pending')
    return html`
      <h4>${this._('Removals')}</h4>
      ${removals.map((item, index) => {
        const current = index === added
        const date = new Date(item.at).toLocaleDateString(
          intlLocale(this.appState.i18n?.lang),
          {dateStyle: 'long'}
        )
        const line =
          item.kind === 'earlier'
            ? '%s removed earlier words on %s.'
            : '%s removed a name on %s.'
        return html`<p
          role=${current ? 'status' : nothing}
          tabindex=${current ? '-1' : nothing}
          aria-describedby=${current && pending ? 'removal-pending' : nothing}
        >
          ${withWriter(
            this._(line, '{name}', date),
            (!hideNames && item.admin) || this._('An admin')
          )}
        </p>`
      })}
      ${pending
        ? html`<p id="removal-pending">
            ${this._('The other copies still have to be removed.')}
          </p>`
        : nothing}
    `
  }

  _confirmation() {
    const {writer, busy} = this._removal
    return html`
      <p id="removal-heading" tabindex="-1">
        ${busy
          ? this._(writer ? 'Remove name' : 'Remove earlier words')
          : writer
          ? withWriter(
              this._(
                "Remove the name %s? It will say “Someone”. The recording stays, and the name can still appear in other places. This can't be undone.",
                '{name}'
              ),
              writer.name
            )
          : this._(
              "Remove the earlier words? The words shown now stay. The recording stays. This can't be undone."
            )}
      </p>
      <div class="row">
        <button
          type="button"
          class="risky"
          ?disabled=${busy}
          @click=${this._remove}
        >
          ${this._(writer ? 'Remove name' : 'Remove earlier words')}
        </button>
        <button type="button" ?disabled=${busy} @click=${this._keep}>
          ${this._(writer ? 'Keep it' : 'Keep them')}
        </button>
      </div>
      <p role="status" tabindex="-1">${busy ? this._('Removing…') : nothing}</p>
    `
  }

  _revealFocus(target, panel = false) {
    const bounds = target.getBoundingClientRect()
    const header =
      parseFloat(getComputedStyle(target).scrollMarginBlockStart) || 72
    const bottom = window.innerHeight - 8
    if (panel || bounds.top < header || bounds.bottom > bottom)
      target.scrollIntoView({
        block: bounds.height > bottom - header ? 'start' : 'nearest',
        behavior: 'instant',
      })
  }

  async _showRemoval(selector, index = 0) {
    const action = this._removal
    await this.updateComplete
    if (action !== this._removal) return
    const panel = this.renderRoot.querySelector('#removal')
    if (!panel) return
    this._revealFocus(panel, true)
    const target =
      panel.querySelectorAll(selector)[index] ??
      panel.querySelector('#removal-heading')
    if (target === this.renderRoot.activeElement) this._revealFocus(target)
    else target.focus({preventScroll: true})
    return panel
  }

  _keep() {
    if (!this._removal || this._removal.busy) return
    const {take, index} = this._removal
    this._removal = {take}
    this._showRemoval('.choice', index)
  }

  async _closeRemoval() {
    if (!this._removal || this._removal.busy) return
    const {take} = this._removal
    this._removal = this._removal.retry
      ? {...this._removal, closed: true}
      : null
    await this.updateComplete
    const index = this._takes?.indexOf(take)
    const button =
      this.renderRoot
        .querySelectorAll('#words section')
        [index]?.querySelector('.remove') ??
      this.renderRoot.querySelector('button')
    button?.focus({preventScroll: true})
    button?.scrollIntoView({block: 'nearest', behavior: 'instant'})
  }

  async _remove() {
    const action = this._removal
    if (
      !action ||
      action.busy ||
      action.retry ||
      this._draft ||
      this._pendingRemoval
    )
      return
    const {take, writer} = action
    const {story, _auth: auth, _session: session, _account: account} = this
    const {signal} = this._request
    const current = () =>
      !signal.aborted &&
      this._removal === action &&
      this.story === story &&
      this._isReader(auth, session, account) &&
      this._takes.includes(take)
    if (!current() || !account || !this.appState.permissions?.canEdit) return
    action.busy = true
    action.account = account
    action.storyId = story.id
    const area = this.renderRoot.querySelector('#words')
    this._removalWordsHeight = area.clientHeight
    this.requestUpdate()
    this.removalGuard.setPending(action, this)
    this._showRemoval('[role=status]')
    const route = writer ? 'remove-name' : 'remove-earlier'
    const path = storyPath(
      story.id,
      `/takes/${encodeURIComponent(take.take)}/transcript/${route}`
    )
    try {
      const result = await recordingsRequest(auth, path, {
        method: 'POST',
        body: writer ? {user_id: writer.user_id} : {},
        signal,
        account,
      })
      if (!current()) return
      if (
        result.take !== take.take ||
        !Number.isInteger(result.version) ||
        result.version < take.version ||
        !Array.isArray(result.segments) ||
        !Array.isArray(result.removals)
      )
        throw new Error()
      this._replaceTake({corrected: null, ...result})
    } catch (error) {
      if (!current()) return
      if (!error.status || error.status >= 500 || error.status === 409)
        return this._checkRemoval(error)
      return this._finishRemoval(error, false)
    }
    this._finishRemoval()
  }

  async _checkRemoval(problem) {
    const action = this._removal
    const pending = this._pendingRemoval
    const {_auth: auth, _session: session, _account: account} = this
    if (
      !action ||
      !pending ||
      action.account !== account ||
      !this._isReader(auth, session, account) ||
      !this.appState.permissions?.canEdit
    )
      return
    if (!problem) {
      if (action.busy) return
      action.busy = true
      this.requestUpdate()
    }
    const conflict = problem?.status === 409 ? problem : action.conflict
    action.conflict = conflict
    try {
      if (!(await this._load(true)) || this._removal !== action) return
    } catch {
      if (this._removal !== action) return
      this._removal = this._removalRetry(action)
      this.removalGuard.pending = this._removal
      return this._refreshRemoval(true, !action.retry)
    }
    this._finishRemoval(conflict)
  }

  async _refreshRemoval(checkFailed = false, reveal = true) {
    const action = this._removal
    const {_auth: auth, _session: session, _account: account} = this
    const shown =
      reveal &&
      action &&
      this._showRemoval(action.error ? '[role=alert]' : '[role=status]')
    if (
      action !== this._removal ||
      !this.isConnected ||
      !this._isReader(auth, session, account)
    )
      return
    let reload
    fireEvent(this, 'story-words:corrected', {
      id: this.story.id,
      removal: true,
      checkFailed,
      waitForCard: shown
        ? promise => {
            reload = promise
          }
        : undefined,
    })
    if (!reload) return
    const panel = await shown
    if (!panel?.isConnected || action !== this._removal) return

    const area = this.renderRoot.querySelector('#words')
    const top = window.scrollY
    const wordsTop = area?.scrollTop
    const scrolled = () =>
      window.scrollY !== top || area?.scrollTop !== wordsTop
    const interaction = new AbortController()
    const cancel = () => interaction.abort()
    const options = {capture: true, signal: interaction.signal}
    // An event from the initial reveal can arrive after scrollIntoView.
    const onScroll = () => {
      if (scrolled()) cancel()
    }
    window.addEventListener('scroll', onScroll, options)
    area?.addEventListener('scroll', onScroll, options)
    window.addEventListener('keydown', cancel, options)
    window.addEventListener('input', cancel, options)
    this.renderRoot.activeElement?.addEventListener('focusout', cancel, options)
    try {
      if (
        (await reload) &&
        !interaction.signal.aborted &&
        !scrolled() &&
        action === this._removal &&
        panel.isConnected
      )
        this._revealFocus(panel, true)
    } finally {
      cancel()
    }
  }

  _finishRemoval(problem, refresh = true) {
    const {take: previous, writer} = this._removal
    const take = this._takes.find(item => item.take === previous.take)
    const added = take?.removals?.findIndex(
      (item, index) =>
        index >= previous.removals.length &&
        (writer
          ? item.kind === 'name' && item.user_id === writer.user_id
          : item.kind === 'earlier')
    )
    let error
    if (problem)
      error =
        problem.status === 401 || problem.code === 'scoped_token'
          ? this._('Please sign in again.')
          : storyProblem(problem, this._.bind(this))
    else if (added == null || added < 0)
      error = this._("It wasn't removed. You can try again.")
    this._removal =
      !this._draft && (error || (take && this._canRemove(take)))
        ? {take, error, added: error ? undefined : added}
        : null
    this.removalGuard.setPending(null, this)
    if (refresh) this._refreshRemoval()
    if (this._removal) {
      if (!refresh) this._showRemoval(error ? '[role=alert]' : '[role=status]')
    } else {
      this.updateComplete.then(() =>
        this.renderRoot.querySelector('button')?.focus()
      )
    }
  }

  _renderSource(take, source) {
    const shown = this._automatic.has(take)
    return html`
      <div class="row source">
        <span class="quiet">${source}</span>
        ${this._draft
          ? nothing
          : html`<button
              class="plain"
              type="button"
              aria-expanded=${shown}
              @click=${() => this._toggleAutomatic(take, shown)}
            >
              ${this._(
                shown ? 'Hide the automatic words' : 'Show the automatic words'
              )}
            </button>`}
      </div>
      ${shown
        ? html`<h4>
              ${this._('Written automatically, before anyone changed it.')}
            </h4>
            ${paragraphs(take.automatic_segments).map(
              group => html`<p>${paragraphText(group)}</p>`
            )}`
        : nothing}
    `
  }

  _toggleAutomatic(take, shown) {
    this._removalWordsHeight = null
    if (shown) {
      const area = this.renderRoot.querySelector('#words')
      this._closingWords = {top: area.scrollTop, height: area.clientHeight}
      this._automatic.delete(take)
    } else {
      this._clearWordsSpace()
      this._automatic.add(take)
    }
    this.requestUpdate()
  }

  _clearWordsSpace() {
    this._closingWords = null
    this.renderRoot
      .querySelector('#words-space')
      ?.style.removeProperty('height')
  }

  _renderTake(take) {
    if (take.state === 'empty') return nothing
    if (take.state === 'waiting')
      return html`<p>
        ${this._("The words aren't ready yet. Please look again later.")}
      </p>`
    if (take.state === 'failed')
      return html`<p>
        ${this._("This recording couldn't be written down automatically.")}
      </p>`
    if (!take.groups.length)
      return html`<p>${this._('No words were heard here.')}</p>`
    return take.groups.map(
      group => html`<p class="paragraph">
        ${this._time(take, group[0].start_ms)}
        <span class="text"
          >${group.map(
            (segment, index) =>
              html`${index ? ' ' : ''}<span>${segment.text}</span>`
          )}</span
        >
      </p>`
    )
  }

  _edit(take, button) {
    if (this._removal?.busy) return
    this._removal = null
    const area = this.renderRoot.querySelector('#words')
    const paragraphs = button.closest('section').querySelectorAll('.paragraph')
    const top = Math.max(0, area.getBoundingClientRect().top)
    const index = [...paragraphs].findIndex(
      p => p.getBoundingClientRect().bottom > top
    )
    this._saved = false
    this._draft = newDraft(this.story.id, take)
    this._anchor = index < 0 ? Math.max(0, paragraphs.length - 1) : index
    this.updateComplete.then(() => {
      const field = this.renderRoot.querySelectorAll('textarea')[this._anchor]
      field?.focus({preventScroll: true})
      field?.closest('p').scrollIntoView({block: 'nearest'})
    })
  }

  _renderEditor(take) {
    const draft = this._draft
    const message = this._breakMessage()
    return html`
      ${draft.values.map((value, index) => {
        const ms = draft.take.groups[index]?.[0].start_ms ?? 0
        return html`<p>
          ${this._time(take, ms)}
          <textarea
            rows="1"
            aria-label=${this._('Words from %s', clock(take.offset + ms))}
            .value=${value}
            ?readonly=${draft.busy}
            @input=${event => {
              remember(draft, index, event.target.value)
              this._grow(event.target)
            }}
          ></textarea>
        </p>`
      })}
      <div class="actions">
        ${draft.error ? html`<p role="alert">${draft.error}</p>` : nothing}
        ${message === nothing ? nothing : html`<p>${message}</p>`}
        ${this._editorActions(draft)}
      </div>
    `
  }

  _grow(field) {
    if (globalThis.CSS?.supports('field-sizing', 'content')) return
    field.style.height = 'auto'
    field.style.height = `${field.scrollHeight + 2}px`
  }

  _editorActions(draft) {
    if (draft.leaving)
      return html`<div class="sure">
        <p role="alert" tabindex="-1">${this._('Leave without saving?')}</p>
        <div class="row">
          <button
            type="button"
            @click=${() => {
              discard(draft)
            }}
          >
            ${this._('Leave')}
          </button>
          <button
            type="button"
            class="main"
            @click=${() => {
              draft.leaving = false
              draft.editors.forEach(editor => editor())
              this.updateComplete.then(() =>
                this.renderRoot.querySelector('.actions button')?.focus()
              )
            }}
          >
            ${this._('Keep writing')}
          </button>
        </div>
      </div>`
    return html`
      ${draft.conflict
        ? html`<p role="alert" tabindex="-1">
            ${this._(
              'Someone else changed these words while you were writing.'
            )}
          </p>`
        : nothing}
      <div class="row">
        <button
          type="button"
          ?disabled=${draft.busy}
          class="main"
          @click=${() => this._save(draft.conflict ? 'mine' : 'save')}
        >
          ${this._(draft.conflict ? 'Save mine' : 'Save')}
        </button>
        ${draft.conflict
          ? html`<button
              type="button"
              ?disabled=${draft.busy}
              @click=${() => this._save('theirs')}
            >
              ${this._('Use theirs')}
            </button>`
          : nothing}
        <button
          type="button"
          ?disabled=${draft.busy}
          @click=${() => {
            if (this._dirty) {
              draft.leaving = true
              draft.editors.forEach(editor => editor())
              this._showPrompt()
            } else discard(draft)
          }}
        >
          ${this._('Go back')}
        </button>
      </div>
    `
  }

  async _showPrompt() {
    this.requestUpdate()
    await this.updateComplete
    const actions = this.renderRoot.querySelector('.actions')
    actions?.querySelector('[tabindex="-1"]')?.focus({preventScroll: true})
    actions?.scrollIntoView({block: 'nearest'})
  }

  _restore() {
    this._anchor = undefined
    this._draft = this._takes
      .map(take => take.can_correct && draftFor(this.story.id, take.take))
      .find(Boolean)
  }

  _replaceTake(result) {
    this._takes = this._takes.map(item =>
      item.take === result.take
        ? {
            ...item,
            outdated: false,
            earlier_removed: false,
            changed_by: null,
            automatic_segments: null,
            ...result,
            groups: paragraphs(result.segments),
          }
        : item
    )
  }

  _finish(draft, result) {
    if (result) this._replaceTake(result)
    const anchor = this._anchor
    this._restore()
    const index = this._takes.findIndex(take => take.take === draft.take.take)
    this.updateComplete.then(() => {
      const section = this.renderRoot.querySelectorAll('#words section')[index]
      const button =
        section?.querySelector('.correct') ??
        this.renderRoot.querySelector('textarea') ??
        this.renderRoot.querySelector('button')
      button?.focus({preventScroll: true})
      const paragraphs = section?.querySelectorAll('.paragraph')
      const paragraph =
        paragraphs?.[anchor] ?? paragraphs?.[paragraphs.length - 1]
      // Give the visible paragraph priority when the button is farther down.
      if (paragraph && paragraph !== paragraphs[paragraphs.length - 1]) {
        paragraph.scrollIntoView({block: 'nearest'})
      } else {
        paragraph?.scrollIntoView({block: 'nearest'})
        button?.scrollIntoView({block: 'nearest'})
      }
    })
  }

  async _save(choice) {
    const {auth} = this.appState
    const session = this._session
    const {id} = this.story
    const {signal} = this._request
    const draft = this._draft
    const {take, values} = draft
    const current = () =>
      !signal.aborted &&
      this._draft === draft &&
      this.story.id === id &&
      draft.account &&
      this._isReader(auth, session, draft.account)
    if (!current() || draft.busy) return
    draft.busy = signal
    const unlock = () => {
      if (draft.busy !== signal) return
      draft.busy = null
      draft.editors.forEach(editor => editor())
    }
    signal.addEventListener('abort', unlock, {once: true})
    draft.error = ''
    draft.editors.forEach(editor => editor())
    try {
      let result = take
      if (choice !== 'save') {
        const {takes} = await readTranscript(auth, id, signal, draft.account)
        if (!current()) return
        result = takes.find(item => item.take === take.take)
        if (!result) throw new Error()
      }
      if (choice !== 'theirs') {
        const segments = correctedSegments(take.groups, values, take.duration)
        const body = {version: result.version, segments}
        const attempt = JSON.stringify(body)
        let sent = false
        if (!current()) return
        try {
          result = await correctTranscript(auth, id, take.take, body, {
            signal,
            account: draft.account,
            onSend: () => {
              sent = true
            },
          })
        } catch (error) {
          if (
            sent &&
            draft.busy === signal &&
            !(error instanceof RecordingsError)
          )
            draft.uncertain = attempt
          if (
            !current() ||
            error.status !== 409 ||
            error.code !== 'changed' ||
            draft.uncertain !== attempt
          )
            throw error
          // Only a lost reply to this exact correction can explain a retry.
          const {takes} = await readTranscript(auth, id, signal, draft.account)
          result = takes.find(item => item.take === take.take)
          if (
            result?.state !== 'ready' ||
            !Array.isArray(result.segments) ||
            segments.length !== result.segments.length ||
            !segments.every((segment, index) => {
              const actual = result.segments[index]
              return (
                actual.start_ms === segment.start_ms &&
                actual.end_ms === segment.end_ms &&
                actual.text === segment.text
              )
            })
          )
            throw error
        }
      }
      if (!current()) return
      if (
        result.take !== take.take ||
        !Number.isInteger(result.version) ||
        !Array.isArray(result.segments)
      )
        throw new Error()
      discard(draft, result)
      this._saved = choice !== 'theirs' ? take.take : false
      if (this._saved) fireEvent(this, 'story-words:corrected', {id})
    } catch (error) {
      if (!current()) return
      // The shared pause explains the interruption. Keep the draft for Save.
      if (auth?.readingBlock) return
      const changed = error.status === 409 && error.code === 'changed'
      if (changed) this._showPrompt()
      draft.conflict = changed || draft.conflict
      draft.error = changed ? '' : storyProblem(error, this._.bind(this))
    } finally {
      signal.removeEventListener('abort', unlock)
      unlock()
    }
  }

  _time(take, ms) {
    const time = clock(take.offset + ms)
    const detail = {take: take.take, ms}
    const prepare = () => fireEvent(this, 'story-words:prepare', detail)
    return html`<button
      class="time plain"
      type="button"
      aria-label=${this._('Play from %s', time)}
      @pointerenter=${prepare}
      @focus=${prepare}
      @click=${() => {
        this._following = true
        this._current?.removeAttribute('aria-current')
        fireEvent(this, 'story-words:play', detail)
      }}
    >
      ${time}
    </button>`
  }

  // A scroll event from our own adjustment may arrive after the next tick.
  _scrolled({currentTarget}) {
    const top = currentTarget.scrollTop
    if (top !== this._scrolledTo) this._following = false
    this._releaseWordsSpace(currentTarget, top)
    this._wordsTop = top
    this._edge()
  }

  _releaseWordsSpace(area, top) {
    if (this._removalWordsHeight != null) return
    const space = area.querySelector('#words-space')
    if (space.offsetHeight && top < this._wordsTop) {
      const end = area.scrollHeight - space.offsetHeight - area.clientHeight
      if (top <= Math.max(0, end)) space.style.removeProperty('height')
    }
  }

  _edge() {
    const area = this.renderRoot.querySelector('#words')
    if (!area) return
    const bottom = area.getBoundingClientRect().top + area.clientHeight
    const height =
      area.scrollHeight - area.querySelector('#words-space').offsetHeight
    const more = !this._draft && area.scrollTop + area.clientHeight < height - 1
    area.toggleAttribute('data-more', more)
    for (const button of area.querySelectorAll('button')) {
      const bounds = more && button.getBoundingClientRect()
      button.toggleAttribute(
        'data-clipped',
        more &&
          button !== this.renderRoot.activeElement &&
          bounds.top < bottom &&
          bounds.bottom > bottom
      )
    }
  }

  hear(position) {
    this._position = position
    this._mark()
  }

  updated(changed) {
    if (changed.has('_draft')) {
      this._unwatch?.()
      const draft = this._draft
      this._unwatch =
        draft &&
        watchDraft(draft, finished => {
          if (this._draft !== draft) return
          if (finished) this._finish(draft, finished.result)
          else this.requestUpdate()
        })
    }
    if (changed.has('_draft') || changed.has('_takes')) {
      this.renderRoot
        .querySelectorAll('textarea')
        .forEach(field => this._grow(field))
    }
    this._resize.disconnect()
    const area = this.renderRoot.querySelector('#words')
    const closing = this._closingWords
    this._closingWords = null
    if (this._removalWordsHeight != null) {
      this._clearWordsSpace()
      if (area && this.renderRoot.querySelector('#removal')) {
        const height = area.scrollHeight
        const missing = this._removalWordsHeight - height
        if (missing > 0)
          area.querySelector('#words-space').style.height = `${missing}px`
        area.scrollTop = Math.max(0, height - area.clientHeight)
        this._scrolledTo = this._wordsTop = area.scrollTop
      } else this._removalWordsHeight = null
    } else if (area && closing?.top > 0) {
      // Keep enough height for the old viewport even if the area shrank.
      const missing = Math.ceil(
        closing.top + closing.height - area.scrollHeight
      )
      if (missing > 0) {
        const space = area.querySelector('#words-space')
        space.style.height = `${space.offsetHeight + missing}px`
        area.scrollTop = closing.top
        this._scrolledTo = this._wordsTop = area.scrollTop
      }
    }
    if (area && !this._draft) this._resize.observe(area)
    this._spans = [...this.renderRoot.querySelectorAll('#words section')].map(
      section => section.querySelectorAll('.text > span')
    )
    this._mark()
    this._edge()
  }

  _mark() {
    const area = this.renderRoot.querySelector('#words')
    if (!area) return
    const {playing, take, ms} = this._position ?? {}
    const index = playing
      ? this._takes.findIndex(item => item.take === take)
      : -1
    const segments =
      this._draft?.take.take === take ? [] : this._takes[index]?.segments ?? []
    const at = segments.findIndex(
      segment => ms >= segment.start_ms && ms < segment.end_ms
    )
    const current = at < 0 ? null : this._spans[index]?.[at]
    if (current === this._current && current?.hasAttribute('aria-current'))
      return
    this._current?.removeAttribute('aria-current')
    this._current = current
    if (!current) return
    current.setAttribute('aria-current', 'true')
    this._follow()
  }

  _follow() {
    if (!this._following || !this._current || this._draft) return
    const area = this.renderRoot.querySelector('#words')
    if (!area) return
    const bounds = this._current.getBoundingClientRect()
    const top = bounds.top - area.getBoundingClientRect().top
    if (top < 0 || top + bounds.height > area.clientHeight) {
      const space = Math.max(0, area.clientHeight - bounds.height)
      area.scrollTop += top - Math.min(area.clientHeight / 3, space)
      const newTop = area.scrollTop
      this._releaseWordsSpace(area, newTop)
      this._scrolledTo = this._wordsTop = newTop
    }
  }
}

customElements.define('grampsjs-story-words', GrampsjsStoryWords)
