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
import {RecordingsError} from '../recordings/api.js'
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

class GrampsjsStoryWords extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      story: {attribute: false},
      interview: {type: Boolean},
      _open: {state: true},
      _takes: {state: true},
      _failed: {state: true},
      _interrupted: {state: true},
      _draft: {state: true},
      _saved: {state: true},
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
        button.correct {
          margin-inline-start: 0;
        }
        .correct + [role='status'] {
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
      this._open = false
      this._draft = null
      this._takes = null
      this._saved = false
    }
    this._resumeReading = ({detail}) => {
      if (this._open && this._interrupted && detail.auth === this.appState.auth)
        this._load()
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
    window.removeEventListener('user:loggedout', this._logout)
    window.removeEventListener('reading:resumed', this._resumeReading)
    super.disconnectedCallback()
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('user:loggedout', this._logout)
    window.addEventListener('reading:resumed', this._resumeReading)
    if (this._open) this._load()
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
    if (
      switched ||
      session !== this._session ||
      changed.has('story') ||
      changed.has('interview') ||
      changed.has('_open')
    ) {
      this._account = account
      this._session = session
      this._request?.abort()
      this._takes = null
      this._draft = null
      this._current = null
      this._saved = false
      this._failed = false
      this._interrupted = false
      this._following = true
      if (switched || changed.has('story')) {
        this._position = null
        if (switched) this._open = false
        if (hasDraft(this.story.id)) this._open = true
      }
      if (this._open) {
        this._load()
        fireEvent(this, 'story-words:prepare', {})
      }
    }
  }

  async _load() {
    this._request?.abort()
    const request = new AbortController()
    this._request = request
    this._failed = false
    this._interrupted = false
    const {auth} = this.appState
    const session = auth?.session
    const {story, _account: account} = this
    const current = () =>
      !request.signal.aborted &&
      story === this.story &&
      session === this.appState.auth?.session &&
      account === this.appState.auth?.claims?.sub
    try {
      const {takes} = await readTranscript(auth, story.id, request.signal)
      if (!current()) return
      const byId = new Map(takes.map(take => [take.take, take]))
      const starts = clockStarts(story, this.interview)
      this._takes = playableTakes(story).flatMap(item => {
        const take = byId.get(takeId(item))
        if (!take || !starts.has(take.take)) return []
        return [
          {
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
    } catch {
      if (current()) {
        this._interrupted = Boolean(auth?.readingBlock)
        this._failed = !this._interrupted
      }
    }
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
    if (this._interrupted) return nothing
    if (this._failed)
      return html`
        <p role="alert">${this._("The words didn't load.")}</p>
        <button type="button" @click=${this._load}>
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
              ${take.outdated
                ? html`<p class="note">
                    ${this._(
                      'More of this recording arrived after it was corrected. Please check that nothing is missing.'
                    )}
                  </p>`
                : nothing}
              ${this._draft?.take.take === take.take && take.can_correct
                ? this._renderEditor(take)
                : this._renderTake(take)}
              ${take.automatic_segments
                ? this._renderSource(take, sources[index])
                : nothing}
              ${take.can_correct
                ? html`<div class="row">
                    ${!this._draft
                      ? html`<button
                          class="plain correct"
                          type="button"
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
    `
  }

  _source(take) {
    const names = take.changed_by?.map(person => person.name)
    if (names?.length) {
      const list = new Intl.ListFormat(intlLocale(this.appState.i18n?.lang))
      return this._('Changed by %s.', list.format(names))
    }
    if (take.corrected) return this._('Changed by %s.', take.corrected.name)
    return take.groups.length
      ? this._('Written automatically, so some words may be wrong.')
      : ''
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

  _finish(draft, result) {
    if (result) {
      this._takes = this._takes.map(item =>
        item.take === draft.take.take
          ? {
              ...item,
              outdated: false,
              changed_by: null,
              automatic_segments: null,
              ...result,
              groups: paragraphs(result.segments),
            }
          : item
      )
    }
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
      this.appState.auth?.session === session &&
      this.appState.auth?.claims?.sub === draft.account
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
    if (area && closing?.top > 0) {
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
