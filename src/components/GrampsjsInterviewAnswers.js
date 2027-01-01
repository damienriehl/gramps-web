import {css, html, LitElement, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import {mdiPlay} from '@mdi/js'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {clock, person} from '../recordings/format.js'
import {playlistOf, takeId} from '../recordings/playback.js'
import {answersOf, questionWords} from '../recordings/interview.js'
import {recordingStyles} from '../recordings/styles.js'
import {sharedUploader} from '../recordings/uploader.js'
import {fireEvent} from '../util.js'
import './GrampsjsIcon.js'
import './GrampsjsStoryPlayer.js'

// An interview: the question of the moment above the player, and all answers
// as a list. The page keeps the service's story until the uploader confirms
// the edit. Only the result of storing the choice travels with this event.
class GrampsjsInterviewAnswers extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: grid;
          gap: 14px;
        }

        :host > * {
          min-width: 0;
        }

        p {
          margin: 0;
        }

        .now {
          min-height: 2.5em;
          font-size: 1.25rem;
          font-weight: var(--grampsjs-font-weight-medium);
          line-height: 1.25;
        }

        summary {
          width: fit-content;
          min-height: 44px;
          line-height: 44px;
          font-weight: var(--grampsjs-font-weight-medium);
          cursor: pointer;
        }

        ol {
          display: grid;
          gap: 4px;
          margin: 0 0 12px;
          padding: 0;
          list-style: none;
        }

        li {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px 12px;
          padding-block: 8px;
          border-block-start: 1px solid var(--recording-line);
        }

        .answer {
          flex: 1 1 12rem;
          justify-content: flex-start;
          gap: 12px;
          min-width: 0;
          padding: 8px;
          border-color: transparent;
          border-radius: 12px;
          text-align: start;
        }

        .answer grampsjs-icon {
          flex: none;
        }

        small {
          display: block;
          font-size: 0.9375rem;
          font-weight: 400;
        }

        [aria-current='true'] {
          background: var(--recording-panel);
        }

        .out .words {
          text-decoration: line-through;
        }

        .leave {
          gap: 0;
          min-height: 48px;
          padding-inline: 18px;
          font-size: 1rem;
        }
      `,
    ]
  }

  static get properties() {
    return {
      story: {attribute: false},
      // {index: true} for the questions that were skipped
      skipped: {attribute: false},
      eager: {type: Boolean},
      transcripts: {type: Boolean},
      // Share is on its way, so nothing may change now
      busy: {type: Boolean},
      // the list stands open
      open: {type: Boolean},
      _alone: {state: true},
      _at: {state: true},
      _busy: {state: true},
    }
  }

  constructor() {
    super()
    this.story = null
    this.skipped = {}
    this.eager = false
    this.busy = false
    this.open = false
    // An answer that is left out plays by itself.
    this._alone = null
    this._at = 0
    this._busy = false
  }

  render() {
    if (!this.story) return nothing
    const answers = answersOf(this.story)
    const alone = answers.find(
      answer => answer.isOut && answer.index === this._alone
    )
    if (this.transcripts && !alone) this._alone = null
    const takes = playlistOf(this.story, alone?.index)
    const take = takes[this._at] ?? takes[0]
    const now = take && answers.find(answer => answer.takes.includes(take))
    return html`
      ${this._renderWho()}
      ${takes.length
        ? html`<p class="now" id="now">
            ${now ? questionWords(now, this._.bind(this)) : ''}
          </p>`
        : nothing}
      ${takes.length || this.transcripts
        ? keyed(
            this.transcripts ? this.story.id : takes.map(takeId).join(' '),
            html`<grampsjs-story-player
              ?hidden=${!takes.length}
              .appState=${this.appState}
              .story=${{...this.story, takes}}
              ?eager=${this.eager}
              ?transcripts=${this.transcripts}
              @story-player:take=${({detail}) => {
                this._at = detail.index
              }}
            ></grampsjs-story-player>`
          )
        : nothing}
      ${answers.every(({isOut}) => isOut)
        ? html`<p class="note" id="all-out">
            ${this._('Every answer is left out. Put one back to share it.')}
          </p>`
        : nothing}
      ${this._renderList(answers, now)}
    `
  }

  _renderWho() {
    const asked = person(this.story.recorder)?.name
    const answered = person(this.story.storyteller)?.name
    return html`<p class="quiet" id="who">
      ${asked ? this._('Asked by %s.', asked) : nothing}
      ${answered ? this._('Answered by %s.', answered) : nothing}
    </p>`
  }

  _renderList(answers, now) {
    if (!answers.length) return nothing
    const mayEdit = Boolean(this.story.can?.includes('edit'))
    return html`<details ?open=${this.open}>
      <summary>${this._('Answers (%s)', answers.length)}</summary>
      <ol>
        ${answers.map(answer => this._renderAnswer(answer, now, mayEdit))}
      </ol>
      ${mayEdit
        ? html`<p class="quiet" id="left-out-words">
            ${this._(
              'If you leave an answer out, only you and family admins can hear it. The storyteller can too, once an admin has confirmed who they are.'
            )}
          </p>`
        : nothing}
    </details>`
  }

  _renderAnswer(answer, now, mayEdit) {
    const {index, isOut, ms} = answer
    const words = questionWords(answer, this._.bind(this))
    return html`<li class=${isOut ? 'out' : ''}>
      <button
        type="button"
        class="answer"
        aria-current=${answer === now ? 'true' : nothing}
        @click=${() => this._play(answer)}
      >
        <grampsjs-icon
          path=${mdiPlay}
          color="currentColor"
          width="28"
          height="28"
          aria-hidden="true"
        ></grampsjs-icon>
        <span>
          <span class="hidden-words">${this._('Play')}: </span>
          <span class="words">${words}</span>
          <small class="quiet"
            >${clock(ms)}${isOut
              ? ` · ${this._(
                  this.skipped[index] ? 'Skipped, so it’s left out' : 'Left out'
                )}`
              : ''}</small
          >
        </span>
      </button>
      ${mayEdit && index !== null
        ? html`<button
            type="button"
            class="leave"
            ?disabled=${this._busy || this.busy}
            @click=${() => this._leaveOut(index, !isOut)}
          >
            ${this._(isOut ? 'Put back' : 'Leave out')}<span
              class="hidden-words"
              >: ${words}</span
            >
          </button>`
        : nothing}
    </li>`
  }

  async _leaveOut(index, isOut) {
    if (this._busy || this.busy) return
    const {id} = this.story
    this._busy = true
    fireEvent(this, 'story:busy', {busy: true})
    let stored = false
    try {
      await sharedUploader(this.appState.auth).choose(
        {id},
        {patch: {left_out: {[index]: isOut}}}
      )
      stored = true
      this._alone = null
      this._at = 0
    } catch {
      // The page reports the failed write and keeps the confirmed answers.
    } finally {
      this._busy = false
      fireEvent(this, 'story:answer-stored', {id, stored})
      fireEvent(this, 'story:busy', {busy: false})
    }
  }

  prepare(id) {
    const takes = answersOf(this.story).flatMap(answer => answer.takes)
    this.renderRoot.querySelector('grampsjs-story-player')?.prepare(id, takes)
  }

  playFrom(id, ms, fromAnswer = false) {
    const answer = answersOf(this.story).find(({takes}) =>
      takes.some(take => takeId(take) === id)
    )
    if (!answer) return
    const alone = answer.isOut ? answer.index : null
    const player = this.renderRoot.querySelector('grampsjs-story-player')
    if (this._alone !== alone) {
      this._alone = alone
      this._at = 0
      player.setPlaylist(playlistOf(this.story, alone))
    }
    return fromAnswer ? player.playTake(id) : player.playFrom(id, ms)
  }

  async _play({index, isOut, takes}) {
    if (this.transcripts) return this.playFrom(takeId(takes[0]), 0, true)
    this._alone = isOut ? index : null
    await this.updateComplete
    this.renderRoot
      .querySelector('grampsjs-story-player')
      ?.playTake(takeId(takes[0]))
  }
}

customElements.define('grampsjs-interview-answers', GrampsjsInterviewAnswers)
