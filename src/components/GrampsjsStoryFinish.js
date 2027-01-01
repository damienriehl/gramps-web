import {css, html, LitElement, nothing} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {loadStory, LONG_PATIENCE, recordingsConfig} from '../recordings/api.js'
import {
  describeSpark,
  fullWords,
  isToldBy,
  savedWords,
} from '../recordings/format.js'
import {
  answersOf,
  isInterview,
  isPaused,
  PAUSED,
} from '../recordings/interview.js'
import {sharedOutbox} from '../recordings/outbox.js'
import {recordingStyles} from '../recordings/styles.js'
import {sharedUploader, WAITING} from '../recordings/uploader.js'
import {fireEvent} from '../util.js'
import './GrampsjsStoryActions.js'
import './GrampsjsStoryCredits.js'
import './GrampsjsStoryDiscard.js'
import {
  answerNotice,
  listenChoices,
  renderListen,
  restoreChoices,
} from './storyListen.js'
import {storyProblem} from './storyProblem.js'

const done = {
  share: ['Shared', 'Your family can hear this story now.'],
  send: ['Sent', 'A family admin listens first and then shares it.'],
  private: [
    'Kept private',
    'Only you and family admins can hear it. The storyteller can too, once an admin has confirmed who they are.',
  ],
  privateOwn: ['Kept private', 'Only you and family admins can hear it.'],
  // After an older copy came back, an admin looks at the story first.
  held: [
    'Saved',
    'A family admin will look at this before the family hears it.',
  ],
  delete: ['Deleted', 'A family admin can restore it for 30 days.'],
  discard: ['Deleted', 'It’s no longer on this device.'],
  discardPartly: [
    'Deleted',
    'It’s no longer on this device. For 30 days, a family admin can restore the part that was sent.',
  ],
}

// After Stop: hear it, say who tells it and whom it is about, and share it.
// The story can still be on its way. What the person chooses is kept until it
// has arrived.
class GrampsjsStoryFinish extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: block;
        }

        h1 {
          margin: 0 0 20px;
          line-height: 1.2;
        }

        .parts {
          display: grid;
          gap: 36px;
          max-width: 40rem;
        }

        .parts > * {
          min-width: 0;
        }

        progress {
          display: block;
          width: 100%;
          height: 12px;
          margin-block: 10px;
          accent-color: var(--md-sys-color-primary);
        }

        .end {
          display: grid;
          gap: 12px;
        }

        .end p {
          margin: 0;
        }

        @media (min-width: 1100px) {
          .parts {
            grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
            grid-template-rows: auto 1fr;
            gap: 32px 56px;
            max-width: 74rem;
          }

          .parts .names {
            grid-column: 2;
            grid-row: 1 / span 2;
          }

          .parts .end {
            grid-column: 1;
            align-content: start;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      // the key in the outbox, or the id of a story that has gone out
      storyKey: {type: String},
      storyId: {type: String},
      spark: {attribute: false},
      // stopped by itself at the longest a story may be
      longest: {type: Number},
      // the recording is an interview with `teller`, if they are named already
      interview: {type: Boolean},
      teller: {attribute: false},
      // whom it is about, if the person said so before a reload
      about: {attribute: false},
      // {index: true} for the questions that were skipped
      skipped: {attribute: false},
      _story: {state: true},
      _sums: {state: true},
      _suggested: {state: true},
      _choice: {state: true},
      _done: {state: true},
      _problem: {state: true},
      // the recorder found no room on the device
      full: {type: Boolean},
      _waiting: {state: true},
      _features: {state: true},
      _busy: {state: true},
      _answerNotice: {state: true},
      _askShare: {state: true},
      _told: {state: true},
    }
  }

  constructor() {
    super()
    this.storyKey = ''
    this.storyId = ''
    this.spark = null
    this.longest = 0
    this.interview = false
    this.teller = null
    this.about = null
    this.skipped = {}
    this._story = null
    this._sums = null
    this._suggested = null
    this._choice = ''
    this._done = ''
    this._problem = ''
    this._waiting = false
    this.full = false
    this._busy = false
  }

  connectedCallback() {
    super.connectedCallback()
    this._listeners = new AbortController()
    const {signal} = this._listeners
    window.addEventListener(
      'reading:resumed',
      ({detail}) => {
        if (detail.auth === this.appState.auth && this.storyId && !this._story)
          this._load()
      },
      {signal}
    )
    this._outbox = sharedOutbox()
    this._uploader = sharedUploader(this.appState.auth)
    const listen = (target, name, heard) =>
      target.addEventListener(
        name,
        ({detail}) => {
          const isMine =
            (this.storyKey && detail.key === this.storyKey) ||
            (detail.id && detail.id === this.storyId)
          if (name === 'state' || isMine) heard(detail)
        },
        {signal}
      )
    listen(this._outbox, 'change', () => this._count())
    listen(this._uploader, 'saved', ({id}) => {
      this.storyId = id
      this._load()
    })
    listen(this._uploader, 'chosen', detail => this._chosen(detail))
    listen(this._uploader, 'refused', detail => {
      // It ends there and goes on to be saved.
      if (detail.code === 'too_long') return
      this._choice = ''
      this._problem = isPaused(detail, this.interview)
        ? this._(PAUSED)
        : storyProblem(detail, this._.bind(this))
    })
    listen(this._uploader, 'state', ({state, words}) => {
      this._waiting = state === WAITING
      this._told = words
    })
    this.addEventListener(
      'story:busy',
      ({detail}) => {
        this._busy = detail.busy
      },
      {signal}
    )
    listenChoices(this, signal)
    listen(this._uploader, 'askShare', () => {
      this._choice = ''
    })
    const {auth} = this.appState
    recordingsConfig(auth, {patience: LONG_PATIENCE}).then(config => {
      if (!signal.aborted && auth === this.appState.auth)
        this._features = config?.features
    })
    this._waiting = this._uploader.state === WAITING
    this._told = this._uploader.words
    if (this.storyId) this._load()
    else this._findOut()
    if (this.spark) this._describe(this.spark)
  }

  disconnectedCallback() {
    this._listeners.abort()
    super.disconnectedCallback()
  }

  willUpdate(changed) {
    if (changed.has('_story')) restoreChoices(this, this._story)
  }

  firstUpdated() {
    this.renderRoot.querySelector('h1')?.focus()
  }

  // A short story can have gone out before this page listened.
  async _findOut() {
    await this._count()
    const row = await this._outbox.story(this.storyKey).catch(() => null)
    if (row?.synced && row.remoteId && !this.storyId) {
      this.storyId = row.remoteId
      this._load()
    } else if (this._uploader.refused.has(this.storyKey)) {
      this._problem = isPaused(
        {status: this._uploader.refused.get(this.storyKey)},
        this.interview
      )
        ? this._(PAUSED)
        : storyProblem({status: 400}, this._.bind(this))
    }
  }

  async _count() {
    this.requestUpdate()
    if (this.storyId) return
    this._sums = await this._outbox
      .summary(this.storyKey)
      .catch(() => this._sums)
  }

  async _load() {
    try {
      const story = await loadStory(this.appState.auth, this.storyId)
      this._story = story
      if (!this.spark && story.spark?.type) this._describe(story.spark)
      this._problem = ''
    } catch (error) {
      if (this.appState.auth.readingBlock) return
      this._problem = storyProblem(error, this._.bind(this))
    }
  }

  async _describe(spark) {
    this._suggested = await describeSpark(this.appState, spark).catch(
      () => null
    )
  }

  render() {
    if (this._done) return this._renderDone()
    const asks = this.interview || isInterview(this._story)
    // A story from an address says only then who asked and who told it.
    const isKnown = Boolean(this.storyKey || this._story)
    return html`
      <h1 tabindex="-1">${this._(asks ? 'Your interview' : 'Your story')}</h1>
      ${this.longest
        ? html`<p class="note" role="status" id="full">
            ${this.longest === 7200000
              ? this._(
                  this._story
                    ? 'This recording reached 2 hours and is saved. You can start another.'
                    : 'This recording reached 2 hours.'
                )
              : this._(
                  this._story
                    ? 'This recording reached its longest length and is saved. You can start another.'
                    : 'This recording reached its longest length.'
                )}
          </p>`
        : ''}
      ${this._renderFull()}
      <div class="parts">
        <div class="listen">${this._renderListen()}</div>
        ${isKnown
          ? html`<grampsjs-story-credits
              class="names"
              .appState=${this.appState}
              .story=${this._story}
              .suggested=${this._suggested}
              .teller=${this.teller}
              .about=${this.about}
              ?asks=${asks}
              ?fill=${!this._story?.storyteller}
              @story-credits:changed=${this._named}
            ></grampsjs-story-credits>`
          : nothing}
        <div class="end">${this._renderEnd()}</div>
      </div>
    `
  }

  get _isOwn() {
    return isToldBy(this._story, this.appState.linkedPerson)
  }

  // The page has to stay open while the device has no room for the story.
  get _isLoose() {
    return (
      (this.full && !this._story) ||
      this._outbox.isLoose(this.storyKey || undefined)
    )
  }

  _renderFull() {
    if (!this._isLoose) return nothing
    return html`<p class="note" role="alert" id="full-device">
      ${this._(fullWords())}
    </p>`
  }

  _waitingWords() {
    const _ = this._.bind(this)
    if (this._isLoose) return this._told || _('No connection.')
    return this._told
      ? `${this._told} ${_('This device keeps what isn’t saved yet.')}`
      : _(
          "No connection. Your story is on this device, and it's sent when you're online and signed in here."
        )
  }

  _renderListen() {
    if (this.storyId && this.appState.auth.readingBlock) {
      return html`<p role="status">${this._('Your story is saved.')}</p>`
    }
    if (this._story) {
      return renderListen(this, this._story, this._features, {
        eager: true,
        skipped: this.skipped,
        busy: Boolean(this._choice),
      })
    }
    const {recordedMs = 0, savedMs = 0} = this._sums ?? {}
    const _ = this._.bind(this)
    return html`<div class="note" role="status">
      ${this._waiting
        ? this._waitingWords()
        : _('Saving your story. You can listen to it in a moment.')}
      ${recordedMs
        ? html`<progress
              max=${recordedMs}
              value=${savedMs}
              aria-label=${_('Saved so far')}
            ></progress>
            ${savedWords({recordedMs, savedMs}, _)}`
        : nothing}
    </div>`
  }

  _renderEnd() {
    const allowed = this._story?.can ?? []
    // Nothing is left to hear, so there is nothing to share.
    const isEmpty =
      this._features?.interview === true &&
      isInterview(this._story) &&
      answersOf(this._story).every(({isOut}) => isOut)
    const can = isEmpty
      ? allowed.filter(action => !['share', 'send'].includes(action))
      : allowed
    return html`
      ${answerNotice(this)}
      ${this._problem
        ? html`<p role="alert" class="error">${this._problem}</p>
            <div>
              <button type="button" id="again" @click=${this._again}>
                ${this._('Try again')}
              </button>
            </div>`
        : nothing}
      ${this._choice
        ? html`<p role="status">
            ${this._(
              this._waiting && !this._told && !this._isLoose
                ? "No connection. Your choice is on this device, and it counts when you're online and signed in here."
                : 'One moment…'
            )}
          </p>`
        : nothing}
      ${this._story
        ? html`<grampsjs-story-actions
              big
              .appState=${this.appState}
              .can=${can}
              .story=${this._story}
              ?askShare=${this._askShare}
              ?busy=${Boolean(this._choice) || this._busy}
              ?own=${this._isOwn}
              @story:action=${({detail}) =>
                this._choose(detail.action, detail.confirmed)}
            ></grampsjs-story-actions>
            ${can.includes('share') && this._story.visibility === 'undecided'
              ? html`<p class="quiet">
                  ${this._(
                    'Until you share it, only you and family admins can hear it.'
                  )}
                </p>`
              : nothing}`
        : html`<p class="quiet">
              ${this._('You can share your story as soon as it is saved.')}
            </p>
            ${this.storyKey && !this.storyId
              ? html`<grampsjs-story-discard
                  .appState=${this.appState}
                  storyKey=${this.storyKey}
                  @story-discard:done=${({detail: {partly}}) =>
                    this._end(partly ? 'discardPartly' : 'discard')}
                ></grampsjs-story-discard>`
              : nothing}`}
    `
  }

  _renderDone() {
    const [title, words] =
      done[this._done === 'private' && this._isOwn ? 'privateOwn' : this._done]
    const path = this._suggested?.path
    return html`
      <h1 tabindex="-1">${this._(title)}</h1>
      <p role="status">${this._(words)}</p>
      <div class="row">
        <button
          type="button"
          class="main"
          @click=${() => fireEvent(this, 'story-finish:another')}
        >
          ${this._('Record another story')}
        </button>
        ${path && this._suggested.title
          ? html`<a class="button" href="/${path}"
              >${this._('Go to %s', this._suggested.title)}</a
            >`
          : nothing}
      </div>
    `
  }

  // Kept at once, so that a story whose recorder leaves still has its names
  _named({detail}) {
    this._uploader
      .choose({key: this.storyKey, id: this.storyId}, {patch: detail})
      .catch(() => {})
  }

  async _choose(action, confirmed) {
    if (this._busy || this._choice) return
    this._choice = action
    this._askShare = false
    this._problem = ''
    try {
      await this._uploader.choose(
        {key: this.storyKey, id: this.storyId},
        {action, confirmed}
      )
    } catch (error) {
      this._choice = ''
      this._problem = storyProblem(error, this._.bind(this))
    }
  }

  _chosen({action}) {
    if (!action) {
      // The names can change what this person may do.
      this._refresh()
      return
    }
    this._end(action)
  }

  _end(action) {
    this._choice = ''
    this._done = action
    fireEvent(this, 'story-finish:done', {action})
    this.updateComplete.then(() => this.renderRoot.querySelector('h1').focus())
  }

  async _refresh() {
    const story = await loadStory(this.appState.auth, this.storyId).catch(
      () => null
    )
    if (story && this._story && !this._done) this._story = story
  }

  _again() {
    this._problem = ''
    if (this.storyId && !this._story) this._load()
    this._uploader.retryRefused()
  }
}

customElements.define('grampsjs-story-finish', GrampsjsStoryFinish)
