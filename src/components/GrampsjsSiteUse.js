import {LitElement, css, html, nothing} from 'lit'
import {activityDate, activityIds, activityStyles} from '../activity.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'

const spans = {
  7: 'Last 7 days, through %s',
  30: 'Last 30 days, through %s',
  90: 'Last 90 days, through %s',
}
const initialDays = 14
const sections = {
  home: 'Home',
  tree: 'Tree',
  stories: 'Stories',
  photos: 'Photos',
  map: 'Map',
}

// The API omits days with no visits. Keep the server's calendar dates even
// when the reader is in a different time zone.
function dailyVisits({start, end, visits}) {
  const days = []
  if (!start) return days
  const date = new Date(end)
  while (date.toISOString().slice(0, 10) >= start) {
    const day = date.toISOString().slice(0, 10)
    const count = visits[day] ?? 0
    const weight = count === '<5' ? 1 : parseInt(count, 10)
    days.push({day, count, weight})
    date.setUTCDate(date.getUTCDate() - 1)
  }
  return days
}

class GrampsjsSiteUse extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      data: {attribute: false},
      _ids: {state: true},
      _showAll: {state: true},
    }
  }

  static get styles() {
    return [
      ...activityStyles,
      css`
        .columns {
          display: grid;
          gap: 24px;
          margin-top: 16px;
        }
        h3 {
          margin-bottom: 8px;
        }
        li {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          min-height: 32px;
          border-top: 1px solid var(--companion-border);
        }
        strong {
          font-variant-numeric: tabular-nums;
          flex-shrink: 0;
        }
        button {
          padding-inline-start: 0;
        }
        .visually-hidden {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
          white-space: nowrap;
        }
        .visits li {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          gap: 2px 12px;
          padding-block: 6px;
        }
        .bar {
          grid-column: 1 / -1;
          height: 6px;
          background: var(--companion-muted);
        }
        .pages p {
          margin-top: 8px;
        }
        @container (min-width: 42rem) {
          .columns {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
          .pages {
            grid-column: 1 / -1;
          }
        }
      `,
    ]
  }

  willUpdate(changed) {
    if (
      !changed.has('data') ||
      !this.appState.permissions?.canEdit ||
      !this.data?.enabled
    )
      return
    this._days = dailyVisits(this.data)
    this._showAll = false
    this._ids = {}
    this._loadIds(this.data)
  }

  async _loadIds(data) {
    const handles = kind =>
      data.pages.filter(page => page.kind === kind).map(page => page.handle)
    const person = await activityIds(this.appState, handles('person'), 'people')
    if (this.data !== data || !this.isConnected) return
    const story = await activityIds(this.appState, handles('story'), 'events')
    if (this.data === data) this._ids = {person, story}
  }

  _count(value) {
    if (value === '<5') return this._('fewer than 5')
    if (String(value).endsWith('+'))
      return this._('%s or more', value.slice(0, -1))
    return value
  }

  _renderCount(value) {
    return html`<strong>
      <span aria-hidden="true">${value}</span>
      <span class="visually-hidden">${this._count(value)}</span>
    </strong>`
  }

  _page({kind, handle, name, views}) {
    const id = this._ids[kind]?.[handle]?.gramps_id
    const path =
      kind === 'recording'
        ? '/recording/' + encodeURIComponent(handle)
        : id
        ? `/${kind === 'story' ? 'event' : 'person'}/${encodeURIComponent(id)}`
        : ''
    return html`<li>
      ${path ? html`<a href=${path}>${name}</a>` : html`<span>${name}</span>`}
      ${this._renderCount(views)}
    </li>`
  }

  async _showAllDays() {
    this._showAll = true
    await this.updateComplete
    this.renderRoot.querySelector('.visits li[tabindex]')?.focus()
  }

  _visits() {
    if (!this._days.length) return html`<p>${this._('No visits yet.')}</p>`
    const max = this._days.reduce((peak, {weight}) => Math.max(peak, weight), 1)
    const more = !this._showAll && this._days.length > initialDays
    const days = more ? this._days.slice(0, initialDays) : this._days
    return html`<ul class="visits" aria-labelledby="visits">
        ${days.map(
          ({day, count, weight}, index) => html`<li
            tabindex=${index === initialDays ? -1 : nothing}
          >
            <time datetime=${day}
              >${activityDate(this.appState, day + 'T12:00:00')}</time
            >
            ${this._renderCount(count)}
            <span
              class="bar"
              aria-hidden="true"
              style="width:${(weight / max) * 100}%;
                min-width:${Math.min(weight, 5)}px"
            ></span>
          </li>`
        )}
      </ul>
      ${more
        ? html`<button type="button" @click=${this._showAllDays}>
            ${this._('Show all days')}
          </button>`
        : nothing}`
  }

  render() {
    if (!this.appState.permissions?.canEdit || !this.data?.enabled)
      return nothing
    const {days, end, pages, other_pages: others, shared} = this.data
    return html`<section aria-labelledby="use">
      <h2 id="use">${this._('How the family uses the site')}</h2>
      <p class="muted">
        ${this._(
          spans[days] || 'Since counting began, through %s',
          activityDate(this.appState, end + 'T12:00:00')
        )}
      </p>
      <div class="columns">
        <div>
          <h3 id="visits">${this._('Visits per day')}</h3>
          ${this._visits()}
        </div>
        <div>
          <h3>${this._('Views by section')}</h3>
          <ul>
            ${Object.entries(sections).map(
              ([kind, label]) => html`<li>
                <span>${this._(label)}</span>
                ${this._renderCount(this.data.sections[kind])}
              </li>`
            )}
          </ul>
        </div>
        <div class="pages">
          <h3>${this._('Popular pages')}</h3>
          ${pages.length
            ? html`<ul>
                ${pages.map(page => this._page(page))}
              </ul>`
            : html`<p>${this._('Too few views to name a page yet.')}</p>`}
          ${others
            ? html`<p>
                ${others === 1
                  ? this._('1 other page, under 5 views')
                  : this._('%s other pages, under 5 views each', others)}
              </p>`
            : nothing}
          <p>
            ${this._(
              "Pages we don't name, counted together: %s",
              this._count(shared)
            )}
          </p>
        </div>
      </div>
    </section>`
  }
}

customElements.define('grampsjs-site-use', GrampsjsSiteUse)
