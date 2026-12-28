import {html, css} from 'lit'
import '@material/web/list/list'
import '@material/web/list/list-item'
import '@material/web/button/text-button.js'

import '../components/GrampsjsTimedelta.js'
import {GrampsjsConnectedComponent} from '../components/GrampsjsConnectedComponent.js'
import {eventTitleFromProfile, fireEvent} from '../util.js'
import {
  anniversaryPages,
  birthdaysThisMonth,
  hasNoDay,
  monthBirthDates,
} from '../birthDates.js'
import {displayDate} from '../displayDate.js'
import {eventTypeKey} from '../mapFilters.js'

const MOST = 10

// A second version of a birth, death or marriage, such as "Alternate Birth", is
// not a day to remember. The list shows the version that the tree stands by.
const isAlternate = event => /^Alternate /i.test(eventTypeKey(event?.type))

export class GrampsjsViewAnniversaries extends GrampsjsConnectedComponent {
  static get properties() {
    return {...super.properties, _allBirthdays: {state: true}}
  }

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

  updated(changed) {
    super.updated(changed)
    if (
      changed.has('appState') &&
      this._monthEnabled !== monthBirthDates(this.appState)
    ) {
      this._updateData()
    }
  }

  async _updateGetData(url) {
    this._monthEnabled = monthBirthDates(this.appState)
    this._birthdays = null
    this._allBirthdays = false
    if (!this._monthEnabled) return super._updateGetData(url)
    const request = {}
    this._monthRequest = request
    const isCurrent = () =>
      this._monthRequest === request && this._monthEnabled && this.isConnected
    const [day, result] = await Promise.all([
      anniversaryPages(
        this.appState,
        url.replace(/&page=1$/, ''),
        isCurrent,
        event => !isAlternate(event) && !hasNoDay(event.date) && event,
        MOST
      ),
      birthdaysThisMonth(this.appState, new Date().getMonth() + 1, isCurrent),
    ])
    if (isCurrent()) {
      if (day.error) {
        this.error = true
        this._errorMessage = day.error
        this._errorDetail = day.errorDetail ?? {}
        return
      }
      this.error = false
      this._data = day
      this._fireUpdateEvent()
      if (result.error) {
        fireEvent(this, 'grampsjs:error', {
          message: result.error,
          detail: result.errorDetail,
        })
      } else {
        this._birthdays = result
      }
    }
  }

  renderContent() {
    const events = (this._data.data ?? [])
      .filter(event => !isAlternate(event))
      .slice(0, MOST)
    return html`<h3>${this._('Anniversaries')}</h3>
      ${events.length === 0
        ? html`<p>${this._('None')}.</p>`
        : html`
            <md-list class="large">
              ${events.map(event => this._renderEvent(event))}
            </md-list>
          `}
      ${this._birthdays ? this._renderBirthdays() : ''}`
  }

  _renderBirthdays() {
    const total = this._birthdays.length
    const shown = this._allBirthdays
      ? this._birthdays
      : this._birthdays.slice(0, MOST)
    return html`<h3>${this._('Birthdays this month')}</h3>
      ${this._birthdays.length
        ? html`<md-list class="large birthdays">
            ${shown.map(
              ({event, name}) => html`
                <md-list-item
                  type="link"
                  href="/event/${event.gramps_id}"
                  @keydown=${this._handleKeyDown}
                >
                  <span slot="headline">${name}</span>
                  <span slot="supporting-text"
                    >${displayDate(event.profile?.date)}</span
                  >
                </md-list-item>
              `
            )}
          </md-list>`
        : html`<p>${this._('None')}.</p>`}
      ${shown.length < total
        ? html`<md-text-button id="all-birthdays" @click=${this._showBirthdays}
            >${this._('Show all %s', total)}</md-text-button
          >`
        : ''}`
  }

  async _showBirthdays() {
    this._allBirthdays = true
    await this.updateComplete
    // The button is gone. Go on at the first name that it brought.
    this.renderRoot.querySelectorAll('.birthdays md-list-item')[MOST]?.focus()
  }

  _renderEvent(event) {
    let date = new Date()
    const year = event.date.year ?? event.date.dateval?.[2]
    if (!year) return ''
    date = new Date(year, date.getMonth(), date.getDate())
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
