import {css, html, LitElement, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {
  loadStories,
  LONG_PATIENCE,
  recordingsConfig,
  recordingsVisit,
} from '../recordings/api.js'
import {draftAccount} from '../recordings/drafts.js'
import {recordingStyles} from '../recordings/styles.js'
import './GrampsjsRecordButton.js'
import './GrampsjsStoryCard.js'

// The stories of one page, with a Record button for the next one:
//   <grampsjs-stories .appState=${...} person="HANDLE">
//   <grampsjs-stories .appState=${...} spark="photo:HANDLE">
// It takes no space while the recordings service is off.
class GrampsjsStories extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: block;
          max-width: 46rem;
          margin-block: 40px;
        }

        h2 {
          margin: 0 0 16px;
          font-size: 1.5rem;
        }

        ul {
          display: grid;
          gap: 16px;
          margin: 24px 0 0;
          padding: 0;
          list-style: none;
        }
      `,
    ]
  }

  static get properties() {
    return {
      person: {type: String},
      spark: {type: String},
      _stories: {state: true},
      _config: {state: true},
    }
  }

  constructor() {
    super()
    this.person = ''
    this.spark = ''
    this._stories = []
    this._config = null
    this.hidden = true
    this._resumeReading = ({detail}) => {
      if (detail.auth === this.appState.auth && this._interrupted) this._load()
    }
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('reading:resumed', this._resumeReading)
  }

  disconnectedCallback() {
    window.removeEventListener('reading:resumed', this._resumeReading)
    super.disconnectedCallback()
  }

  willUpdate(changed) {
    const {auth} = this.appState
    const account = draftAccount(auth)
    const visit = recordingsVisit()
    if (
      changed.has('person') ||
      changed.has('spark') ||
      account !== this._account ||
      auth?.session !== this._session ||
      visit !== this._visit
    ) {
      this._account = account
      this._session = auth?.session
      this._visit = visit
      this._load()
    }
  }

  async _load() {
    const {person, spark} = this
    const {auth} = this.appState
    const turn = {}
    this._turn = turn
    const current = () => this._turn === turn && this.isConnected
    this._stories = []
    this._config = null
    this._interrupted = false
    if (!person && !spark) return
    let config = await recordingsConfig(auth)
    if (!current()) return
    if (!config) {
      config = await recordingsConfig(auth, {patience: LONG_PATIENCE})
      // The whole section is hidden. Only add it late below the viewport.
      const before = this.previousElementSibling?.getBoundingClientRect()
      const top =
        before?.bottom ?? this.parentElement?.getBoundingClientRect().top
      if (!(top >= window.innerHeight)) return
    }
    if (!config || !current()) return
    this._config = config
    try {
      const stories = await loadStories(auth, person ? {person} : {spark})
      if (current()) {
        this._stories = stories.filter(({state}) => state === 'saved')
      }
    } catch {
      this._interrupted = Boolean(auth.readingBlock)
      // The Record button still works, and the page is whole without them.
    }
  }

  updated() {
    this.hidden = !this._config
  }

  render() {
    if (!this._config) return nothing
    return html`
      <section aria-labelledby="stories">
        <h2 id="stories">${this._('Recorded stories')}</h2>
        <grampsjs-record-button
          .appState=${this.appState}
          from=${this.person ? `person:${this.person}` : this.spark}
          label="Record a story"
        ></grampsjs-record-button>
        ${this._stories.length
          ? html`<ul @story:changed=${this._changed}>
              ${repeat(
                this._stories,
                story => story.id,
                story => html`<li>
                  <grampsjs-story-card
                    .appState=${this.appState}
                    .story=${story}
                    .features=${this._config.features}
                    page=${this.person}
                  ></grampsjs-story-card>
                </li>`
              )}
            </ul>`
          : nothing}
      </section>
    `
  }

  _changed({detail: {id, story}}) {
    this._stories = this._stories.flatMap(old => {
      if (old.id !== id) return [old]
      return story?.state === 'saved' ? [story] : []
    })
  }
}

customElements.define('grampsjs-stories', GrampsjsStories)
