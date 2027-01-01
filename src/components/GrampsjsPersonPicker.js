/*
One question, answered with a tap on a card. The site's best guesses come first,
and one search field finds everybody else. Used for "Which one is you?" and for a
close relative of somebody who is not in the tree.
*/

import {css, html, LitElement, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import {mdiAccount, mdiMagnify} from '@mdi/js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {companionRequest} from '../companionApi.js'
import {displayDate} from '../displayDate.js'
import {monthBirthDates} from '../birthDates.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import './GrampsjsIcon.js'
import './GrampsjsImg.js'

const PAUSE = 300
const SHORTEST = 2
const SHOWN = 8
// Without an answer by now, the search field appears and the guesses stay away
const PATIENCE = 6000

class GrampsjsPersonPicker extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      who: {type: String},
      searchLabel: {type: String},
      confirmLabel: {type: String},
      busy: {type: Boolean},
      find: {attribute: false},
      selected: {attribute: false},
      _guesses: {state: true},
      _found: {state: true},
      _more: {state: true},
      _all: {state: true},
      _status: {state: true},
    }
  }

  static get styles() {
    return css`
      :host {
        display: block;
      }

      ul {
        display: grid;
        gap: 12px;
        margin: 0;
        padding: 0;
        list-style: none;
      }

      li,
      .placeholder {
        box-sizing: border-box;
        border: 1px solid var(--md-sys-color-outline-variant);
        border-radius: 12px;
        background: var(--grampsjs-panel-color);
      }

      .placeholder {
        min-height: 96px;
        opacity: 0.6;
      }

      li.selected {
        border-color: var(--md-sys-color-primary);
        box-shadow: inset 0 0 0 1px var(--md-sys-color-primary);
      }

      .card {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        gap: 4px 14px;
        box-sizing: border-box;
        width: 100%;
        min-height: 80px;
        padding: 14px;
        border: 0;
        border-radius: 12px;
        background: transparent;
        color: var(--md-sys-color-on-surface);
        font: inherit;
        line-height: 1.4;
        text-align: start;
        overflow-wrap: anywhere;
        cursor: pointer;
      }

      .card:hover {
        background: color-mix(
          in srgb,
          var(--md-sys-color-on-surface) 6%,
          transparent
        );
      }

      .picture {
        display: grid;
        place-items: center;
        width: 52px;
        height: 52px;
        border-radius: 50%;
        background: var(--md-sys-color-surface);
        color: var(--grampsjs-text-secondary-color);
        overflow: hidden;
      }

      .facts span {
        display: block;
      }

      .name {
        font-size: 20px;
        font-weight: var(--grampsjs-font-weight-medium);
        line-height: 1.25;
      }

      .confirm {
        padding: 0 14px 14px;
      }

      .confirm md-filled-button {
        width: 100%;
        --md-filled-button-container-height: 52px;
        --md-filled-button-label-text-size: 18px;
      }

      .search {
        margin-block: 24px 0;
        scroll-margin-block-start: calc(
          var(--grampsjs-app-bar-height, 64px) + 8px
        );
      }

      .search:first-child {
        margin-block-start: 0;
      }

      label {
        display: block;
        margin-block-end: 8px;
        font-weight: var(--grampsjs-font-weight-medium);
      }

      .field {
        position: relative;
      }

      .field grampsjs-icon {
        position: absolute;
        inset-block-start: calc(50% - 12px);
        inset-inline-start: 14px;
        height: 24px;
        line-height: 0;
        pointer-events: none;
        color: var(--grampsjs-text-secondary-color);
      }

      input {
        box-sizing: border-box;
        width: 100%;
        min-height: 52px;
        padding-block: 10px;
        padding-inline: 48px 14px;
        border: 1px solid var(--md-sys-color-outline);
        border-radius: 12px;
        background: var(--md-sys-color-surface);
        color: var(--md-sys-color-on-surface);
        font: inherit;
        font-size: 18px;
      }

      :focus-visible {
        outline: 3px solid var(--md-sys-color-primary);
        outline-offset: 2px;
      }

      /* Always there, so that cards do not move when the words change */
      [role='status'] {
        min-height: 1.45em;
        margin: 8px 0;
        color: var(--grampsjs-text-secondary-color);
        line-height: 1.45;
      }

      .hint {
        margin: 0 0 12px;
        color: var(--grampsjs-text-secondary-color);
      }

      .confirm p {
        margin: 0 0 12px;
        line-height: 1.45;
      }

      .stale {
        opacity: 0.55;
      }

      .more {
        margin-block-start: 8px;
      }
    `
  }

  constructor() {
    super()
    this.who = 'me'
    this.searchLabel = ''
    this.confirmLabel = ''
    this.busy = false
    this.find = ''
    this.selected = null
    this._guesses = null
    this._found = null
    this._status = ''
  }

  connectedCallback() {
    super.connectedCallback()
    if (!this._guesses) this._loadGuesses()
    if (this.find) this._search()
  }

  disconnectedCallback() {
    clearTimeout(this._pause)
    this._guessRequest?.abort()
    this._request?.abort()
    super.disconnectedCallback()
  }

  _ask(find, signal) {
    return companionRequest(this.appState.auth, '/me/identity/people', {
      method: 'POST',
      body: {for: this.who, find},
      signal,
    })
  }

  async _loadGuesses() {
    const request = new AbortController()
    this._guessRequest = request
    const timer = setTimeout(() => request.abort(), PATIENCE)
    let people = []
    try {
      people = (await this._ask('', request.signal)).people ?? []
    } catch {
      // The search below works without guesses.
    } finally {
      clearTimeout(timer)
    }
    if (!this.isConnected) return
    this._guesses = people
    // With a single guess, the question is only yes or no.
    if (this.who === 'me' && people.length === 1 && !this.selected) {
      this._select(people[0])
    }
  }

  _typed(event) {
    this.find = event.target.value
    fireEvent(this, 'person-picker:changed', {find: this.find})
    clearTimeout(this._pause)
    this._request?.abort()
    if (this.find.trim().length < SHORTEST) {
      this._found = null
      this._status = this.find.trim() ? 'short' : ''
      return
    }
    this._status = 'busy'
    this._pause = setTimeout(() => this._search(), PAUSE)
  }

  async _search() {
    clearTimeout(this._pause)
    if (this.find.trim().length < SHORTEST) return
    this._request?.abort()
    const request = new AbortController()
    this._request = request
    this._status = 'busy'
    try {
      const {people, more} = await this._ask(this.find.trim(), request.signal)
      if (request.signal.aborted) return
      this._found = people
      this._more = more
      this._all = false
      this._status = 'done'
      if (this._typing) this._makeRoom()
    } catch {
      if (request.signal.aborted) return
      this._found = null
      this._status = 'failed'
    }
  }

  // The keyboard of a phone hides the lower half, so the field moves to the top.
  _makeRoom() {
    if (this.appState.screenSize !== 'small') return
    setTimeout(
      () =>
        this.renderRoot
          .querySelector('.search')
          ?.scrollIntoView({block: 'start'}),
      PAUSE
    )
  }

  _select(person) {
    this.selected = person
    fireEvent(this, 'person-picker:changed', {selected: person})
  }

  async _pick(person) {
    if (this.busy) return
    if (!this.confirmLabel) {
      fireEvent(this, 'person-picker:picked', {person})
      return
    }
    this._select(person)
    await this.updateComplete
    this.renderRoot
      .querySelector('.confirm')
      ?.scrollIntoView({block: 'nearest'})
  }

  _statusText() {
    switch (this._status) {
      case 'short':
        return this._('Type at least two letters.')
      case 'busy':
        return this._('Looking…')
      case 'failed':
        return this._("We couldn't look just now. Your words are still here.")
      case 'done':
        if (!this._found.length) {
          return this._(
            this.who === 'me'
              ? 'Nobody by that name. Try only your first name, or the name you were born with.'
              : 'Nobody by that name. Try only the first name, or another relative.'
          )
        }
        if (this._more) {
          return this._('Many people have that name. Add a first name.')
        }
        if (this._found.length === 1) return this._('1 person')
        return `${this._('%s people', this._found.length)}. ${
          this.confirmLabel ? this._('Tap your card.') : ''
        }`.trim()
      default:
        return ''
    }
  }

  _renderCard(person, list) {
    const _ = this._.bind(this)
    const chosen =
      list === this._activeList && this.selected?.handle === person.handle
    const confirm = person.declined
      ? _('Ask us to look again')
      : this.confirmLabel
    const and = names => names.join(_(' and '))
    const born = monthBirthDates(this.appState)
      ? displayDate(person.born)
      : person.born
    let life = ''
    if (born && person.dead && person.died) {
      life = _('Born %s, died %s', born, person.died)
    } else if (born) life = _('Born %s', born)
    else if (person.died) life = _('Died %s', person.died)
    return html`<li class=${chosen ? 'selected' : ''}>
      <button
        type="button"
        class="card"
        aria-expanded=${this.confirmLabel ? chosen : nothing}
        ?disabled=${this.busy}
        @click=${() => this._pick(person)}
      >
        <span class="picture">
          ${person.picture
            ? html`<grampsjs-img
                handle=${person.picture.handle}
                .rect=${person.picture.rect ?? []}
                size="52"
                circle
                square
                mime=""
              ></grampsjs-img>`
            : html`<grampsjs-icon
                path=${mdiAccount}
                color="currentColor"
                width="30"
                height="30"
              ></grampsjs-icon>`}
        </span>
        <span class="facts">
          <span class="name">${person.name || _('Unknown')}</span>
          ${person.also.length
            ? html`<span>${_('Also %s', and(person.also))}</span>`
            : nothing}
          ${life ? html`<span>${life}</span>` : nothing}
          ${person.parents.length
            ? html`<span>${_('Parents: %s', and(person.parents))}</span>`
            : nothing}
          ${person.partners.length
            ? html`<span>${_('Married to %s', and(person.partners))}</span>`
            : nothing}
        </span>
      </button>
      ${chosen && this.confirmLabel
        ? html`<div class="confirm">
            ${person.declined
              ? html`<p>
                  ${_("An admin said this isn't you. Ask us to look again.")}
                </p>`
              : nothing}
            <md-filled-button
              ?disabled=${this.busy}
              aria-label=${`${confirm}: ${person.name}`}
              @click=${() => fireEvent(this, 'person-picker:picked', {person})}
              >${confirm}</md-filled-button
            >
          </div>`
        : nothing}
    </li>`
  }

  // One card can stand among the guesses and again below the search. Only the
  // nearer one opens.
  get _activeList() {
    return this._found?.some(({handle}) => handle === this.selected?.handle)
      ? 'found'
      : 'guesses'
  }

  _renderCards(people, label, list) {
    return html`<ul aria-label=${label}>
      ${repeat(
        people,
        person => person.handle,
        person => this._renderCard(person, list)
      )}
    </ul>`
  }

  render() {
    if (!this._guesses) {
      return html`<p role="status">${this._('Looking…')}</p>
        <div class="placeholder" aria-hidden="true"></div>`
    }
    const found = this._found ?? []
    const shown = this._all ? found : found.slice(0, SHOWN)
    return html`
      ${this._guesses.length
        ? html`${this.confirmLabel && this._guesses.length > 1
            ? html`<p class="hint">${this._('Tap your card.')}</p>`
            : nothing}
          ${this._renderCards(
            this._guesses,
            this._('Suggested matches'),
            'guesses'
          )}`
        : nothing}
      <div class="search">
        <label for="find">${this.searchLabel}</label>
        <div class="field">
          <grampsjs-icon
            aria-hidden="true"
            path=${mdiMagnify}
            color="currentColor"
          ></grampsjs-icon>
          <input
            id="find"
            type="text"
            inputmode="search"
            enterkeyhint="search"
            autocomplete="off"
            autocapitalize="words"
            autocorrect="off"
            spellcheck="false"
            maxlength="100"
            .value=${this.find}
            aria-describedby="found"
            @input=${this._typed}
            @focus=${() => {
              this._typing = true
              this._makeRoom()
            }}
            @blur=${() => {
              this._typing = false
            }}
            @keydown=${event => {
              if (event.key === 'Enter') this._search()
            }}
          />
        </div>
        <p id="found" role="status">${this._statusText()}</p>
        ${this._status === 'failed'
          ? html`<md-outlined-button id="search-again" @click=${this._search}
              >${this._('Try again')}</md-outlined-button
            >`
          : nothing}
        <div class=${this._status === 'busy' ? 'stale' : ''}>
          ${shown.length
            ? this._renderCards(shown, this._('Search results'), 'found')
            : nothing}
          ${shown.length < found.length
            ? html`<md-text-button
                class="more"
                @click=${() => {
                  this._all = true
                }}
                >${this._('Show more')}</md-text-button
              >`
            : nothing}
        </div>
      </div>
    `
  }
}

window.customElements.define('grampsjs-person-picker', GrampsjsPersonPicker)
