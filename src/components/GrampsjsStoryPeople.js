import {css, html, LitElement, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import {mdiAccount, mdiCheck} from '@mdi/js'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {personName} from '../personName.js'
import {findPerson, samePerson} from '../recordings/format.js'
import {recordingStyles} from '../recordings/styles.js'
import {fireEvent, prefixSearchQuery} from '../util.js'
import './GrampsjsIcon.js'
import './GrampsjsImg.js'

const PAUSE = 300

// A question that is answered by tapping faces. "Someone else" opens a search
// by name. Fires `story-people:changed` with the chosen people.
class GrampsjsStoryPeople extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      recordingStyles,
      css`
        :host {
          display: block;
        }

        fieldset {
          min-inline-size: 0;
          margin: 0;
          padding: 0;
          border: 0;
        }

        legend {
          margin-block-end: 12px;
          padding: 0;
          font-size: 1.375rem;
          font-weight: var(--grampsjs-font-weight-heading);
          line-height: 1.25;
        }

        .faces {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr));
          gap: 10px;
          margin: 0;
          padding: 0;
          list-style: none;
        }

        .faces button {
          position: relative;
          flex-direction: column;
          justify-content: flex-start;
          width: 100%;
          height: 100%;
          padding: 12px 8px;
          border-color: var(--recording-line);
          border-radius: 16px;
          font-size: 1rem;
        }

        .faces button[aria-pressed='true'] {
          border-color: var(--md-sys-color-primary);
        }

        .face {
          flex: none;
          display: grid;
          place-items: center;
          width: 72px;
          height: 72px;
          overflow: hidden;
          border-radius: 50%;
          background: var(--grampsjs-color-icon-background);
          color: var(--grampsjs-color-icon);
        }

        .check {
          position: absolute;
          inset-block-start: 6px;
          inset-inline-end: 6px;
          display: grid;
          place-items: center;
          width: 26px;
          height: 26px;
          border-radius: 50%;
          background: var(--md-sys-color-primary);
        }

        .other {
          margin-block-start: 12px;
        }

        .search {
          display: grid;
          gap: 8px;
          margin-block-start: 12px;
        }

        .search label {
          display: block;
          font-size: 1rem;
        }

        input {
          box-sizing: border-box;
          width: 100%;
          max-width: 28rem;
          min-height: 52px;
          padding: 8px 14px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 12px;
          background: var(--md-sys-color-surface);
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 1.125rem;
        }

        [role='status'] {
          margin: 0;
        }

        [role='status']:empty {
          display: none;
        }
      `,
    ]
  }

  static get properties() {
    return {
      question: {type: String},
      people: {attribute: false},
      selected: {attribute: false},
      multiple: {type: Boolean},
      // whether a name that is not in the tree can be the answer
      anyName: {type: Boolean},
      _open: {state: true},
      _find: {state: true},
      _found: {state: true},
      _faces: {state: true},
    }
  }

  constructor() {
    super()
    this.question = ''
    this.people = []
    this.selected = []
    this.multiple = false
    this.anyName = false
    this._open = false
    this._find = ''
    this._found = null
    this._faces = new Map()
  }

  disconnectedCallback() {
    clearTimeout(this._timer)
    super.disconnectedCallback()
  }

  // Those chosen by name join the suggestions.
  get _shown() {
    const more = this.selected.filter(
      chosen => !this.people.some(person => samePerson(person, chosen))
    )
    return [...more, ...this.people]
  }

  willUpdate() {
    for (const {handle, picture} of this._shown) {
      if (handle && !picture && !this._faces.has(handle)) {
        this._faces.set(handle, null)
        findPerson(this.appState, handle)
          .then(found => {
            if (!found?.picture) return
            this._faces = new Map(this._faces).set(handle, found.picture)
          })
          .catch(() => {})
      }
    }
  }

  render() {
    return html`<fieldset>
      <legend>${this.question}</legend>
      ${this._renderFaces(this._shown)}
      <button
        type="button"
        class="other"
        aria-expanded=${this._open}
        @click=${this._toggleSearch}
      >
        ${this._('Someone else')}
      </button>
      ${this._open ? this._renderSearch() : nothing}
    </fieldset>`
  }

  _renderFaces(people) {
    if (!people.length) return nothing
    return html`<ul class="faces">
      ${repeat(
        people,
        person => person.handle ?? person.name,
        person => {
          const chosen = this.selected.some(other => samePerson(other, person))
          const picture = person.picture ?? this._faces.get(person.handle)
          return html`<li>
            <button
              type="button"
              aria-pressed=${chosen}
              @click=${() => this._pick(person, chosen)}
            >
              <span class="face" aria-hidden="true">
                ${picture
                  ? html`<grampsjs-img
                      handle=${picture.handle}
                      .rect=${picture.rect ?? []}
                      size="72"
                      circle
                      square
                      mime=""
                    ></grampsjs-img>`
                  : html`<grampsjs-icon
                      path=${mdiAccount}
                      color="currentColor"
                      width="40"
                      height="40"
                    ></grampsjs-icon>`}
              </span>
              <span>${person.name || this._('Unknown')}</span>
              ${chosen
                ? html`<span class="check" aria-hidden="true"
                    ><grampsjs-icon
                      path=${mdiCheck}
                      color="var(--md-sys-color-on-primary)"
                      width="20"
                      height="20"
                    ></grampsjs-icon
                  ></span>`
                : nothing}
            </button>
          </li>`
        }
      )}
    </ul>`
  }

  _renderSearch() {
    const name = this._find.trim()
    return html`<div class="search">
      <label for="name">${this._('Type a name')}</label>
      <input
        id="name"
        type="search"
        autocomplete="off"
        .value=${this._find}
        @input=${this._typed}
        @keydown=${event => {
          if (event.key === 'Enter') event.preventDefault()
        }}
      />
      <p role="status">${this._searchStatus()}</p>
      ${this._renderFaces(this._found ?? [])}
      ${this.anyName && this._found && name.length > 1
        ? html`<div>
            <button
              type="button"
              @click=${() => this._pick({handle: null, name}, false)}
            >
              ${this._('Use the name “%s”', name)}
            </button>
          </div>`
        : nothing}
    </div>`
  }

  _searchStatus() {
    if (this._failed) return this._("The search didn't answer. Try again.")
    if (this._found && !this._found.length) {
      return this._('Nobody by that name in the tree.')
    }
    return ''
  }

  async _toggleSearch() {
    this._open = !this._open
    if (!this._open) return
    await this.updateComplete
    this.renderRoot.querySelector('#name')?.focus()
  }

  _typed(event) {
    this._find = event.target.value
    clearTimeout(this._timer)
    this._timer = setTimeout(() => this._search(this._find.trim()), PAUSE)
  }

  async _search(query) {
    if (query.length < 2) {
      this._found = null
      return
    }
    const params = new URLSearchParams({
      query: prefixSearchQuery(query),
      locale: this.appState.i18n.lang || 'en',
      profile: 'self',
      page: 1,
      pagesize: 6,
      type: 'person',
    })
    const answer = await this.appState.apiGet(`/api/search/?${params}`)
    if (query !== this._find.trim()) return
    this._failed = !answer.data
    this._found = (answer.data ?? []).map(({handle, object}) => ({
      handle: handle ?? object.handle,
      name: personName(object),
    }))
  }

  _pick(person, chosen) {
    let selected
    if (!this.multiple) selected = [person]
    else if (chosen) {
      selected = this.selected.filter(other => !samePerson(other, person))
    } else selected = [...this.selected, person]
    this.selected = selected
    this._open = false
    this._find = ''
    this._found = null
    fireEvent(this, 'story-people:changed', {people: selected})
  }
}

customElements.define('grampsjs-story-people', GrampsjsStoryPeople)
