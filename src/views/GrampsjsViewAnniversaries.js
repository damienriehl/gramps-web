import {html, css} from 'lit'
import '@material/web/list/list'
import '@material/web/list/list-item'

import '../components/GrampsjsTimedelta.js'
import {GrampsjsConnectedComponent} from '../components/GrampsjsConnectedComponent.js'
import {eventTitleFromProfile} from '../util.js'
import {displayDate} from '../displayDate.js'
import {eventTypeKey} from '../mapFilters.js'

const MOST = 10

// A second version of a birth, death or marriage, such as "Alternate Birth", is
// not a day to remember. The list shows the version that the tree stands by.
const isAlternate = event => /^Alternate /i.test(eventTypeKey(event?.type))

export class GrampsjsViewAnniversaries extends GrampsjsConnectedComponent {
  static get styles() {
    return [
      super.styles,
      css`
        .date {
          font-size: 0.9em;
          color: var(--grampsjs-text-secondary-color);
        }

        .title {
          margin-top: 0.4em;
          margin-bottom: 0.7em;
        }

        h3 {
          margin-bottom: 15px;
        }

        /* the size of a person's avatar, so the text lines up with the
           other lists on the dashboard */
        .years {
          height: 40px;
          width: 40px;
          border-radius: 50%;
          background-color: var(--grampsjs-body-font-color-10);
          color: var(--md-sys-color-on-surface);
          font-size: 15px;
          line-height: 1;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-family: var(--grampsjs-heading-font-family);
          font-weight: var(--grampsjs-font-weight-body);
        }
      `,
    ]
  }

  renderLoading() {
    return html`<h3>${this._('Anniversaries')}</h3>
      <md-list>
        ${Array(2).fill(
          html`
            <md-list-item type="button" noninteractive>
              <span slot="headline" class="skeleton" style="width:15em;"
                >&nbsp;</span
              >
              <span slot="supporting-text" class="skeleton" style="width:10em;"
                >&nbsp;</span
              >
              <span slot="start" class="skeleton avatar">&nbsp;</span>
            </md-list-item>
          `
        )}
      </md-list>`
  }

  renderContent() {
    const events = this._data.data
      .filter(event => !isAlternate(event))
      .slice(0, MOST)
    return html`<h3>${this._('Anniversaries')}</h3>
      ${events.length === 0
        ? html`<p>${this._('None')}.</p>`
        : html`
            <md-list class="large">
              ${events.map(event => this._renderEvent(event))}
            </md-list>
          `} `
  }

  _renderEvent(event) {
    let date = new Date()
    date = new Date(event.date.year, date.getMonth(), date.getDate())
    const timestamp = date.getTime() / 1000
    const years = new Date().getFullYear() - date.getFullYear()
    if (years < 1) {
      return ''
    }
    return html`
      <md-list-item
        type="link"
        href="/event/${event.gramps_id}"
        @keydown="${this._handleKeyDown}"
      >
        <span slot="headline"
          >${eventTitleFromProfile(event.profile, false)}</span
        >
        <span slot="start" class="years">${years}</span>
        <span slot="supporting-text">
          <grampsjs-timedelta
            timestamp="${timestamp}"
            locale="${this.appState.i18n.lang}"
          ></grampsjs-timedelta>
          (${displayDate(event.profile.date)})${event?.profile?.place
            ? html` · ${event.profile.place_name || event.profile.place}`
            : ''}
        </span>
      </md-list-item>
    `
  }

  connectedCallback() {
    super.connectedCallback()
    this._boundHandleVisibility = () => {
      if (!document.hidden && this.getUrl() !== this._oldUrl) {
        this._updateData()
      }
    }
    document.addEventListener('visibilitychange', this._boundHandleVisibility)
  }

  disconnectedCallback() {
    document.removeEventListener(
      'visibilitychange',
      this._boundHandleVisibility
    )
    super.disconnectedCallback()
  }

  // eslint-disable-next-line class-methods-use-this
  _handleKeyDown(event) {
    if (event.code === 'Enter') {
      event.target.click()
      event.preventDefault()
      event.stopPropagation()
    }
  }

  getUrl() {
    const now = new Date()
    const m = now.getMonth() + 1
    const d = now.getDate()
    return `/api/events/?dates=*/${m}/${d}&profile=all&sort=-date&locale=${
      this.appState.i18n.lang || 'en'
    }&pagesize=${MOST + 5}&page=1`
  }
}

window.customElements.define(
  'grampsjs-view-anniversaries',
  GrampsjsViewAnniversaries
)
