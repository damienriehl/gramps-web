import {html, css} from 'lit'
import '@material/web/list/list'
import '@material/web/list/list-item'
import '@material/web/button/text-button.js'

import '../components/GrampsjsTimedelta.js'
import {GrampsjsConnectedComponent} from '../components/GrampsjsConnectedComponent.js'
import {fireEvent} from '../util.js'
import {monthBirthDates} from '../birthDates.js'
import {localIsoDate} from '../blog.js'
import {displayDate} from '../displayDate.js'

const MOST = 10

export class GrampsjsViewAnniversaries extends GrampsjsConnectedComponent {
  static get properties() {
    return {...super.properties, _showingAll: {state: true}}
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

  async _updateData(clearData = true) {
    const url = this.getUrl()
    if (clearData || url !== this._oldUrl) this._clearData()
    this._oldUrl = url
    this._monthEnabled = monthBirthDates(this.appState)
    this._showingAll = false
    this.loading = true
    this._interrupted = false
    const request = this.appState.apiGet(url, {background: true})
    this._request = request
    const result = await request
    if (this._request !== request || !this.isConnected) return
    if (url !== this.getUrl()) return this._updateData()
    this.loading = false
    this._interrupted = Boolean(
      result.error && this.appState.auth?.readingBlock
    )
    if (result.data) {
      this.error = false
      this._data = {data: result.data}
      this._fireUpdateEvent()
    } else if (result.error && !this._interrupted) {
      this.error = true
      this._errorMessage = result.error
      this._errorDetail = result.errorDetail ?? {}
    }
  }

  renderContent() {
    const {today, birthdays} = this._data.data
    const events = today.slice(0, MOST)
    return html`<h3>${this._('Anniversaries')}</h3>
      ${events.length === 0
        ? html`<p>${this._('None')}.</p>`
        : html`
            <md-list class="large">
              ${events.map(event => this._renderEvent(event))}
            </md-list>
          `}
      ${birthdays ? this._renderBirthdays() : ''}`
  }

  _renderBirthdays() {
    const {birthdays, birthdays_total: total} = this._data.data
    return html`<h3>${this._('Birthdays this month')}</h3>
      ${birthdays.length
        ? html`<md-list class="large birthdays">
            ${birthdays.map(
              ({gramps_id: id, name, date}) => html`
                <md-list-item
                  type="link"
                  href="/event/${id}"
                  @keydown=${this._handleKeyDown}
                >
                  <span slot="headline">${name}</span>
                  <span slot="supporting-text">${displayDate(date)}</span>
                </md-list-item>
              `
            )}
          </md-list>`
        : html`<p>${this._('None')}.</p>`}
      ${birthdays.length < total
        ? html`<md-text-button
            id="all-birthdays"
            ?disabled=${this._showingAll}
            @click=${this._showBirthdays}
            >${this._('Show all %s', total)}</md-text-button
          >`
        : ''}`
  }

  async _showBirthdays() {
    if (this._showingAll || this.loading) return
    const url = this._oldUrl
    if (url !== this.getUrl()) return this._updateData()
    this._showingAll = true
    const request = this.appState.apiGet(url + '&birthdays=all', {
      background: true,
    })
    this._request = request
    const result = await request
    if (this._request !== request || !this.isConnected) return
    this._showingAll = false
    if (url !== this.getUrl()) return this._updateData()
    if (result.error) {
      fireEvent(this, 'grampsjs:error', {
        message: result.error,
        detail: result.errorDetail,
      })
      return
    }
    this._data = {data: result.data}
    await this.updateComplete
    // The button is gone. Go on at the first name that it brought.
    if (this._request === request && this.isConnected)
      this.renderRoot.querySelectorAll('.birthdays md-list-item')[MOST]?.focus()
  }

  _renderEvent(event) {
    const now = new Date()
    const {year} = event
    if (!year) return ''
    const date = new Date(year, now.getMonth(), now.getDate())
    const timestamp = date.getTime() / 1000
    const years = now.getFullYear() - date.getFullYear()
    if (years < 1) {
      return ''
    }
    return html`
      <md-list-item
        type="link"
        href="/event/${event.gramps_id}"
        @keydown="${this._handleKeyDown}"
      >
        <span slot="headline">${event.title}</span>
        <span slot="start" class="years">${years}</span>
        <span slot="supporting-text">
          <grampsjs-timedelta
            timestamp="${timestamp}"
            locale="${this.appState.i18n.lang}"
          ></grampsjs-timedelta>
          (${displayDate(event.date)})${event.place
            ? html` · ${event.place}`
            : ''}
        </span>
      </md-list-item>
    `
  }

  connectedCallback() {
    super.connectedCallback()
    this.requestUpdate()
    this._boundHandleVisibility = () => {
      if (!document.hidden && this.getUrl() !== this._oldUrl) {
        this._updateData()
      }
    }
    document.addEventListener('visibilitychange', this._boundHandleVisibility)
  }

  disconnectedCallback() {
    this._request = null
    if (this.loading) this._oldUrl = ''
    this._showingAll = false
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
    const lang = this.appState.i18n.lang || 'en'
    return `/api/anniversaries/home/?date=${localIsoDate()}&locale=${encodeURIComponent(
      lang
    )}`
  }
}

window.customElements.define(
  'grampsjs-view-anniversaries',
  GrampsjsViewAnniversaries
)
