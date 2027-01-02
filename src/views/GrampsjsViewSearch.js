import {html, css} from 'lit'

import {GrampsjsView} from './GrampsjsView.js'
import '../components/GrampsjsSearchResultList.js'
import '../components/GrampsjsPagination.js'
import '../components/GrampsjsButtonToggle.js'

import {
  objectTypeToEndpoint,
  objectIconPath,
  debounce,
  prefixSearchQuery,
  primaryObjectTypes,
} from '../util.js'
import '@material/web/textfield/outlined-text-field'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/iconbutton/icon-button.js'
import {mdiClose, mdiMagnify} from '@mdi/js'
import '../components/GrampsjsIcon.js'
import {canOpenPage} from '../routing.js'
import {isFirstSignInEvidence} from '../companionDisplay.js'
import {isTechnicalObject} from '../technicalRecords.js'
import {visibleResults} from '../photoVisibility.js'

function capitalize(string) {
  return `${string.charAt(0).toUpperCase()}${string.slice(1)}`
}

const filtrableObjectTypes = primaryObjectTypes

const PAGE_SIZE = 20

// Shorter queries only run on Enter
const MIN_LIVE_QUERY_LENGTH = 2

export class GrampsjsViewSearch extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      css`
        md-outlined-text-field#search-field {
          --md-outlined-text-field-container-shape: 28px;
          --md-outlined-text-field-input-text-size: 22px;
          --md-outlined-text-field-input-text-weight: var(
            --grampsjs-body-font-weight
          );
          --md-outlined-text-field-outline-color: var(
            --grampsjs-body-font-color-20
          );
          --md-outlined-text-field-leading-icon-color: var(
            --grampsjs-body-font-color-50
          );
          --md-outlined-text-field-top-space: 12px;
          --md-outlined-text-field-bottom-space: 12px;
          --md-outlined-text-field-leading-space: 24px;
          display: block;
          width: 100%;
          margin: 30px auto;
        }

        md-outlined-text-field#search-field grampsjs-icon[slot='leading-icon'] {
          margin-left: 8px;
        }

        md-outlined-text-field#search-field md-icon-button {
          margin-right: 8px;
        }

        grampsjs-button-toggle {
          margin-right: 0.35em;
          margin-bottom: 0.35em;
          display: inline-block;
        }

        .nothing {
          margin: 24px 0 8px;
          overflow-wrap: anywhere;
        }

        .hint {
          margin-top: 0;
          color: var(--grampsjs-text-secondary-color);
        }

        .suggestions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin: 0;
          padding: 0;
          list-style: none;
        }

        .suggestions li {
          max-width: 100%;
        }

        .suggestions md-filled-tonal-button {
          --md-filled-tonal-button-container-height: 44px;
          max-width: 100%;
        }

        /* Caption of the result list, aligned with its avatars */
        p.result-count {
          font-size: 14px;
          color: var(--grampsjs-text-secondary-color);
          margin: 24px 0 8px 16px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      dbInfo: {type: Object},
      _query: {type: String},
      _data: {type: Array},
      _totalCount: {type: Number},
      _page: {type: Number},
      _pages: {type: Number},
      _objectTypes: {type: Object},
      _suggestions: {state: true},
    }
  }

  constructor() {
    super()
    this.dbInfo = {}
    this._query = ''
    this._data = []
    this._totalCount = -1
    this._page = 1
    this._pageSize = PAGE_SIZE
    this._pages = -1
    // names close to a query that found nothing
    this._suggestions = []
    this._objectTypes = Object.fromEntries(
      filtrableObjectTypes.map(key => [key, false])
    )
    // Incremented per request; responses of older requests are dropped
    this._searchId = 0
    // Parameters of the latest request, to skip repeating it
    this._lastSearch = ''
    this._refreshPhotoResults = () => {
      const previous = new URLSearchParams(this._lastSearch)
      this._lastSearch = ''
      if (
        this.active &&
        previous.get('query') === prefixSearchQuery(this._query)
      )
        this._executeSearch(this._page)
    }
    this._resumeReading = ({detail}) => {
      if (
        detail.auth === this.appState.auth &&
        this.active &&
        this._interrupted
      )
        this._executeSearch(this._page)
    }
    this._debouncedSearch = debounce(() => this._executeSearch(), 300)
  }

  renderContent() {
    return html`
      <md-outlined-text-field
        id="search-field"
        label="${this._('Search')}"
        type="search"
        .value="${this._query}"
        @input="${this._handleInput}"
        @keydown="${this._handleSearchKey}"
      >
        <grampsjs-icon
          slot="leading-icon"
          path="${mdiMagnify}"
          color="var(--grampsjs-body-font-color-50)"
        ></grampsjs-icon>
        ${this._query
          ? html`<md-icon-button
              slot="trailing-icon"
              aria-label="${this._('Clear')}"
              @click="${this._handleClear}"
            >
              <grampsjs-icon
                path="${mdiClose}"
                color="var(--grampsjs-body-font-color-50)"
              ></grampsjs-icon>
            </md-icon-button>`
          : ''}
      </md-outlined-text-field>

      ${this.renderFilters()}
      ${this._totalCount === 0 ? this._renderNothingFound() : ''}
      ${this._totalCount > 0
        ? html`<p class="result-count">
            ${this._('Total')}: ${this._totalCount}
          </p>`
        : ''}
      <grampsjs-search-result-list
        .data="${this._data}"
        .appState="${this.appState}"
        showTags
        large
        noSep
        linked
      ></grampsjs-search-result-list>

      ${this._totalCount > 0 || (this._totalCount === 0 && this._pages > 1)
        ? html`
            <grampsjs-pagination
              page="${this._page}"
              pages="${this._pages}"
              total="${this._totalCount}"
              pageSize="${this._pageSize}"
              .appState="${this.appState}"
              @page:changed="${this._handlePageChanged}"
            ></grampsjs-pagination>
          `
        : ''}
    `
  }

  _renderNothingFound() {
    return html`
      <div role="status">
        <p class="nothing">${this._('No matches for "%s".', this._query)}</p>
        ${this._suggestions.length
          ? html`<p class="nothing">${this._('Did you mean:')}</p>`
          : html`<p class="nothing hint">
              ${this._('Try a different spelling, or only the last name.')}
            </p>`}
      </div>
      ${this._suggestions.length
        ? html`<ul class="suggestions">
            ${this._suggestions.map(
              name => html`<li>
                <md-filled-tonal-button @click="${() => this._searchFor(name)}"
                  >${name}</md-filled-tonal-button
                >
              </li>`
            )}
          </ul>`
        : ''}
    `
  }

  _searchFor(name) {
    this._query = name
    this._executeSearch()
  }

  renderFilters() {
    // A Guest's search finds people only.
    if (!canOpenPage(this.appState, 'people')) return ''
    return html`
      <div @grampsjs-button-toggle:toggle="${this._handleFilterToggle}">
        ${Object.keys(this._objectTypes).map(
          key => html`<grampsjs-button-toggle
            ?checked="${this._objectTypes[key]}"
            .iconPath="${objectIconPath[key]}"
            label="${this._(
              key === 'media' ? 'Photos' : capitalize(objectTypeToEndpoint[key])
            )}"
            id="toggle-${key}"
          ></grampsjs-button-toggle>`
        )}
      </div>
    `
  }

  _handleFilterToggle(e) {
    const key = e.target.id.split('-', 2)[1]
    this._objectTypes = {...this._objectTypes, [key]: e.detail.checked}
    this._debouncedSearch()
  }

  _handlePageChanged(event) {
    this._executeSearch(event.detail.page)
  }

  _handleInput(event) {
    this._query = event.target.value
    if (this._query.trim() === '') {
      this._clearAll()
    } else {
      clearTimeout(this._liveSearchTimer)
      this._liveSearchTimer = setTimeout(() => {
        if (this._query.trim().length >= MIN_LIVE_QUERY_LENGTH) {
          this._executeSearch()
        }
      }, 300)
    }
  }

  _handleClear() {
    this._clearAll()
    this._focus()
  }

  firstUpdated() {
    this._focus()
  }

  _focus() {
    if (!this.active) return
    window.setTimeout(() => {
      if (!this.active) return
      const el = this.shadowRoot?.getElementById('search-field')
      if (el) el.focus()
    }, 0)
  }

  _unfocus() {
    if (this.active) {
      const el = this.shadowRoot.getElementById('search-field')
      try {
        el.blur()
      } catch (e) {
        // retry once
        window.setTimeout(() => this._blur(false), 100)
      }
    }
  }

  _clearAll() {
    this._query = ''
    this._data = []
    this._totalCount = -1
    this._lastSearch = ''
    this._searchId += 1
    this._suggestions = []
    this.loading = false
    this._remember()
  }

  // Keeps the search with its history entry, so Back and a reload find it. It
  // is not part of the address, which servers and other people can see.
  _remember() {
    if (!this.active || window.location.pathname !== '/search') return
    const {search: _, ...state} = window.history.state ?? {}
    const search = this._query.trim() && {
      query: this._query,
      types: Object.keys(this._objectTypes).filter(
        key => this._objectTypes[key]
      ),
      page: this._page,
    }
    window.history.replaceState({...state, ...(search && {search})}, '')
  }

  _restore() {
    const search = window.history.state?.search
    if (!search || window.location.pathname !== '/search') return
    this._objectTypes = Object.fromEntries(
      filtrableObjectTypes.map(key => [key, !!search.types?.includes(key)])
    )
    this._query = search.query
    this._executeSearch(search.page)
  }

  update(changed) {
    super.update(changed)
    if (
      changed.has('appState') &&
      changed.get('appState')?.hiddenPhotos !== this.appState.hiddenPhotos &&
      this._data.length
    ) {
      const visible = visibleResults(
        {data: this._data, total_count: this._totalCount},
        this.appState.hiddenPhotos
      )
      this._data = visible.data
      this._totalCount = visible.total_count
    }
    if (changed.has('active')) {
      if (this.active) this._restore()
      // on Back to a list of results, the keyboard would cover it
      if (!this._data.length) this._focus()
    }
  }

  _handleSearchKey(event) {
    if (event.code === 'Enter') {
      clearTimeout(this._liveSearchTimer)
      // repeats an unchanged search, to refresh its results
      this._lastSearch = ''
      this._executeSearch()
    }
    if (event.code === 'Escape') {
      if (this._query === '') {
        this._unfocus()
      } else {
        this._clearAll()
      }
    }
  }

  _executeSearch(page = 1) {
    if (this._query.trim() === '') {
      this._clearAll()
      return
    }
    const params = new URLSearchParams({
      query: prefixSearchQuery(this._query),
      locale: this.appState.i18n.lang || 'en',
      profile: 'self',
      page,
      pagesize: this._pageSize,
      type: this._getSelectedObjectTypes().join(','),
    }).toString()
    if (params === this._lastSearch) return
    this._lastSearch = params
    this._page = page
    this._remember()
    this.loading = true
    this._fetchData(params)
  }

  _getSelectedObjectTypes() {
    if (!canOpenPage(this.appState, 'people')) return ['person']
    if (!Object.values(this._objectTypes).some(Boolean)) {
      // no filter selected, search for all
      return Object.keys(this._objectTypes)
    }
    // at least one filter selected, search for selected only
    return Object.keys(this._objectTypes).filter(key => this._objectTypes[key])
  }

  async _fetchData(params) {
    this._searchId += 1
    const searchId = this._searchId
    const result = await this.appState.apiGet(`/api/search/?${params}`)
    const data = visibleResults(result, this.appState.hiddenPhotos)
    if (searchId !== this._searchId) return
    this.loading = false
    this._interrupted = Boolean(data.error && this.appState.auth?.readingBlock)
    if (this._interrupted) {
      this._lastSearch = ''
      return
    }
    if ('data' in data) {
      this.error = false
      const total = parseInt(data.total_count, 10)
      this._data = this.appState.permissions?.canEdit
        ? data.data
        : data.data.filter(
            ({object_type: type, object}) =>
              !isTechnicalObject(type, object) &&
              !(type === 'note' && isFirstSignInEvidence(object?.text?.string))
          )
      this._totalCount = Math.max(
        0,
        total - data.data.length + this._data.length
      )
      if (
        this._page === 1 &&
        result.data.length &&
        result.data.length < Number(result.total_count)
      ) {
        this._pageSize = Math.min(this._pageSize, result.data.length)
      }
      this._pages = Math.ceil(result.total_count / this._pageSize)
      this._suggestions = []
      if (this._totalCount === 0) this._fetchSuggestions(searchId)
    } else if ('error' in data) {
      // allow retrying the same search
      this._lastSearch = ''
      this.error = true
      this._errorMessage = data.error
    }
  }

  // The search works without them, so a failure stays silent
  async _fetchSuggestions(searchId) {
    const {data} = await this.appState.apiGet(
      `/api/search/suggestions/?${new URLSearchParams({
        query: this._query.slice(0, 200),
      })}`,
      {background: true}
    )
    if (searchId === this._searchId && Array.isArray(data)) {
      this._suggestions = data.map(({name}) => name).filter(Boolean)
    }
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('reading:resumed', this._resumeReading)
    window.addEventListener('photo:updated', this._refreshPhotoResults)
    window.addEventListener('nav', event => this._handleNav(event))
    window.addEventListener('search:query', event => this._handleQuery(event))
  }

  disconnectedCallback() {
    window.removeEventListener('reading:resumed', this._resumeReading)
    window.removeEventListener('photo:updated', this._refreshPhotoResults)
    super.disconnectedCallback()
  }

  // a search submitted from the app bar, with the object types selected there
  _handleQuery(event) {
    const {query, types} = event.detail
    if (types) {
      this._objectTypes = Object.fromEntries(
        filtrableObjectTypes.map(key => [key, types.includes(key)])
      )
    }
    this._query = query
    this._lastSearch = ''
    this._executeSearch()
  }

  _handleNav(event) {
    if (event.detail.path !== 'search') {
      return
    }
    this._focus()
  }
}

window.customElements.define('grampsjs-view-search', GrampsjsViewSearch)
