import {css, html, LitElement} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {recordingsRequest} from '../recordings/api.js'
import {person} from '../recordings/format.js'
import {recordingStyles} from '../recordings/styles.js'
import {fireEvent} from '../util.js'
import './GrampsjsStoryPeople.js'

const MOST_FACES = 6

// "Who are you interviewing?" Fires `story-interviewee:chosen` with {person},
// which is null when the reader names them later.
class GrampsjsStoryInterviewee extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: grid;
          gap: 12px;
          justify-items: start;
        }

        grampsjs-story-people {
          width: 100%;
        }
      `,
    ]
  }

  static get properties() {
    return {
      // the person whose page the reader came from
      from: {type: String},
      chosen: {attribute: false},
      _people: {state: true},
    }
  }

  constructor() {
    super()
    this.from = ''
    this.chosen = null
    this._people = []
  }

  connectedCallback() {
    super.connectedCallback()
    if (!this._asked) this._load()
  }

  // The service suggests those who told stories before and living relatives.
  // The reader is one of them, and asks the questions here.
  async _load() {
    this._asked = true
    const answer = await recordingsRequest(
      this.appState.auth,
      '/storytellers'
    ).catch(() => null)
    const self = this.appState.linkedPerson?.handle
    const people = (answer?.people ?? [])
      .map(person)
      .filter(one => one && (!self || one.handle !== self))
    const isVisited = ({handle}) => Boolean(handle) && handle === this.from
    this._people = [
      ...people.filter(isVisited),
      ...people.filter(one => !isVisited(one)),
    ].slice(0, MOST_FACES)
  }

  render() {
    return html`<grampsjs-story-people
        .appState=${this.appState}
        question=${this._('Who are you interviewing?')}
        .people=${this._people}
        .selected=${this.chosen ? [this.chosen] : []}
        anyName
        @story-people:changed=${({detail}) => this._choose(detail.people[0])}
      ></grampsjs-story-people>
      <button
        type="button"
        class="plain"
        id="later"
        @click=${() => this._choose(null)}
      >
        ${this._('I’ll say later')}
      </button>`
  }

  _choose(somebody) {
    fireEvent(this, 'story-interviewee:chosen', {person: somebody})
  }
}

customElements.define('grampsjs-story-interviewee', GrampsjsStoryInterviewee)
