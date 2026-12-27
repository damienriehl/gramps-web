import {css, html, LitElement, nothing} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {harderQuestions, questionGroups} from '../recordings/questions.js'
import {recordingStyles} from '../recordings/styles.js'
import {fireEvent} from '../util.js'
import {questionStyles, renderCredit} from './storyQuestionParts.js'

const HARDER = 'Harder questions'

// Questions for an interview in short groups. A tap picks one, another tap
// lets it go. Fires `questions:chosen` with {picks} in the order of the
// taps.
class GrampsjsInterviewQuestions extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      questionStyles,
      css`
        :host {
          display: grid;
          gap: 16px;
          justify-items: start;
        }

        h2,
        p {
          margin: 0;
        }

        h2 {
          font-size: 1.375rem;
          line-height: 1.25;
        }

        .row button {
          min-height: 48px;
          padding-inline: 18px;
        }

        .number {
          flex: none;
          box-sizing: border-box;
          min-width: 1.75rem;
          padding: 2px 8px;
          border-radius: 1rem;
          background: var(--md-sys-color-primary);
          color: var(--md-sys-color-on-primary);
          font-size: 0.9375rem;
          text-align: center;
        }
      `,
    ]
  }

  static get properties() {
    return {
      // questions about the item that the reader came from, and its name
      about: {attribute: false},
      name: {attribute: false},
      picks: {attribute: false},
      _group: {state: true},
    }
  }

  constructor() {
    super()
    this.about = []
    this.name = ''
    this.picks = []
    this._group = null
  }

  get _groups() {
    const groups = questionGroups.map(({name, questions}) => ({
      label: this._(name),
      questions: questions.map(text => this._(text)),
    }))
    if (!this.about.length) return groups
    const label = this.name
      ? this._('About %s', this.name)
      : this._('About this page')
    return [{label, questions: this.about}, ...groups]
  }

  render() {
    const groups = this._groups
    const isHarder = this._group === HARDER
    const open = isHarder
      ? {
          label: this._(HARDER),
          questions: harderQuestions.map(text => this._(text)),
        }
      : groups.find(({label}) => label === this._group) ?? groups[0]
    return html`
      <h2>${this._('Pick some questions')}</h2>
      <p class="quiet">${this._('Or just start, and ask what you like.')}</p>
      <div class="row" role="group" aria-label=${this._('Topics')}>
        ${groups.map(
          group => html`<button
            type="button"
            aria-pressed=${group === open}
            @click=${() => {
              this._group = group.label
            }}
          >
            ${group.label}
          </button>`
        )}
      </div>
      <ul class="questions" aria-label=${open.label}>
        ${open.questions.map(text => this._renderQuestion(text))}
      </ul>
      <button
        type="button"
        class="plain"
        id="harder"
        aria-expanded=${isHarder}
        @click=${() => {
          this._group = isHarder ? null : HARDER
        }}
      >
        ${this._(HARDER)}
      </button>
      ${renderCredit(this)}
    `
  }

  _renderQuestion(text) {
    const at = this.picks.indexOf(text)
    return html`<li>
      <button
        type="button"
        aria-pressed=${at >= 0}
        @click=${() => this._toggle(text)}
      >
        <span>${text}</span>
        ${at >= 0
          ? html`<span class="number" aria-hidden="true">${at + 1}</span>`
          : nothing}
      </button>
    </li>`
  }

  _toggle(text) {
    const picks = this.picks.includes(text)
      ? this.picks.filter(other => other !== text)
      : [...this.picks, text]
    this.picks = picks
    fireEvent(this, 'questions:chosen', {picks})
  }
}

customElements.define(
  'grampsjs-interview-questions',
  GrampsjsInterviewQuestions
)
