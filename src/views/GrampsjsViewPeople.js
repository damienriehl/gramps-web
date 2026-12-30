/*
People list view
*/

import {css, html, nothing} from 'lit'
import {
  GrampsjsViewObjectsBase,
  privacyColumn,
  tagsColumn,
} from './GrampsjsViewObjectsBase.js'
import {displayDate} from '../displayDate.js'
import {prettyTimeDiffTimestamp, personFilter, filterCounts} from '../util.js'
import {
  associationsFilter,
  privacyFilter,
  propertiesFilter,
  tagFilter,
  textFilter,
  yearsFilter,
} from '../filterDefinitions.js'
import {
  EVERYONE,
  MY_FAMILY,
  ownFamilyPreferenceKey,
  readOwnFamilyChoice,
  rememberOwnFamilyChoice,
} from '../ownFamily.js'

export class GrampsjsViewPeople extends GrampsjsViewObjectsBase {
  static get properties() {
    return {_familyError: {state: true}}
  }

  static get styles() {
    return [
      super.styles,
      css`
        .family-scope {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 4px 12px;
          margin-bottom: 12px;
        }

        .family-buttons {
          display: inline-flex;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 9999px;
          overflow: hidden;
        }

        .family-buttons button {
          min-height: 44px;
          padding: 0 16px;
          border: 0;
          background: transparent;
          color: var(--md-sys-color-on-surface);
          font: inherit;
          cursor: pointer;
        }

        .family-buttons button + button {
          border-inline-start: 1px solid var(--md-sys-color-outline);
        }

        .family-buttons button[aria-pressed='true'] {
          background: var(--md-sys-color-primary);
          color: var(--md-sys-color-on-primary);
        }

        .family-buttons button:focus-visible {
          outline: 2px solid currentColor;
          outline-offset: -4px;
        }

        .family-buttons button:disabled {
          opacity: 0.5;
          cursor: default;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._columns = [
      {name: 'Gramps ID', key: 'grampsId', sortKey: 'gramps_id'},
      {name: 'Surname', key: 'surname', sortKey: 'surname'},
      {name: 'Given name', key: 'given'},
      {name: 'Birth Date', key: 'birth', sortKey: 'birth'},
      {name: 'Birth Place', key: 'birthPlace', defaultVisible: false},
      {
        name: 'Death Date',
        key: 'death',
        sortKey: 'death',
      },
      {name: 'Death Place', key: 'deathPlace', defaultVisible: false},
      {name: 'Age at death', key: 'age', defaultVisible: false},
      tagsColumn,
      privacyColumn,
      {name: 'Last changed', key: 'change', sortKey: 'change'},
    ]
    this._objectsName = 'people'
    this._familyKey = null
    this._familyChoice = null
    this._linkedFamilyId = null
    this._familyError = false
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    const {auth, linkedPerson} = this.appState
    const key = ownFamilyPreferenceKey(this.appState)
    const accountChanged = key !== this._familyKey
    const sessionChanged = auth?.session !== this._familySession
    const previousScope = this._familyScope
    const previousId = this._linkedFamilyId
    if (accountChanged || changed.has('active')) {
      this._familyChoice = readOwnFamilyChoice(key)
    }
    this._familyKey = key
    this._familySession = auth?.session
    // undefined means the account's link is still being resolved.
    this._linkedFamilyId =
      key && linkedPerson === undefined
        ? undefined
        : (key && linkedPerson?.gramps_id) || null
    if (
      accountChanged ||
      sessionChanged ||
      previousScope !== this._familyScope ||
      (this._familyScope === MY_FAMILY && previousId !== this._linkedFamilyId)
    ) {
      this._resetFamilyList()
    }
  }

  get _familyScope() {
    if (this._familyChoice === EVERYONE || this._linkedFamilyId === null) {
      return EVERYONE
    }
    return this._linkedFamilyId ? MY_FAMILY : null
  }

  get _filterRules() {
    const filters = super._filterRules
    if (this._familyScope !== MY_FAMILY) return filters
    return [{name: 'IsOwnFamilyOf', values: [this._linkedFamilyId]}, ...filters]
  }

  _chooseFamilyScope(choice) {
    if (
      !this._familyKey ||
      this._familyKey !== ownFamilyPreferenceKey(this.appState) ||
      (choice === MY_FAMILY && !this._linkedFamilyId)
    ) {
      return
    }
    const previousScope = this._familyScope
    rememberOwnFamilyChoice(this._familyKey, choice)
    this._familyChoice = choice
    if (previousScope !== this._familyScope) this._resetFamilyList()
  }

  _resetFamilyList() {
    this._listRequest = null
    this._oldUrl = ''
    this._page = 1
    this._clearFamilyRows()
    this._clearSelection()
    this._familyError = false
    this.error = false
    this.loading = true
  }

  _clearFamilyRows() {
    this._data = []
    this._rawData = []
    this._pages = -1
    this._totalCount = -1
  }

  _fetchData() {
    if (
      !this._familyScope ||
      this._familyKey !== ownFamilyPreferenceKey(this.appState) ||
      this._familySession !== this.appState.auth?.session ||
      (this._familyScope === MY_FAMILY &&
        this._linkedFamilyId !== this.appState.linkedPerson?.gramps_id)
    ) {
      return undefined
    }
    this._familyError = false
    return super._fetchData()
  }

  _handleListError(data) {
    if (this._familyScope === MY_FAMILY) {
      this._clearFamilyRows()
      this._familyError = true
    } else {
      super._handleListError(data)
    }
  }

  renderContent() {
    return html`${this._renderFamilyScope()}${super.renderContent()}`
  }

  _renderFamilyScope() {
    if (!this._familyKey) return nothing
    const scope = this._familyScope
    return html`
      <div class="family-scope">
        <div
          class="family-buttons"
          role="group"
          aria-label=${this._('People to show')}
        >
          <button
            type="button"
            aria-pressed=${scope === MY_FAMILY}
            ?disabled=${!this._linkedFamilyId}
            @click=${() => this._chooseFamilyScope(MY_FAMILY)}
          >
            ${this._('My family')}
          </button>
          <button
            type="button"
            aria-pressed=${scope === EVERYONE}
            @click=${() => this._chooseFamilyScope(EVERYONE)}
          >
            ${this._('Everyone')}
          </button>
        </div>
        ${this._renderFamilyStatus()}
      </div>
    `
  }

  _renderFamilyStatus() {
    if (this._linkedFamilyId === null) {
      return html`<md-text-button href="/identity"
        >${this._('Choose a person')}</md-text-button
      >`
    }
    if (this._familyError) {
      return html`
        <span role="alert">${this._('Could not load your family.')}</span>
        <md-text-button @click=${this._fetchData}
          >${this._('Try again')}</md-text-button
        >
      `
    }
    if (this._familyScope === EVERYONE) return nothing
    if (this.loading) {
      return html`<span role="status">${this._('Loading…')}</span>`
    }
    if (this._totalCount < 0) return nothing
    const count = Number(this._totalCount)
    const people = this._(count === 1 ? '1 person' : '%s people', count)
    return html`<span role="status"
      >${this._('Showing your own family (%s).', people)}</span
    >`
  }

  get _supportsMerge() {
    return true
  }

  get _fetchUrl() {
    return `/api/people/?locale=${
      this.appState.i18n.lang || 'en'
    }&profile=self,age&precision=1&keys=gramps_id,profile,change,handle,private,extended&extend=tag_list`
  }

  // eslint-disable-next-line class-methods-use-this
  _getItemPath(item) {
    return `person/${item.grampsId}`
  }

  // eslint-disable-next-line class-methods-use-this
  _getAddPath() {
    return 'new_person'
  }

  // eslint-disable-next-line class-methods-use-this
  _formatRow(row) {
    const birthDate = displayDate(row?.profile?.birth?.date)
    const deathDate = displayDate(row?.profile?.death?.date)
    const age = row?.profile?.death?.age ?? ''
    return {
      grampsId: row.gramps_id,
      surname: row?.profile?.name_surname,
      given: row?.profile?.name_given,
      birth: birthDate,
      birthPlace: row?.profile?.birth?.place_name,
      death: deathDate,
      deathPlace: row?.profile?.death?.place_name,
      age: birthDate && deathDate && /\d/.test(age) ? age : '',
      change: prettyTimeDiffTimestamp(row.change, this.appState.i18n.lang),
      tags: row?.extended?.tags ?? [],
    }
  }

  get filterDefinitions() {
    const _ = s => this._(s)
    return [
      textFilter(_, {label: 'Name', rule: 'SearchName'}),
      yearsFilter(_, {label: 'Birth year', rule: 'HasBirth'}),
      yearsFilter(_, {label: 'Death year', rule: 'HasDeath'}),
      propertiesFilter(_, personFilter),
      associationsFilter(_, filterCounts.people),
      tagFilter(_),
      privacyFilter(_, {
        rule: 'PeoplePrivate',
        publicRule: 'PeoplePublic',
      }),
    ]
  }
}

window.customElements.define('grampsjs-view-people', GrampsjsViewPeople)
