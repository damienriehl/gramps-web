import {css, html, LitElement, nothing} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {mixedQuestions} from '../recordings/questions.js'
import {recordingStyles} from '../recordings/styles.js'
import {fireEvent} from '../util.js'
import {questionStyles, renderCredit} from './storyQuestionParts.js'

const AT_ONCE = 3

// "Need an idea?": three questions, and others on request. Nobody has to use
// one. Fires `starter:chosen` with {text}.
class GrampsjsStoryStarters extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      questionStyles,
      css`
        :host {
          display: grid;
          gap: 10px;
          justify-items: start;
        }

        h2 {
          margin: 0;
          font-size: 1.125rem;
        }
      `,
    ]
  }

  static get properties() {
    return {
      // questions about the item that the reader came from
      about: {attribute: false},
      // while recording, the questions come only when somebody asks for them
      compact: {type: Boolean},
      _open: {state: true},
      _page: {state: true},
    }
  }

  constructor() {
    super()
    this.about = []
    this.compact = false
    this._open = false
    this._page = 0
    // Not the same three for everybody
    this._turn = Math.floor(Math.random() * mixedQuestions.length)
  }

  get _shown() {
    const all = [
      ...this.about,
      ...mixedQuestions.slice(this._turn),
      ...mixedQuestions.slice(0, this._turn),
    ]
    return Array.from(
      {length: AT_ONCE},
      (_empty, at) => all[(this._page * AT_ONCE + at) % all.length]
    )
  }

  render() {
    if (!this.compact) {
      return html`<h2>${this._('Need an idea?')}</h2>
        ${this._renderQuestions()}`
    }
    return html`<button
        type="button"
        id="ideas"
        aria-expanded=${this._open}
        @click=${() => {
          this._open = !this._open
        }}
      >
        ${this._('Need an idea?')}
      </button>
      ${this._open ? this._renderQuestions() : nothing}`
  }

  _renderQuestions() {
    return html`<ul class="questions" aria-label=${this._('Need an idea?')}>
        ${this._shown.map(question => {
          const text = this._(question)
          return html`<li>
            <button type="button" @click=${() => this._choose(text)}>
              ${text}
            </button>
          </li>`
        })}
      </ul>
      <button
        type="button"
        class="plain"
        id="others"
        @click=${() => {
          this._page += 1
        }}
      >
        ${this._('Show others')}
      </button>
      ${renderCredit(this)}`
  }

  // The next look brings others.
  _choose(text) {
    this._open = false
    this._page += 1
    fireEvent(this, 'starter:chosen', {text})
  }
}

customElements.define('grampsjs-story-starters', GrampsjsStoryStarters)
