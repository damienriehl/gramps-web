import {css, html, LitElement} from 'lit'
import {
  mdiCheckCircleOutline,
  mdiClose,
  mdiFamilyTree,
  mdiHelpCircleOutline,
  mdiMapMarkerQuestionOutline,
} from '@mdi/js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/iconbutton/icon-button.js'

import {sharedStyles} from '../SharedStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {HOW_SURE} from '../tours.js'
import {displayDate} from '../displayDate.js'
import {monthBirthDates} from '../birthDates.js'
import {fireEvent} from '../util.js'
import './GrampsjsIcon.js'
import './GrampsjsMapStory.js'

const SURE_ICONS = {
  documented: mdiCheckCircleOutline,
  tree: mdiFamilyTree,
  likely: mdiHelpCircleOutline,
  estimated: mdiMapMarkerQuestionOutline,
}
const SWIPE_DISTANCE = 60

// The tours beside the map: a list of them, then one tour with its stops, then
// one stop at a time, whose story opens in place. Reports each move with
// map:tour-change ({key, index, story}, or null to leave the tours).
class GrampsjsMapTours extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          container-type: inline-size;
          display: flex;
          flex-direction: column;
          min-height: 0;
          background: var(--md-sys-color-surface);
          color: var(--md-sys-color-on-surface);
          font-size: 16px;
          line-height: 1.5;
          overflow-wrap: anywhere;
        }

        .top,
        .steps {
          flex: none;
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 4px 8px 4px 12px;
        }

        .top {
          justify-content: space-between;
        }

        .top .title {
          margin: 0 0 0 8px;
          font-size: 20px;
          font-weight: 600;
          line-height: 1.3;
        }

        /* the way that is behind and the way that is left */
        .way {
          flex: none;
          height: 4px;
          background: var(--md-sys-color-outline-variant);
        }

        .way div {
          height: 100%;
          background: var(--md-sys-color-primary);
          transition: width 250ms ease-out;
        }

        @media (prefers-reduced-motion: reduce) {
          .way div {
            transition: none;
          }
        }

        .body {
          /* at least two fifths of the screen are for reading */
          flex: 1 1 42vh;
          flex-basis: 42dvh;
          min-height: 0;
          overflow-y: auto;
          overscroll-behavior: contain;
          padding: 12px 20px 16px;
          touch-action: pan-y;
        }

        h2,
        h3 {
          margin: 0;
          font-size: 22px;
          font-weight: 600;
          line-height: 1.25;
          color: inherit;
        }

        :is(h2, .story):focus {
          outline: none;
        }

        /* room below a short story, or one that still loads, so that it can
           start at the top */
        .story {
          min-height: 100%;
          margin-block-start: 8px;
        }

        .story md-text-button:first-child {
          margin-inline-start: -12px;
        }

        p {
          margin: 8px 0;
          max-width: 65ch;
        }

        .muted {
          font-size: 14px;
          color: var(--md-sys-color-on-surface-variant);
        }

        .note {
          margin: 12px 0;
          padding: 10px 14px;
          border-inline-start: 3px solid var(--md-sys-color-outline);
          background: var(--md-sys-color-surface-container);
          font-size: 15px;
        }

        ul,
        ol {
          margin: 0;
          padding: 0;
          list-style: none;
        }

        button.tour {
          display: block;
          width: 100%;
          margin: 0 0 12px;
          padding: 14px 16px;
          border: 1px solid var(--md-sys-color-outline-variant);
          border-radius: 12px;
          background: none;
          font: inherit;
          color: inherit;
          text-align: start;
          cursor: pointer;
        }

        button.tour h3 {
          font-size: 18px;
          color: var(--md-sys-color-primary);
        }

        button.tour p {
          margin: 4px 0;
        }

        button.tour:hover,
        button.jump:hover {
          background: var(--md-sys-color-surface-container);
        }

        button:focus-visible {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        /* the stops hang on one line, as they do on the map */
        button.jump {
          position: relative;
          display: grid;
          grid-template-columns: 30px 1fr;
          align-items: center;
          gap: 0 12px;
          width: 100%;
          min-height: 48px;
          padding: 6px 4px;
          border: none;
          border-radius: 8px;
          background: none;
          font: inherit;
          color: inherit;
          text-align: start;
          cursor: pointer;
        }

        .number {
          position: relative;
          z-index: 1;
          box-sizing: border-box;
          flex: none;
          display: inline-grid;
          place-items: center;
          width: 30px;
          height: 30px;
          border: 3px solid var(--md-sys-color-primary);
          border-radius: 9999px;
          background: var(--md-sys-color-surface);
          font-size: 14px;
          font-weight: 700;
          line-height: 1;
        }

        li:not(:last-child) button.jump::after {
          content: '';
          position: absolute;
          top: 50%;
          left: 17px;
          width: 3px;
          height: 100%;
          background: var(--md-sys-color-primary);
        }

        .heading {
          display: flex;
          align-items: flex-start;
          gap: 10px;
        }

        .heading .number {
          background: var(--md-sys-color-primary);
          color: var(--md-sys-color-on-primary);
        }

        .sure {
          display: grid;
          grid-template-columns: auto 1fr;
          gap: 8px;
          align-items: start;
          font-size: 15px;
        }

        .sure grampsjs-icon {
          margin-top: 1px;
        }

        .more {
          margin-inline-start: -12px;
        }

        .steps {
          justify-content: space-between;
          padding: 8px 16px;
          border-top: 1px solid var(--md-sys-color-outline-variant);
        }

        .steps.start {
          justify-content: flex-end;
        }

        .count {
          font-size: 14px;
          white-space: nowrap;
          color: var(--md-sys-color-on-surface-variant);
        }

        /* very large text leaves room for the buttons only */
        @container (max-width: 260px) {
          .count {
            display: none;
          }

          .steps {
            gap: 4px;
            padding: 4px;
          }

          .steps :is(md-filled-button, md-outlined-button) {
            flex: 1 1 0;
            min-width: 0;
            --md-filled-button-leading-space: 8px;
            --md-filled-button-trailing-space: 8px;
            --md-outlined-button-leading-space: 8px;
            --md-outlined-button-trailing-space: 8px;
          }

          .top {
            padding: 0 0 0 4px;
          }

          .body {
            padding: 8px 12px;
          }
        }

        /* a screen with little height, such as a phone held sideways */
        @media (max-height: 480px) {
          .top {
            padding-block: 0;
          }

          .steps {
            padding-block: 4px;
          }

          .body {
            padding-block: 6px 10px;
          }
        }

        .spoken {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
          white-space: nowrap;
        }

        /* the same with large text: the buttons stand beside the words */
        @media (max-height: 260px) {
          :host {
            flex-direction: row;
          }

          .top,
          .steps {
            flex-direction: column;
            justify-content: center;
            padding: 0;
            border: none;
          }

          .steps :is(md-filled-button, md-outlined-button) {
            flex: none;
          }

          .way,
          .count {
            display: none;
          }

          .body {
            flex: 1 1 0;
          }
        }

        @media (max-width: 599px) {
          .body {
            padding: 8px 16px 12px;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      tours: {attribute: false},
      // {key, index}; see getTourPlace
      place: {attribute: false},
      status: {type: String},
    }
  }

  constructor() {
    super()
    this.tours = []
    this.place = {key: '', index: -1}
    this.addEventListener('keydown', event => this._handleKey(event))
  }

  get _tour() {
    return this.tours.find(({key}) => key === this.place.key)
  }

  get _stop() {
    return this._tour?.stops[this.place.index]
  }

  updated(changed) {
    super.updated?.(changed)
    if (!changed.has('place')) return
    const before = changed.get('place')
    const body = this.renderRoot.querySelector('.body')
    const story = this.renderRoot.querySelector('.story')
    if (story) {
      // The story starts at the top of the text, and the keyboard goes along.
      story.focus({preventScroll: true})
      body.scrollTop +=
        story.getBoundingClientRect().top - body.getBoundingClientRect().top
      return
    }
    body.scrollTop = 0
    if (
      before?.story &&
      before.key === this.place.key &&
      before.index === this.place.index
    ) {
      this._focusMore()
      return
    }
    // Stepping on keeps the focus on the button. Another page starts at its top.
    const samePage =
      before?.key === this.place.key && before.index >= 0 && this._stop
    if (!samePage) this.renderRoot.querySelector('h2').focus()
  }

  // The button is new on the page, so it needs a moment before it takes the focus.
  async _focusMore() {
    const more = this.renderRoot.querySelector('.more')
    await more?.updateComplete
    if (more?.isConnected) more.focus({preventScroll: true})
  }

  render() {
    const tour = this._tour
    const stop = this._stop
    return html`
      <div class="top">
        ${tour
          ? html`<md-text-button class="all" @click="${() => this._go('', -1)}"
              >${this._('All tours')}</md-text-button
            >`
          : html`<h2 class="title" tabindex="-1">${this._('Tours')}</h2>`}
        <md-icon-button
          class="close"
          aria-label="${this._('Leave the tours')}"
          @click="${() => fireEvent(this, 'map:tour-change', null)}"
        >
          <grampsjs-icon path="${mdiClose}"></grampsjs-icon>
        </md-icon-button>
      </div>
      ${stop ? this._renderWay(tour) : ''}
      <div
        class="body"
        @touchstart="${this._handleTouchStart}"
        @touchend="${this._handleTouchEnd}"
        @touchcancel="${this._forgetTouch}"
      >
        ${stop
          ? this._renderStop(stop)
          : tour
          ? this._renderTour(tour)
          : this._renderList()}
      </div>
      <div class="spoken" role="status">
        ${stop
          ? `${this._(
              'Stop %s of %s',
              this.place.index + 1,
              tour.stops.length
            )}. ${stop.name}. ${stop.line}`
          : ''}
      </div>
      ${stop ? this._renderSteps(tour) : ''}
      ${tour && !stop
        ? html`<div class="steps start">
            <md-filled-button
              class="next"
              @click="${() => this._go(tour.key, 0)}"
              >${this._('Start the tour')}</md-filled-button
            >
          </div>`
        : ''}
    `
  }

  _renderWay({stops}) {
    const width = ((this.place.index + 1) / stops.length) * 100
    return html`<div class="way" aria-hidden="true">
      <div style="width: ${width}%"></div>
    </div>`
  }

  _countStops({stops}) {
    return stops.length === 1
      ? this._('1 stop')
      : this._('%s stops', stops.length)
  }

  _renderList() {
    if (this.status === 'loading') {
      return html`<p role="status">${this._('Loading…')}</p>`
    }
    if (this.status === 'error') {
      return html`<p role="alert">
          ${this._('Your tour could not be loaded.')}
        </p>
        <md-text-button @click=${() => fireEvent(this, 'map:tour-retry')}
          >${this._('Try again')}</md-text-button
        >`
    }
    if (this.status === 'empty') {
      return html`<p role="status">${this._('No tours to show.')}</p>`
    }
    return html`<ul>
      ${this.tours.map(
        tour => html`<li>
          <button class="tour" @click="${() => this._go(tour.key, -1)}">
            <h3>${tour.title}</h3>
            <p>${tour.summary}</p>
            <p class="muted">${this._countStops(tour)}</p>
          </button>
        </li>`
      )}
    </ul>`
  }

  _renderTour(tour) {
    return html`
      <h2 tabindex="-1">${tour.title}</h2>
      <p>${tour.summary}</p>
      ${tour.note ? html`<p class="note">${tour.note}</p>` : ''}
      <ol>
        ${tour.stops.map(
          ({name, years}, index) => html`<li>
            <button class="jump" @click="${() => this._go(tour.key, index)}">
              <span class="number">${index + 1}</span>
              <span
                >${name}
                ${years
                  ? html`<span class="muted">${this._years(years)}</span>`
                  : ''}</span
              >
            </button>
          </li>`
        )}
      </ol>
    `
  }

  _years(years) {
    return monthBirthDates(this.appState) ? displayDate(years) : years
  }

  _renderStop(stop) {
    const [mark, meaning] = HOW_SURE[stop.sure] ?? HOW_SURE.estimated
    return html`
      <div class="heading">
        <span class="number" aria-hidden="true">${this.place.index + 1}</span>
        <h2 tabindex="-1">${stop.name}</h2>
      </div>
      ${stop.years ? html`<p class="muted">${this._years(stop.years)}</p>` : ''}
      <p class="line">${stop.line}</p>
      <div class="sure">
        <grampsjs-icon
          path="${SURE_ICONS[stop.sure] ?? SURE_ICONS.estimated}"
          color="var(--md-sys-color-on-surface-variant)"
          height="22"
          width="22"
          aria-hidden="true"
        ></grampsjs-icon>
        <span
          >${this._('How sure:')} <strong>${this._(mark)}</strong>.
          ${stop.basis || this._(meaning)}</span
        >
      </div>
      ${this._renderMore(stop)}
    `
  }

  _renderMore({type, handle, gramps_id: id}) {
    if (type !== 'event') {
      return html`<md-text-button class="more" href="/place/${id}"
        >${this._('More about this place')}</md-text-button
      >`
    }
    if (!this.place.story) {
      return html`<md-text-button
        class="more"
        @click="${() => this._go(this.place.key, this.place.index, true)}"
        >${this._('Read the story')}</md-text-button
      >`
    }
    return html`<div
      class="story"
      role="group"
      tabindex="-1"
      aria-label="${this._('The story of this stop')}"
    >
      <md-text-button
        class="fold"
        @click="${() => this._go(this.place.key, this.place.index)}"
        >${this._('Close the story')}</md-text-button
      >
      <grampsjs-map-story
        handle="${handle}"
        .appState="${this.appState}"
      ></grampsjs-map-story>
      <md-text-button class="more" href="/event/${id}"
        >${this._('Show Details')}</md-text-button
      >
    </div>`
  }

  _renderSteps({key, stops}) {
    const {index} = this.place
    const last = index === stops.length - 1
    return html`<div class="steps">
      <md-outlined-button
        class="back"
        @click="${() => this._go(key, index - 1)}"
        >${this._('Back')}</md-outlined-button
      >
      <span class="count" aria-hidden="true"
        >${this._('%s of %s', index + 1, stops.length)}</span
      >
      <md-filled-button
        class="next"
        @click="${() => (last ? this._go('', -1) : this._go(key, index + 1))}"
        >${last ? this._('Finish') : this._('Next')}</md-filled-button
      >
    </div>`
  }

  _go(key, index, story = false) {
    fireEvent(this, 'map:tour-change', {key, index, ...(story && {story})})
  }

  // Goes on or back within the tour. The last stop ends the way.
  _step(by) {
    const tour = this._tour
    const index = this.place.index + by
    if (tour && index >= -1 && index < tour.stops.length) {
      this._go(tour.key, index)
    }
  }

  _handleKey(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const by = {ArrowRight: 1, ArrowLeft: -1}[event.key]
    if (!by) return
    event.preventDefault()
    this._step(by)
  }

  _handleTouchStart({touches}) {
    this._touch =
      touches.length === 1
        ? {x: touches[0].clientX, y: touches[0].clientY}
        : null
  }

  _handleTouchEnd({changedTouches}) {
    if (!this._touch) return
    const [{clientX, clientY}] = changedTouches
    const x = clientX - this._touch.x
    const y = clientY - this._touch.y
    this._forgetTouch()
    // a scroll that drifts sideways is no swipe
    if (Math.abs(x) < SWIPE_DISTANCE || Math.abs(x) < 2 * Math.abs(y)) return
    this._step(x < 0 ? 1 : -1)
  }

  _forgetTouch() {
    this._touch = null
  }
}

window.customElements.define('grampsjs-map-tours', GrampsjsMapTours)
