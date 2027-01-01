import {css, html, LitElement, nothing} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {
  loadStory,
  recordingsConfig,
  recordingsRequest,
  storyAction,
  storyPath,
} from '../recordings/api.js'
import {
  clock,
  describeSpark,
  findPerson,
  person,
  sparkWords,
  isToldBy,
} from '../recordings/format.js'
import {isInterview, startersOf} from '../recordings/interview.js'
import {recordingStyles} from '../recordings/styles.js'
import {hiddenPhoto} from '../photoVisibility.js'
import {excerptParts} from '../recordings/storySearch.js'
import {
  markStoryRevision,
  storyRevision,
  storyTranscriptState,
} from '../recordings/storyTranscriptState.js'
import {clockStarts} from '../recordings/playback.js'
import {sharedUploader, SENDING} from '../recordings/uploader.js'
import {fireEvent, intlLocale} from '../util.js'
import './GrampsjsImg.js'
import './GrampsjsStoryActions.js'
import './GrampsjsStoryCredits.js'
import {withWriter, writerNames} from './GrampsjsStoryWords.js'
import {
  answerNotice,
  listenChoices,
  renderListen,
  restoreChoices,
  waiting,
} from './storyListen.js'
import {storyProblem} from './storyProblem.js'

export {storyProblem}

const states = {
  undecided: 'Not shared yet',
  sent: 'Sent by a visitor',
  private: 'Private',
  held: 'Held by an admin',
  hidden: 'Hidden by a person in the story',
}

// One story: who tells it, what it is about, the player, and what this person
// may do with it. Fires `story:changed` after an action.
class GrampsjsStoryCard extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: block;
        }

        article {
          display: grid;
          gap: 16px;
          padding: 20px;
          border: 1px solid var(--recording-line);
          border-radius: 16px;
        }

        article > * {
          min-width: 0;
        }

        mark {
          background: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
          text-decoration: underline;
        }

        h3 {
          margin: 0;
          font-size: 1.25rem;
          line-height: 1.3;
        }

        p {
          margin: 4px 0 0;
        }

        .state {
          display: inline-block;
          margin-block-end: 6px;
          padding: 2px 12px;
          border-radius: 14px;
          background: var(--recording-panel);
          font-size: 0.9375rem;
        }

        .person {
          display: inline;
          min-height: 0;
          padding: 8px 0;
          border: 0;
          color: var(--grampsjs-color-link-font);
          text-align: start;
        }

        .spark {
          justify-content: flex-start;
          gap: 14px;
          width: fit-content;
          padding: 6px 12px 6px 6px;
          border-color: transparent;
          border-radius: 12px;
          color: var(--grampsjs-color-link-font);
          text-align: start;
        }

        .spark.bare {
          padding-inline-start: 0;
        }

        .spark grampsjs-img {
          flex: none;
          width: 56px;
        }

        [role='alert'] {
          margin: 0;
        }
      `,
    ]
  }

  static get properties() {
    return {
      story: {attribute: false},
      query: {type: String},
      excerpt: {attribute: false},
      searchResult: {attribute: false},
      // on this person's own page, their name is not repeated
      page: {type: String},
      // in a list of the reader's own stories, a shared one says so, too
      own: {type: Boolean},
      // the names lead to the pages of the people it is about
      links: {type: Boolean},
      _busy: {state: true},
      _askShare: {state: true},
      _answerNotice: {state: true},
      // an answer is being left out or put back
      _leaving: {state: true},
      _error: {state: true},
      _editing: {state: true},
      _suggested: {state: true},
      features: {attribute: false},
      _features: {state: true},
    }
  }

  constructor() {
    super()
    this.story = null
    this.page = ''
    this.own = false
    this.links = false
    this._busy = false
    this._leaving = false
    this._error = ''
    this._editing = false
    this._suggested = null
    this._transcriptChanged = ({detail}) => {
      this.requestUpdate()
      const reader = this.renderRoot.querySelector('grampsjs-story-words')
      if (detail && reader !== detail && reader?.removalGuard === this._guard)
        reader.removalChanged()
    }
    this.addEventListener('story:busy', ({detail}) => {
      this._leaving = detail.busy
    })
    this.addEventListener('story-words:corrected', ({detail}) => {
      if (detail.id !== this.story?.id) return
      const reload = this._refreshTranscript(detail)
      detail.waitForCard?.(reload)
    })
  }

  connectedCallback() {
    super.connectedCallback()
    this._listeners = new AbortController()
    const {signal} = this._listeners
    this._guard?.addEventListener('change', this._transcriptChanged, {signal})
    window.addEventListener(
      'user:loggedout',
      () => {
        this._guard?.removeEventListener('change', this._transcriptChanged)
        this._guard = undefined
        this.story = null
        this.searchResult = null
      },
      {signal}
    )
    this._uploader = sharedUploader(this.appState.auth)
    listenChoices(this, signal)
    this._uploader.addEventListener(
      'chosen',
      ({detail}) => {
        if (detail.id !== this.story?.id || !isInterview(this.story)) return
        this._do()
      },
      {signal}
    )
    this._uploader.addEventListener(
      'refused',
      ({detail}) => {
        if (detail.id !== this.story?.id) return
        this._busy = false
        if (detail.status === 404)
          fireEvent(this, 'story:changed', {id: detail.id, story: null})
        else this._error = storyProblem(detail, this._.bind(this))
      },
      {signal}
    )
    this._uploader.addEventListener(
      'askShare',
      ({detail}) => {
        if (detail.id === this.story?.id) this._busy = false
      },
      {signal}
    )
    this._uploader.addEventListener('state', () => this.requestUpdate(), {
      signal,
    })
  }

  disconnectedCallback() {
    this._listeners.abort()
    super.disconnectedCallback()
  }

  // A list may leave out the takes.
  willUpdate(changed) {
    const {
      story,
      appState: {auth},
    } = this
    const account = auth?.claims?.sub
    const session = auth?.session
    const changedSession = auth !== this._auth || session !== this._session
    this._auth = auth
    this._session = session
    const previousGuard = this._guard
    const guard = storyTranscriptState(account, story?.id)
    if (guard !== this._guard) {
      this._guard?.removeEventListener('change', this._transcriptChanged)
      this._guard = guard
      guard?.addEventListener('change', this._transcriptChanged, {
        signal: this._listeners.signal,
      })
    }
    if (this._account !== undefined && account !== this._account) {
      this._features = undefined
      this._editing = false
      this._error = ''
      this._askShare = false
      this._answerNotice = ''
      this._busy = false
      const previous = changed.get('story')
      if (
        !changed.has('story') ||
        story === previous ||
        (previousGuard?.pending &&
          story?.id === previous?.id &&
          story?.transcript === previous?.transcript)
      ) {
        this._account = account
        this.story = null
        return
      }
    }
    this._account = account
    guard?.remember(story)
    if (this.searchResult?.id === story?.id) guard?.remember(this.searchResult)
    const current = () =>
      auth === this.appState.auth &&
      session === auth?.session &&
      !session?.signal?.aborted &&
      account === auth?.claims?.sub
    if (this.features || changed.has('features')) this._features = this.features
    if (
      (changed.has('story') || changedSession || changed.has('features')) &&
      !this._features &&
      (isInterview(story) ||
        startersOf(story).length ||
        story?.transcript ||
        (this.query && story?.excerpt))
    ) {
      recordingsConfig(auth).then(config => {
        if (current() && !this.features) this._features = config?.features
      })
    }
    if ((!changed.has('story') && !changedSession) || !story) return
    if (changed.has('story') && story.id !== changed.get('story')?.id) {
      this._askShare = false
      this._answerNotice = ''
      this._busy = false
    }
    if (story.takes) {
      restoreChoices(this, story)
      return
    }
    loadStory(auth, story.id).then(
      whole => {
        if (this.story !== story || !current()) return
        const inherited = ['transcript', 'excerpt'].some(
          field => !(field in whole) && field in story
        )
        // The merge can inherit old text even when the full story is fresh.
        // Give the guard the unmixed answer so it can use its summary.
        if (inherited) guard?.remember(whole)
        this.story = markStoryRevision(
          {takes: [], ...story, ...whole},
          inherited
            ? Math.min(storyRevision(story), storyRevision(whole))
            : storyRevision(whole)
        )
      },
      () => {}
    )
  }

  get _transcript() {
    return this._guard
      ? this._guard.summaryFor(this.story)
      : this.story?.transcript
  }

  get _excerpt() {
    // On a story with several takes a different part can still match.
    if (this._transcript?.state === 'empty' && this.story.takes?.length === 1)
      return null
    const source =
      this.searchResult === undefined ? this.story : this.searchResult
    if (
      this._guard &&
      !this._guard.mayShowExcerpt(this.excerpt === undefined ? source : null)
    )
      return null
    return this.excerpt === undefined ? source?.excerpt : this.excerpt
  }

  // Refresh the storyteller's lines without closing the reader or replacing
  // the take it just received. The search page refreshes its own excerpt.
  async _refreshTranscript(detail) {
    const {story, _account: account, _guard: guard} = this
    if (!guard || guard.pending) return
    const auth = this._auth
    const session = this._session
    guard.invalidate(this._transcript, detail.removal || !guard.revision)
    const revision = guard.revision
    const current = () =>
      revision === guard.revision &&
      auth === this.appState.auth &&
      session === auth?.session &&
      !session?.signal?.aborted &&
      account === auth?.claims?.sub
    const header =
      detail.waitForCard && this.renderRoot.querySelector('.story-heading')
    try {
      const fresh = await loadStory(auth, story.id, {account})
      if (!current()) return
      const before = header?.textContent
      guard.remember(fresh)
      if (header) {
        await this.updateComplete
        return current() && header.isConnected && before !== header.textContent
      }
    } catch (error) {
      if (!current()) return
      guard.maskFallback()
      if (detail.removal && this.isConnected && this._guard === guard)
        this._error = storyProblem(error, this._.bind(this))
    }
  }

  updated(changed) {
    const excerpt = this._excerpt
    if (
      this._features?.transcripts === true &&
      this.query &&
      excerpt &&
      (changed.has('story') ||
        changed.has('_features') ||
        changed.has('query') ||
        changed.has('searchResult') ||
        changed.has('excerpt'))
    ) {
      this._listener?.prepare(excerpt.take)
    }
  }

  render() {
    const {story} = this
    if (!story) return nothing
    const teller = person(story.storyteller)
    const recorder = person(story.recorder)
    const others =
      recorder?.name && recorder.name !== teller?.name ? recorder.name : ''
    const about = (story.subjects ?? [])
      .map(person)
      .filter(one => one?.name && one.handle !== this.page)
    const state =
      story.state === 'deleted'
        ? this._deletedWords()
        : this._(
            states[story.visibility] ??
              (this.own && story.visibility === 'shared' ? 'Shared' : '')
          )
    const name = teller?.name
      ? this._('Told by %s', teller.name)
      : this._('Storyteller not named yet')
    return html`<article
      aria-label=${name}
      @story-player:position=${({detail}) =>
        this.renderRoot.querySelector('grampsjs-story-words')?.hear(detail)}
      @story-words:play=${({detail}) =>
        this._listener?.playFrom(detail.take, detail.ms)}
      @story-words:prepare=${({detail}) => this._listener?.prepare(detail.take)}
    >
      <div class="story-heading">
        ${state ? html`<span class="state">${state}</span>` : nothing}
        ${this._renderHiddenBy()}
        <h3>${name}</h3>
        ${about.length
          ? html`<p>
              ${this.links
                ? this._renderAbout(about)
                : this._('About %s', about.map(one => one.name).join(', '))}
            </p>`
          : nothing}
        <p class="quiet">
          ${others
            ? `${this._('Recorded by %s', others)}, `
            : ''}${this._date()}
        </p>
        ${this._features?.transcripts === true &&
        isToldBy(story, this.appState.linkedPerson)
          ? html`${this._renderChange()}${this._renderRemovals()}`
          : nothing}
      </div>
      ${this._features?.transcripts === true && this.query && this._excerpt
        ? this._renderExcerpt(this._excerpt)
        : nothing}
      ${isInterview(story) && story.saved_by_itself
        ? html`<p class="note">
            ${this._(
              'Saved by itself. The recording may have been interrupted.'
            )}
          </p>`
        : nothing}
      ${this._renderSpark()}
      ${story.state === 'deleted' && !story.takes?.length
        ? nothing
        : renderListen(this, story, this._features, {busy: this._busy})}
      ${this._features?.transcripts === true &&
      story.takes?.some(take => take.parts !== 0 && take.duration_ms !== 0)
        ? html`<grampsjs-story-words
            ?interview=${this._features.interview === true}
            .appState=${this.appState}
            .story=${story}
            .removalGuard=${this._guard}
          ></grampsjs-story-words>`
        : nothing}
      ${story.notice
        ? html`<p class="note" id="notice">${story.notice}</p>`
        : nothing}
      ${story.found?.notice
        ? html`<p class="note" id="found">${story.found.notice}</p>`
        : nothing}
      ${answerNotice(this)}
      ${this._error
        ? html`<p role="alert" class="error">${this._error}</p>`
        : nothing}
      ${this._editing ? this._renderCredits() : this._renderActions()}
    </article>`
  }

  _renderExcerpt({take, start_ms: ms, text, automatic}) {
    const offset = clockStarts(
      this.story,
      this._features.interview === true
    ).get(take)
    const prepare = () => this._listener?.prepare(take)
    return html`<div>
      <p>
        ${excerptParts(text, this.query).map(part =>
          part.matched ? html`<mark>${part.text}</mark>` : part.text
        )}
      </p>
      ${typeof automatic === 'boolean'
        ? html`<p class="quiet">
            <small>
              ${this._(
                automatic ? 'Written automatically' : 'Corrected by a person'
              )}
            </small>
          </p>`
        : nothing}
      ${offset === undefined
        ? nothing
        : html`<button
            type="button"
            class="plain"
            @pointerenter=${prepare}
            @focus=${prepare}
            @click=${() => this._listener?.playFrom(take, ms)}
          >
            ${this._('Play from %s', clock(offset + ms))}
          </button>`}
    </div>`
  }

  get _listener() {
    return this.renderRoot.querySelector(
      'grampsjs-interview-answers, grampsjs-story-player'
    )
  }

  _renderAbout(people) {
    const [before, after = ''] = this._('About %s', '|').split('|')
    return html`${before}${people.map(
      ({handle, name}, index) =>
        html`${index ? ', ' : ''}${handle
          ? html`<button
              type="button"
              role="link"
              class="person"
              @click=${() => this._openPerson(handle)}
            >
              ${name}
            </button>`
          : name}`
    )}${after}`
  }

  _date(at = this.story.created_at) {
    const date = new Date(at)
    return Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleDateString(intlLocale(this.appState.i18n?.lang), {
          dateStyle: 'long',
        })
  }

  _renderChange() {
    const {story} = this
    const changes = this._transcript?.changed_by?.filter(
      change => change.person !== story.storyteller.person && change.name
    )
    if (!changes?.length) return nothing
    const latest = changes.reduce((latest, {at}) => {
      const time = Date.parse(at)
      return time > latest ? time : latest
    }, -Infinity)
    const date = this._date(latest)
    const list = new Intl.ListFormat(intlLocale(this.appState.i18n?.lang))
    const names = writerNames(changes, this._('Someone'))
    return date
      ? html`<p class="quiet">
          ${withWriter(
            this._(
              names.length === 1
                ? '%s changed the words on %s.'
                : '%s changed the words, last on %s.',
              '{name}',
              date
            ),
            list.format(names)
          )}
        </p>`
      : nothing
  }

  _renderRemovals() {
    return this._transcript?.removals?.map(removal => {
      const {kind, day} = removal ?? {}
      if ((kind !== 'earlier' && kind !== 'name') || typeof day !== 'string')
        return nothing
      const date = new Date(day)
      if (date.toJSON()?.slice(0, 10) !== day) return nothing
      return html`<p class="quiet">
        ${this._(
          kind === 'earlier'
            ? 'An admin removed earlier words on %s.'
            : 'An admin removed a name on %s.',
          date.toLocaleDateString(intlLocale(this.appState.i18n?.lang), {
            dateStyle: 'long',
            timeZone: 'UTC',
          })
        )}
      </p>`
    })
  }

  // Only the service's answer to an admin names somebody here.
  _renderHiddenBy() {
    const {hides, visibility} = this.story
    const last = [...(hides ?? [])]
      .sort((a, b) => new Date(a.at) - new Date(b.at))
      .pop()
    if (visibility !== 'hidden' || !last?.name) return nothing
    return html`<p id="hidden-by">
      ${this._('Hidden by %s', last.name)}
      ${last.person_confirmed === false
        ? html`<span class="quiet">(${this._('Not confirmed yet')})</span>`
        : nothing}
    </p>`
  }

  // The words only. What this person may do is the service's answer alone.
  get _isToldByReader() {
    if (this.story.recorder?.you) return false
    return isToldBy(this.story, this.appState.linkedPerson)
  }

  _deletedWords() {
    const left = Math.ceil(
      (new Date(this.story.purge_at).getTime() - Date.now()) / 86400000
    )
    return left > 0
      ? this._('Deleted. %s days left to restore it.', left)
      : this._('Deleted')
  }

  _renderSpark() {
    const {spark} = this.story
    if (!spark?.type || spark.handle === this.page) return nothing
    const words = sparkWords[spark.type]
    if (!words) return nothing
    const picture = spark.type === 'photo'
    if (picture && hiddenPhoto(this.appState.hiddenPhotos, spark.handle))
      return nothing
    return html`<button
      type="button"
      class="spark ${picture ? '' : 'bare'}"
      @click=${this._openSpark}
    >
      ${picture
        ? html`<grampsjs-img
            handle=${spark.handle}
            size="56"
            square
            mime=""
            aria-hidden="true"
          ></grampsjs-img>`
        : nothing}
      <span
        >${this._(words)}${!picture && spark.title
          ? `: ${spark.title}`
          : ''}</span
      >
    </button>`
  }

  // The site's addresses use other ids than the recording does.
  _openSpark() {
    return this._open(describeSpark(this.appState, this.story.spark))
  }

  _openPerson(handle) {
    return this._open(findPerson(this.appState, handle))
  }

  async _open(asked) {
    const found = await asked.catch(() => null)
    if (found) fireEvent(this, 'nav', {path: found.path})
    else this._error = this._('This page is not open to you.')
  }

  _renderActions() {
    const can = this.story.can ?? []
    const mayName = can.includes('edit')
    return html`
      ${mayName
        ? html`<div>
            <button
              type="button"
              class="plain"
              id="credits"
              @click=${this._edit}
            >
              ${this._(
                this.story.storyteller
                  ? 'Change who tells it or who it’s about'
                  : 'Name the storyteller'
              )}
            </button>
          </div>`
        : nothing}
      <grampsjs-story-actions
        .appState=${this.appState}
        .can=${can}
        .story=${this.story}
        ?askShare=${this._askShare}
        ?busy=${this._busy || this._leaving || this._sendingAnswer}
        ?own=${isToldBy(this.story, this.appState.linkedPerson)}
        @story:action=${this._act}
      ></grampsjs-story-actions>
      ${this.story.visibility === 'held' && !can.includes('share')
        ? html`<p class="quiet" id="held">
            ${this._(
              'A family admin will look at this before the family hears it.'
            )}
          </p>`
        : nothing}
      ${this._isToldByReader &&
      !['share', 'private', 'delete'].some(action => can.includes(action))
        ? html`<p class="quiet" id="ask">
            ${this._(
              'Is this your story? Ask a family admin to change who can hear it.'
            )}
          </p>`
        : nothing}
    `
  }

  _edit() {
    this._editing = true
    this._names = null
    const {spark} = this.story
    if (spark?.type) {
      describeSpark(this.appState, spark).then(
        found => {
          this._suggested = found
        },
        () => {}
      )
    }
  }

  _renderCredits() {
    return html`<grampsjs-story-credits
        .appState=${this.appState}
        .story=${this.story}
        .suggested=${this._suggested}
        ?asks=${isInterview(this.story)}
        @story-credits:changed=${({detail}) => {
          this._names = detail
        }}
      ></grampsjs-story-credits>
      <div class="row">
        <button
          type="button"
          class="main"
          id="save"
          ?disabled=${this._busy}
          @click=${this._saveNames}
        >
          ${this._('Save')}
        </button>
        <button
          type="button"
          @click=${() => {
            this._editing = false
          }}
        >
          ${this._('Go back')}
        </button>
      </div>`
  }

  async _saveNames() {
    if (this._names) {
      const saved = await this._do(() =>
        recordingsRequest(this.appState.auth, storyPath(this.story.id), {
          method: 'PATCH',
          body: this._names,
        })
      )
      if (!saved) return
    }
    this._editing = false
  }

  get _sendingAnswer() {
    return this._answerNotice === waiting && this._uploader.state === SENDING
  }

  async _act({detail}) {
    if (this._busy || this._leaving || this._sendingAnswer) return
    const {id} = this.story
    const {action} = detail
    if (isInterview(this.story) && ['share', 'send'].includes(action)) {
      this._busy = true
      this._error = ''
      this._askShare = false
      try {
        await this._uploader.choose({id}, detail)
        if (this._busy && this.story?.id === id) this._answerNotice = waiting
      } catch (error) {
        this._busy = false
        this._error = storyProblem(error, this._.bind(this))
      }
      return
    }
    await this._do(() => storyAction(this.appState.auth, id, action))
  }

  // Asks for the story again: its state decides what may happen next. A story
  // that is gone for this person leaves the page.
  async _do(step) {
    const {id} = this.story
    const {auth} = this.appState
    const account = auth?.claims?.sub
    const current = () =>
      this.isConnected &&
      this.story?.id === id &&
      account === this.appState.auth?.claims?.sub
    this._busy = true
    this._error = ''
    try {
      await step?.()
      if (!current()) return false
      const story = await loadStory(auth, id).catch(error => {
        if (error.status === 404) return null
        throw error
      })
      if (!current()) return false
      if (story) this.story = story
      fireEvent(this, 'story:changed', {id, story})
      return true
    } catch (error) {
      if (current()) this._error = storyProblem(error, this._.bind(this))
      return false
    } finally {
      if (current()) this._busy = false
    }
  }
}

customElements.define('grampsjs-story-card', GrampsjsStoryCard)
