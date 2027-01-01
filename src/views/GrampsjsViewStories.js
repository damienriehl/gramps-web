import {css, html, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'

import {SessionExpiredError} from '../api.js'
import {listReader} from '../paging.js'
import {displayDate} from '../displayDate.js'
import {
  FAMILIES_URL,
  PEOPLE_URL,
  isPainful,
  lostStories,
  storyExcerpt,
} from '../personalHome.js'
import {
  isConfigLost,
  isConfigRetrying,
  listStories,
  LONG_PATIENCE,
  recordingsConfig,
} from '../recordings/api.js'
import {draftAccount} from '../recordings/drafts.js'
import {isToldBy, savedWords} from '../recordings/format.js'
import {sharedOutbox} from '../recordings/outbox.js'
import {recordingStyles} from '../recordings/styles.js'
import {matchesStory} from '../recordings/storySearch.js'
import {storyRevision} from '../recordings/storyTranscriptState.js'
import {loadWrittenStories, storyParagraphs} from '../stories.js'
import '../components/GrampsjsRecordButton.js'
import '../components/GrampsjsStoryCard.js'
import {GrampsjsView} from './GrampsjsView.js'

// How long the first parts wait for the others, so that less moves
const PATIENCE = 3000
const STORIES_PATIENCE = 30000
const STORIES_FAILED = "Some stories didn't load."
const SIGN_IN_AGAIN = 'Please sign in again.'
const needsSignIn = error =>
  error?.status === 401 || error instanceof SessionExpiredError

const isOwnStory = (story, reader) =>
  story.recorder?.you || isToldBy(story, reader)

const newestFirst = (a, b) => new Date(b.created_at) - new Date(a.created_at)

// What the reader recorded or tells, and what the others have shared. No story
// is in both. An admin may also read what others have not shared yet, and that
// is in neither.
export function sortStories({mine = [], all = [], reader = null}) {
  const own = new Map()
  for (const story of [
    ...mine,
    ...all.filter(story => isOwnStory(story, reader)),
  ]) {
    if (storyRevision(story) >= storyRevision(own.get(story.id)))
      own.set(story.id, story)
  }
  return {
    own: [...own.values()].sort(newestFirst),
    family: all
      .filter(
        ({id, state, visibility}) =>
          state === 'saved' && visibility === 'shared' && !own.has(id)
      )
      .sort(newestFirst),
  }
}

// Everything that somebody told: recordings, and the stories in the tree
export class GrampsjsViewStories extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      recordingStyles,
      css`
        :host {
          line-height: 1.45;
          font-size: 1.0625rem;
        }

        h1 {
          margin: 0 0 16px;
        }

        section {
          margin-block-start: 36px;
        }

        h2 {
          margin: 0 0 14px;
          font-size: 1.375rem;
        }

        ul {
          display: grid;
          grid-template-columns: repeat(
            auto-fill,
            minmax(min(100%, 30rem), 1fr)
          );
          align-items: start;
          gap: 16px;
          max-width: 80rem;
          margin: 0;
          padding: 0;
          list-style: none;
        }

        li {
          display: grid;
          gap: 12px;
          min-width: 0;
        }

        li p,
        li h3 {
          margin: 0;
        }

        .note {
          display: grid;
          gap: 10px;
          justify-items: start;
        }

        .written {
          gap: 0 32px;
        }

        .written li {
          gap: 4px;
          padding: 12px 0 16px;
          border-block-start: 1px solid var(--recording-line);
        }

        .written h3 {
          font-size: 1.1875rem;
          line-height: 1.3;
        }

        .written a {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
        }

        section > p {
          margin: 16px 0 0;
        }

        form {
          display: grid;
          gap: 8px;
          margin-block: 24px;
          max-width: 32rem;
        }

        input {
          box-sizing: border-box;
          width: 100%;
          min-height: 52px;
          padding: 8px 12px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 8px;
          font: inherit;
          color: inherit;
          background: transparent;
        }

        form p {
          margin: 0;
        }

        form [role='status'] {
          min-block-size: 1lh;
        }

        #failed {
          display: grid;
          gap: 10px;
          justify-items: start;
          margin-block-start: 36px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _config: {state: true},
      _configRequest: {state: true},
      _reserveRecordSpace: {state: true},
      _mine: {state: true},
      _all: {state: true},
      _queue: {state: true},
      _device: {state: true},
      _devicePending: {state: true},
      _written: {state: true},
      _late: {state: true},
      _reader: {state: true},
      _failed: {state: true},
      _recordingsProblem: {state: true},
      _pending: {state: true},
      _shown: {state: true},
      _query: {state: true},
      _search: {state: true},
    }
  }

  constructor() {
    super()
    this._forget()
    this._resumeReading = ({detail}) => {
      if (!this.active || detail.auth !== this.appState.auth) return
      if (
        this._failed ||
        this._recordingsProblem ||
        isConfigLost(detail.auth)
      ) {
        this._failed = false
        this._recordingsProblem = ''
        if (
          !this._written &&
          !this._stalled &&
          this._writtenPendingTurn !== this._turn
        )
          this._part('_written', this._loadWritten())
        if (
          this._config !== undefined &&
          !this._configPending &&
          (!this._mine || !this._all || (this._isAdmin && !this._queue))
        )
          this._loadRecordings({again: !this._config})
        if (this._stalled) this._failed = true
      }
      if (this._search?.interrupted) this._submitSearch()
    }
    this._configChanged = ({detail: {auth, config, error}}) => {
      if (
        !this.active ||
        !this._isCurrent(auth, this._turn) ||
        this._configPending ||
        this._config === undefined
      )
        return
      const wasOn = Boolean(this._config)
      this._configRequest = Promise.resolve(config)
      this._applyConfig(auth, config)
      if (needsSignIn(error)) this._recordingsProblem = SIGN_IN_AGAIN
      if (config && !wasOn) this._loadLists(auth)
    }
    this._heard = ({detail: {key}}) => {
      if (this._device.some(row => row.key === key)) this._readDevice()
    }
  }

  connectedCallback() {
    super.connectedCallback()
    sharedOutbox().addEventListener('change', this._heard)
    window.addEventListener('reading:resumed', this._resumeReading)
    window.addEventListener('recordings:config', this._configChanged)
  }

  disconnectedCallback() {
    sharedOutbox().removeEventListener('change', this._heard)
    window.removeEventListener('reading:resumed', this._resumeReading)
    window.removeEventListener('recordings:config', this._configChanged)
    clearTimeout(this._loadTimer)
    clearTimeout(this._searchTimer)
    this._listRequest?.abort()
    this._listRequest = undefined
    this._search = null
    super.disconnectedCallback()
  }

  _forget() {
    // An answer to an earlier question comes too late.
    this._turn = (this._turn ?? 0) + 1
    this._listRequest?.abort()
    this._listRequest = undefined
    clearTimeout(this._searchTimer)
    this._search = null
    this._query = ''
    this._config = undefined
    this._configPending = null
    this._reserveRecordSpace = false
    this._mine = undefined
    this._all = undefined
    this._queue = undefined
    this._device = []
    this._written = undefined
    this._reader = undefined
    this._late = false
    this._devicePending = false
    this._stalled = false
    this._failed = false
    this._recordingsProblem = ''
    this._pending = 0
    this._shown = false
    this._sectionOrder = []
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    const {auth} = this.appState
    const account = draftAccount(auth)
    const session = auth?.session
    if (
      account !== this._account ||
      session !== this._session ||
      changed.has('active')
    ) {
      this._session = session
      this._account = account
      if (this.active) this._load()
      else {
        clearTimeout(this._loadTimer)
        this._forget()
      }
    }
    const canSearch = this._config?.features?.transcripts === true
    this._showSearchResults =
      canSearch && Boolean(this._search?.stories || this._search?.failed)
    if (!this._shown || this._showSearchResults) return

    const {linkedPerson} = this.appState
    const reader = linkedPerson === undefined ? this._reader : linkedPerson
    const {own, family} = sortStories({
      mine: this._mine?.stories,
      all: this._all?.stories,
      reader,
    })
    const entries = this._ownEntries(own)
    this._sections = {
      search: canSearch ? this._renderSearch() : nothing,
      own:
        entries.length || this._mine?.more ? this._renderOwn(entries) : nothing,
      // Until it is known who the reader is, one of theirs could be here.
      family:
        reader !== undefined && (family.length || this._all?.more)
          ? this._renderFamily(family)
          : nothing,
      queue: this._renderQueue(),
      written: this._renderWritten(),
    }
    for (const [name, content] of Object.entries(this._sections)) {
      if (content !== nothing && !this._sectionOrder.includes(name))
        this._sectionOrder.push(name)
    }
  }

  get _isAdmin() {
    return Boolean(this.appState.permissions?.canEdit)
  }

  // Every part for itself: one that fails takes nothing from the others.
  async _part(name, step) {
    const {_turn: turn} = this
    const written = name === '_written'
    const device = name === '_device'
    if (written) this._writtenPendingTurn = turn
    if (device) this._devicePending = true
    else this._pending += 1
    try {
      const found = await step
      if (turn === this._turn && (written || this._config !== null))
        this[name] = found
    } catch (error) {
      if (turn !== this._turn || (!written && this._config === null)) return
      if (written) {
        this._failed = true
        this._stalled = error.stalled
      } else {
        if (name === '_queue') this._queue ??= null
        if (needsSignIn(error)) this._recordingsProblem = SIGN_IN_AGAIN
        else this._recordingsProblem ||= STORIES_FAILED
      }
    } finally {
      if (turn === this._turn) {
        if (written) this._writtenPendingTurn = undefined
        if (device) this._devicePending = false
        else this._pending -= 1
      }
    }
  }

  async _load({again = false} = {}) {
    if (again) {
      this._turn += 1
      this._listRequest?.abort()
      this._listRequest = undefined
      this._late = false
      this._devicePending = false
      this._stalled = false
      this._failed = false
      this._recordingsProblem = ''
      this._pending = 0
    } else this._forget()
    clearTimeout(this._loadTimer)
    this._loadTimer = setTimeout(() => {
      this._late = true
    }, STORIES_PATIENCE)
    const {_turn: turn} = this
    const parts = Promise.all([
      this._part('_written', this._loadWritten()),
      this._loadRecordings({again, fresh: again}),
    ])
    if (again) return parts
    let timer
    await Promise.race([
      parts,
      new Promise(resolve => {
        timer = setTimeout(resolve, PATIENCE)
      }),
    ])
    clearTimeout(timer)
    if (turn !== this._turn) return
    this._reserveRecordSpace =
      this._config === undefined ||
      this._config?.retry === true ||
      isConfigLost(this.appState.auth) ||
      isConfigRetrying(this.appState.auth)
    this._shown = true
  }

  _retry(event) {
    const {renderRoot} = this
    if (renderRoot.activeElement === event.currentTarget)
      renderRoot.querySelector('h1').focus({preventScroll: true})
    this._load({again: true})
  }

  // The same rule as on Home: a story with a child of the reader who died does
  // not meet them here. Until it is sure whom they lost, there is no list.
  async _loadWritten() {
    const get = listReader(
      url => this.appState.apiGet(url, {background: true}),
      this.appState.auth
    )
    const ask = async url => {
      const {data} = await get(url)
      if (!data || typeof data !== 'object') throw new Error('request failed')
      return data
    }
    const {linkedPerson} = this.appState
    // The app's lookup may be interrupted before it sets linkedPerson.
    const {_turn: turn} = this
    const reader = linkedPerson?.handle
      ? linkedPerson
      : ask('/api/users/-/').then(({person_handle: handle}) => {
          const person = {handle}
          if (linkedPerson === undefined && turn === this._turn)
            this._reader = person
          return person
        })
    const [stories, person] = await Promise.all([
      loadWrittenStories(get, this.appState.i18n?.lang),
      reader,
    ])
    const me = person?.handle
    if (!me || !stories.length) return stories
    const [people, families] = await Promise.all(
      [PEOPLE_URL, FAMILIES_URL].map(ask)
    )
    const isLost = lostStories({people, families, me})
    return stories.filter(event => !isLost(event))
  }

  _isCurrent(auth, turn) {
    return (
      this.isConnected &&
      turn === this._turn &&
      auth === this.appState.auth &&
      this._session === auth?.session &&
      !this._session?.signal?.aborted &&
      this._account === auth?.claims?.sub
    )
  }

  async _loadRecordings({again = false, fresh = false} = {}) {
    const {auth} = this.appState
    const {_turn: turn} = this
    this._pending += 1
    const request = recordingsConfig(auth, {
      again,
      fresh,
      patience: LONG_PATIENCE,
      onError: error => {
        if (this._isCurrent(auth, turn) && needsSignIn(error))
          this._recordingsProblem = SIGN_IN_AGAIN
      },
    })
    this._configRequest = this._configPending = request
    try {
      const config = await request
      if (!this._isCurrent(auth, turn)) return
      this._applyConfig(auth, config)
      if (config) return this._loadLists(auth)
      if (auth.readingBlock) this._recordingsProblem ||= STORIES_FAILED
    } finally {
      if (this._configPending === request) this._configPending = null
      if (turn === this._turn) this._pending -= 1
    }
  }

  _applyConfig(auth, config) {
    this._config = config
    if (!config && !isConfigLost(auth)) {
      this._mine = undefined
      this._all = undefined
      this._queue = undefined
      this._device = []
      this._search = null
      this._recordingsProblem = ''
    }
  }

  _loadLists(auth) {
    const {_turn: turn} = this
    this._listRequest ??= new AbortController()
    const {signal} = this._listRequest
    let checked
    const read = async filters => {
      try {
        return await listStories(auth, filters, {signal})
      } catch (error) {
        if (error.status === 404 && this._isCurrent(auth, turn)) {
          checked ??= recordingsConfig(auth, {
            fresh: true,
            patience: LONG_PATIENCE,
          }).then(config => {
            if (!this._isCurrent(auth, turn) || isConfigLost(auth)) return
            this._configRequest = Promise.resolve(config)
            this._applyConfig(auth, config)
          })
          await checked
        }
        throw error
      }
    }
    return Promise.all([
      this._devicePending ? null : this._part('_device', this._deviceRows()),
      this._part('_mine', read({mine: 1})),
      this._part('_all', read({})),
      this._isAdmin ? this._part('_queue', read({queue: 1})) : null,
    ])
  }

  // What this device has and the service does not have yet
  async _deviceRows() {
    const outbox = sharedOutbox()
    const rows = await outbox
      .stories(this._account)
      .then(stories =>
        Promise.all(
          stories
            .filter(({synced, discarded}) => !synced && !discarded)
            .map(async row => ({...row, ...(await outbox.summary(row.key))}))
        )
      )
      .catch(() => null)
    return rows?.filter(({parts}) => parts) ?? this._device
  }

  async _readDevice() {
    const {_turn: turn, _device: before} = this
    const rows = await this._deviceRows()
    if (turn !== this._turn || !this._config) return
    this._device = rows
    // One that has arrived is now the service's to tell.
    if (before.some(({key}) => !this._device.some(row => row.key === key))) {
      const {auth} = this.appState
      this._part('_mine', listStories(auth, {mine: 1}))
    }
  }

  // ---- What the page shows ----

  renderContent() {
    const heading = html`<h1 tabindex="-1">${this._('Stories')}</h1>
      <grampsjs-record-button
        .appState=${this.appState}
        .configRequest=${this._configRequest}
        .reserveSpace=${this._reserveRecordSpace}
        label="Record a story"
        ways
      ></grampsjs-record-button>`
    const pending = this._pending > 0 || (this._config && this._devicePending)
    const loading =
      !this._shown || (pending && !this._late)
        ? html`<p role="status">${this._('Loading…')}</p>`
        : nothing
    const failure =
      !this.appState.auth?.readingBlock &&
      (this._failed ||
        this._recordingsProblem ||
        isConfigLost(this.appState.auth) ||
        (pending && this._late))
        ? html`<div id="failed">
            <p role="alert">
              ${this._(this._recordingsProblem || STORIES_FAILED)}
            </p>
            <button type="button" @click=${this._retry}>
              ${this._('Try again')}
            </button>
          </div>`
        : nothing
    if (!this._shown) return html`${heading} ${loading}`
    if (this._showSearchResults)
      return html`${heading} ${this._renderSearch()} ${this._renderResults()}
      ${failure} ${loading}`
    const {own, family, written} = this._sections
    const isEmpty = [own, family, written].every(part => part === nothing)
    return html`${heading}
    ${repeat(
      this._sectionOrder.filter(name => this._sections[name] !== nothing),
      name => name,
      name => this._sections[name]
    )}
    ${isEmpty && loading === nothing && failure === nothing
      ? html`<p id="empty">
          ${this._(
            'No stories yet. They appear here as soon as somebody tells one.'
          )}
        </p>`
      : nothing}
    ${failure} ${loading}`
  }

  _renderSearch() {
    return html`<form
      role="search"
      @submit=${event => {
        event.preventDefault()
        this._submitSearch()
      }}
    >
      <label for="query">${this._('Search stories')}</label>
      <p id="hint" class="quiet">
        ${this._('A name, a question, or anything that was said')}
      </p>
      <input
        id="query"
        type="text"
        autocomplete="off"
        maxlength="200"
        aria-describedby="hint"
        .value=${this._query}
        @input=${event => this._type(event.target.value)}
      />
      <div class="row">
        <button type="submit" ?disabled=${!this._query.trim()}>
          ${this._('Search')}
        </button>
        <button
          type="button"
          ?disabled=${!this._query}
          @click=${() => {
            this._type('')
            this.updateComplete.then(() =>
              this.renderRoot.querySelector('#query')?.focus()
            )
          }}
        >
          ${this._('Clear')}
        </button>
      </div>
      ${this._search?.stories || this._search?.failed
        ? nothing
        : html`<p role="status">
            ${this._search?.loading ? this._('Searching…') : nothing}
          </p>`}
    </form>`
  }

  _type(value) {
    const query = Array.from(value).slice(0, 200).join('')
    if (query === this._query) return
    clearTimeout(this._searchTimer)
    this._query = query
    const q = query.trim()
    const loading = Array.from(q).length >= 2
    // A new object also invalidates any reply still on its way.
    this._search =
      q && (loading || this._search?.stories)
        ? {
            ...this._search,
            loading,
            failed: '',
            interrupted: false,
          }
        : null
    if (loading) this._searchTimer = setTimeout(() => this._submitSearch(), 400)
  }

  _corrected(event) {
    if (!this._search || event.detail.checkFailed) return
    const card = event.target
    const kept = new Map(this._search.kept)
    if (this._search.stories) {
      const index = [...event.currentTarget.children].indexOf(
        card.parentElement
      )
      kept.set(card.story.id, {story: card.story, own: card.own, index})
    }
    this._submitSearch(kept)
  }

  async _submitSearch(kept) {
    clearTimeout(this._searchTimer)
    const q = this._query.trim()
    if (!q || this._config?.features?.transcripts !== true) return
    const search = {
      q: this._search?.q,
      kept: kept ?? this._search?.kept,
      stories: this._search?.stories,
      more: this._search?.more,
      loading: true,
    }
    this._search = search
    const {auth} = this.appState
    const {session} = auth
    const account = auth.claims?.sub
    const current = () =>
      this._search === search &&
      this.appState.auth?.session === session &&
      this.appState.auth?.claims?.sub === account
    try {
      const {stories, more} = await listStories(auth, {q})
      if (current())
        this._search = {
          q,
          stories,
          more,
          kept: q === search.q ? search.kept : undefined,
        }
    } catch (error) {
      if (current()) {
        const interrupted = Boolean(auth.readingBlock)
        this._search = {
          failed: interrupted
            ? ''
            : needsSignIn(error)
            ? SIGN_IN_AGAIN
            : "The search didn't work.",
          interrupted,
        }
      }
    }
  }

  _renderResults() {
    const {q, stories, more, failed, loading, kept} = this._search
    if (failed)
      return html`<div role="alert">
        <p>${this._(failed)}</p>
        <button type="button" @click=${() => this._submitSearch()}>
          ${this._('Try again')}
        </button>
      </div>`
    const {linkedPerson} = this.appState
    const recordings = [...(stories ?? [])]
    const mine = new Set(
      recordings.filter(story => isOwnStory(story, linkedPerson))
    )
    recordings.sort(
      (a, b) => newestFirst(a, b) || Number(mine.has(b)) - Number(mine.has(a))
    )
    const written = (this._written ?? [])
      .filter(event => {
        const title = event.description?.trim() || this._('Story')
        const text = storyParagraphs(event.extended?.notes).join(' ')
        return matchesStory(`${title} ${text}`, q)
      })
      .reverse()
    const count = recordings.length + written.length
    const results = new Map(recordings.map(story => [story.id, story]))
    // A correction may remove the match. Keep the open card in its place,
    // but count only the new matches and never reuse the previous excerpt.
    kept?.forEach(({story, own: isOwn, index}, id) => {
      const match = recordings.findIndex(item => item.id === id)
      if (match >= 0) recordings[match] = story
      else recordings.splice(index, 0, story)
      if (isOwn) mine.add(story)
    })
    let message = this._(
      'No stories found for “%s”. Try fewer or other words.',
      q
    )
    if (count === 1) message = this._('1 story found')
    if (count > 1) message = this._('%s stories found', count)
    return html`
      <p role="status">
        ${loading ? this._('Searching…') : message}
        ${!loading && more
          ? html`<br />${this._(
                'Only the first 200 matching recordings are shown.'
              )}`
          : nothing}
      </p>
      <ul
        @story:changed=${this._changed}
        @story-words:corrected=${this._corrected}
      >
        ${repeat(
          recordings,
          story => story.id,
          story =>
            html`<li>
              ${this._renderCard(
                story,
                mine.has(story),
                q,
                results.get(story.id) ?? null
              )}
            </li>`
        )}
      </ul>
      <ul class="written">
        ${written.map(event => this._renderEvent(event))}
      </ul>
    `
  }

  _renderSection(id, title, content, isCut) {
    return html`<section aria-labelledby=${id}>
      <h2 id=${id}>${this._(title)}</h2>
      ${content}
      ${isCut
        ? html`<p class="quiet">
            ${this._(
              'This list is long, so the oldest recordings are missing.'
            )}
          </p>`
        : nothing}
    </section>`
  }

  _renderCard(story, isOwn, query, result) {
    return html`<grampsjs-story-card
      .appState=${this.appState}
      .story=${story}
      .features=${this._config?.features}
      .query=${query}
      .searchResult=${result}
      ?own=${isOwn}
      links
    ></grampsjs-story-card>`
  }

  _ownEntries(stories) {
    const known = new Set(stories.map(({id}) => id))
    const here = new Map(this._device.map(row => [row.remoteId, row]))
    return [
      ...this._device
        .filter(({remoteId}) => !known.has(remoteId))
        .map(row => ({key: row.key, row})),
      ...stories
        .map(story => ({key: story.id, story, row: here.get(story.id)}))
        // Somebody who tapped Record and said nothing has no story.
        .filter(
          ({story, row}) => row || story.state === 'saved' || story.duration_ms
        ),
    ]
  }

  _renderOwn(entries) {
    return this._renderSection(
      'own',
      'Your stories',
      html`<ul
        @story:changed=${this._changed}
        @story-words:corrected=${this._corrected}
      >
        ${repeat(
          entries,
          ({key}) => key,
          ({story, row}) => html`<li>
            ${row ? this._renderHere(row) : nothing}
            ${story?.state === 'saved'
              ? this._renderCard(story, true)
              : nothing}
            ${!row && story.state !== 'saved'
              ? this._renderElsewhere(story)
              : nothing}
          </li>`
        )}
      </ul>`,
      this._mine?.more
    )
  }

  _renderHere(row) {
    const about = row.spark?.title
    const waiting = about
      ? this._('Your story about %s is waiting on this device.', about)
      : this._('Your last story is waiting on this device.')
    const words = row.finished ? waiting : this._unfinishedWords(row)
    return html`<div class="note">
      <p><strong>${words}</strong> ${savedWords(row, this._.bind(this))}</p>
      ${row.finished
        ? nothing
        : html`<a class="button" rel="external" href="/record"
            >${this._(
              this._config?.can_record === false
                ? 'Finish it'
                : 'Continue your story'
            )}</a
          >`}
    </div>`
  }

  _unfinishedWords({spark}) {
    return spark?.title
      ? this._("Your story about %s isn't finished yet.", spark.title)
      : this._("One of your stories isn't finished yet.")
  }

  _renderElsewhere(story) {
    return html`<div class="note">
      <p>
        <strong>${this._unfinishedWords(story)}</strong>
        ${this._('You can finish it on the device you recorded it with.')}
      </p>
    </div>`
  }

  _renderFamily(stories) {
    return this._renderSection(
      'family',
      'Told by the family',
      html`<ul
        @story:changed=${this._changed}
        @story-words:corrected=${this._corrected}
      >
        ${repeat(
          stories,
          ({id}) => id,
          story => html`<li>${this._renderCard(story, false)}</li>`
        )}
      </ul>`,
      this._all?.more
    )
  }

  // For admins: how many stories wait for a decision, and the way to the
  // deleted ones
  _renderQueue() {
    if (!this._isAdmin || this._queue === undefined) return nothing
    const {stories = [], more} = this._queue ?? {}
    const count = stories.filter(({state}) => state === 'saved').length
    return html`<p id="queue">
      <a class="button" href="/new-stories"
        >${count
          ? this._('Waiting for you: %s', more ? `${count}+` : count)
          : this._('New and deleted stories')}</a
      >
    </p>`
  }

  _renderWritten() {
    if (!this._written?.length) return nothing
    return this._renderSection(
      'written',
      'Written stories',
      html`<ul class="written">
          ${this._written.map(event => this._renderEvent(event))}
        </ul>
        <p>
          <a class="button" href="/map?stories"
            >${this._('See them on the map')}</a
          >
        </p>`
    )
  }

  _renderEvent(event) {
    const title = event.description?.trim() || this._('Story')
    // Of a painful story only the title: the reader decides to go on.
    const isHard = isPainful(event)
    const [first = ''] = isHard ? [] : storyParagraphs(event.extended?.notes)
    const when = isHard ? '' : displayDate(event.profile?.date ?? '')
    return html`<li>
      <h3><a href="/event/${event.gramps_id}">${title}</a></h3>
      ${when ? html`<p class="quiet">${when}</p>` : nothing}
      ${first && first !== title
        ? html`<p>${storyExcerpt(first, 160)}</p>`
        : nothing}
    </li>`
  }

  // After a story was shared, hidden or deleted here
  _changed({detail: {id, story}}) {
    const renew = list =>
      list && {
        ...list,
        stories: list.stories.flatMap(old => {
          if (old.id !== id) return [old]
          return story?.state === 'saved' ? [story] : []
        }),
      }
    if (this._search?.stories) {
      this._search.kept?.delete(id)
      this._search.stories = renew(this._search).stories
      this.requestUpdate()
    }
    this._mine = renew(this._mine)
    this._all = renew(this._all)
    if (this._isAdmin)
      this._part('_queue', listStories(this.appState.auth, {queue: 1}))
  }
}

customElements.define('grampsjs-view-stories', GrampsjsViewStories)
