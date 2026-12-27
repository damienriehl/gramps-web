import {css, html, LitElement} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {personName} from '../personName.js'
import {recordingsRequest} from '../recordings/api.js'
import {person, personForService, samePerson} from '../recordings/format.js'
import {recordingStyles} from '../recordings/styles.js'
import {fireEvent} from '../util.js'
import './GrampsjsStoryPeople.js'

const MOST_FACES = 6

// "Who's telling this?" and "Who is it about?". Fires `story-credits:changed`
// with {storyteller, subjects}, also for what it filled in by itself.
class GrampsjsStoryCredits extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: grid;
          align-content: start;
          gap: 32px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      // names that the story already has
      story: {attribute: false},
      // {people, only}: those on the page that the recording started from
      suggested: {attribute: false},
      // fill in the first storyteller and the only person of that page
      fill: {type: Boolean},
      // named before the recording
      teller: {attribute: false},
      // the reader asked the questions, so somebody else answered
      asks: {type: Boolean},
      // whom it is about, as the person said before a reload
      about: {attribute: false},
      _teller: {state: true},
      _subjects: {state: true},
      _tellers: {state: true},
    }
  }

  constructor() {
    super()
    this.story = null
    this.suggested = null
    this.fill = false
    this.teller = null
    this.asks = false
    this.about = null
    this._teller = null
    this._subjects = []
    this._tellers = []
    // once somebody tapped, nothing fills in by itself any more
    this._touched = false
    // people whom somebody took off
    this._declined = []
  }

  connectedCallback() {
    super.connectedCallback()
    if (!this._asked) this._load()
  }

  async _load() {
    this._asked = true
    let tellers = []
    try {
      const answer = await recordingsRequest(
        this.appState.auth,
        '/storytellers'
      )
      tellers = answer.people.map(person).filter(Boolean)
    } catch {
      const self = this.appState.linkedPerson
      if (self?.handle)
        tellers = [{handle: self.handle, name: personName(self)}]
    }
    this._tellers = tellers.slice(0, MOST_FACES)
    // The first one is the person who is signed in.
    if (this.fill && !this.asks && !this._teller && this._tellers.length) {
      ;[this._teller] = this._tellers
      this._tell()
    }
  }

  willUpdate(changed) {
    if (this.about && !this._touched) {
      this._teller = this.teller
      this._subjects = this.about
      this._touched = true
    }
    if (this.teller && !this._teller && !this._touched) {
      this._teller = this.teller
      if (this.asks && !this.story?.subjects?.length) {
        this._tellerIsSubject()
        this._tell()
      }
    }
    if (changed.has('story') && this.story && !this._touched) {
      this._teller = person(this.story.storyteller) ?? this._teller
      const subjects = (this.story.subjects ?? []).map(person).filter(Boolean)
      if (subjects.length) this._subjects = subjects
    }
    if (changed.has('suggested') && this.suggested && this.fill) {
      const {people, only} = this.suggested
      const isFree = this._subjects.every(one => samePerson(one, this._preset))
      if (only && isFree && !this._touched) {
        const more = this._subjects.filter(
          one => !people.some(other => samePerson(one, other))
        )
        this._subjects = [...people, ...more]
        this._tell()
      }
    }
  }

  // A person who answers questions usually tells of their own life. A parent
  // can hide a story about a child, so the child has to stand there, too.
  // Nobody comes back who was taken off, and a name without a page in the tree
  // gives nobody that right.
  _tellerIsSubject() {
    const teller = this._teller
    if (samePerson(teller, this._preset)) return
    this._subjects = this._subjects.filter(
      one => !samePerson(one, this._preset)
    )
    this._preset = null
    const isThere = [...this._subjects, ...this._declined].some(one =>
      samePerson(one, teller)
    )
    if (!teller?.handle || isThere) return
    this._preset = teller
    this._subjects = [...this._subjects, teller]
  }

  render() {
    const suggested = this.suggested?.people ?? []
    return html`
      <grampsjs-story-people
        class="teller"
        .appState=${this.appState}
        question=${this._("Who's telling this?")}
        .people=${this._tellers}
        .selected=${this._teller ? [this._teller] : []}
        anyName
        @story-people:changed=${({detail}) => {
          ;[this._teller] = detail.people
          if (this.asks) this._tellerIsSubject()
          this._touched = true
          this._tell()
        }}
      ></grampsjs-story-people>
      <grampsjs-story-people
        class="about"
        .appState=${this.appState}
        question=${this._('Who is it about?')}
        .people=${[
          ...suggested,
          ...(this._past ?? []).filter(
            one => !suggested.some(other => samePerson(one, other))
          ),
        ]}
        .selected=${this._subjects}
        multiple
        @story-people:changed=${({detail}) => {
          // Somebody taken off by mistake can be put back with a tap.
          this._past = [
            ...(this._past ?? []),
            ...this._subjects.filter(
              one => !this._past?.some(other => samePerson(one, other))
            ),
          ]
          this._declined = [...this._declined, ...this._subjects].filter(
            one => !detail.people.some(other => samePerson(one, other))
          )
          this._subjects = detail.people
          this._touched = true
          this._tell()
        }}
      ></grampsjs-story-people>
    `
  }

  _tell() {
    fireEvent(this, 'story-credits:changed', {
      storyteller: this._teller && personForService(this._teller),
      subjects: this._subjects.map(personForService),
    })
  }
}

customElements.define('grampsjs-story-credits', GrampsjsStoryCredits)
