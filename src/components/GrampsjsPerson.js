import {html, css} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/menu/menu.js'
import '@material/web/menu/menu-item.js'
import '@material/web/chips/chip-set'
import '@material/web/chips/filter-chip'
import {
  mdiAccountPlus,
  mdiFamilyTree,
  mdiDna,
  mdiSearchWeb,
  mdiTimelineOutline,
  mdiMap,
  mdiPencil,
  mdiPlus,
} from '@mdi/js'
import {GrampsjsObject} from './GrampsjsObject.js'
import {buttonColorStyles} from '../SharedStyles.js'
import {
  canShowFamilyPicture,
  canSuggestCompanionChange,
} from '../companionDisplay.js'
import {getEventWords} from '../symbols.js'
import './GrampsjsImg.js'
import './GrampsjsEditGender.js'
import './GrampsjsPersonRelationship.js'
import './GrampsjsFormEditName.js'
import './GrampsjsFormExternalSearch.js'
import {companionFact} from './GrampsjsCompanionOverlays.js'
import './GrampsjsCompanionClaims.js'
import {isFamilySlotItem} from './GrampsjsFamilyPicture.js'
import './GrampsjsAddPhotos.js'
import {renderPersonSuggestion} from './GrampsjsCompanionSuggest.js'
import './GrampsjsContacts.js'
import {fireEvent, objectIconPath, menuSelectionHandler} from '../util.js'
import {personName, personProfileName} from '../personName.js'
import {canOpenPage} from '../routing.js'
import {displayDate} from '../displayDate.js'
import {birthDateNote} from '../birthDates.js'
import {isMainPicture, mainPictureIndex} from '../pictures.js'

export class GrampsjsPerson extends GrampsjsObject {
  static get styles() {
    return [
      super.styles,
      buttonColorStyles,
      css`
        @container (width < 600px) {
          #picture:has(> grampsjs-photo-actions) {
            display: grid;
            justify-items: start;
          }
        }

        .profile-picture-actions {
          position: relative;
        }

        .profile-picture-placeholder {
          width: 200px;
          height: 200px;
          border: 2px dashed var(--mdc-theme-secondary);
          border-radius: 50%;
          background: transparent;
          color: var(--mdc-theme-secondary);
          --md-text-button-container-shape: 50%;
          --grampsjs-button-color: var(--mdc-theme-secondary);
          box-sizing: border-box;
        }

        .profile-picture-content {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          max-width: 150px;
          white-space: normal;
        }

        .profile-picture-placeholder:hover {
          background: var(--md-sys-color-secondary-container);
          --md-text-button-hover-label-text-color: var(
            --md-sys-color-on-secondary-container
          );
        }

        .profile-picture-placeholder:focus-visible {
          outline: 2px solid var(--mdc-theme-secondary);
          outline-offset: 4px;
        }

        p.name-buttons {
          display: flex;
          flex-wrap: wrap;
          gap: 12px;
          margin: 0 0 16px;
        }

        p.name-buttons md-outlined-button {
          --md-outlined-button-container-height: 48px;
        }

        span.event {
          display: inline-block;
        }

        .events-chips {
          margin-bottom: 16px;
        }

        .events-chips md-filter-chip {
          --md-sys-color-secondary-container: var(
            --md-sys-color-surface-variant
          );
          --md-sys-color-on-secondary-container: var(
            --md-sys-color-on-surface-variant
          );
        }

        p.button-list.labeled {
          display: none;
        }

        /* phones: round buttons with a word under each */
        p.button-list.icon-only {
          gap: 16px 8px;
          align-items: flex-start;
          margin-inline-start: -16px;
        }

        .round-button {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 6px;
          width: min-content;
          min-width: 80px;
          padding: 0;
          border: 0;
          background: none;
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 14px;
          line-height: 1.3;
          cursor: pointer;
        }

        .round-button .circle {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 48px;
          height: 48px;
          border-radius: 50%;
          background: var(--grampsjs-tonal-color);
          color: var(--grampsjs-on-tonal-color);
        }

        .round-button:hover .circle {
          background: color-mix(
            in srgb,
            var(--md-sys-color-primary) 24%,
            var(--md-sys-color-surface)
          );
        }

        .round-button:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 4px;
          border-radius: 8px;
        }

        @container (min-width: 600px) {
          p.button-list.labeled {
            display: flex;
          }

          p.button-list.icon-only {
            display: none;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      homePersonDetails: {type: Object},
      timelineData: {type: Array},
      companionItems: {attribute: false},
      kinConfirmation: {type: String},
      companionSaved: {attribute: false},
      halfSiblingFamilies: {attribute: false},
      companionEnabled: {type: Boolean},
      companionUnavailable: {type: Boolean},
      companionRetryDisabled: {type: Boolean},
      _showFamilyEvents: {type: Boolean},
      _showRelatedEvents: {type: Boolean},
    }
  }

  constructor() {
    super()
    this.homePersonDetails = {}
    this._objectsName = 'People'
    this._objectEndpoint = 'people'
    this._objectIcon = objectIconPath.person
    this._showReferences = false
    this.timelineData = []
    this.companionItems = []
    this.companionEnabled = false
    this.companionUnavailable = false
    this._showFamilyEvents = false
    this._showRelatedEvents = false
  }

  _pictureIndex() {
    return mainPictureIndex(
      this.data.media_list,
      this.data.extended?.media,
      this.appState.hiddenPhotos
    )
  }

  renderPicture() {
    if (this.data?.media_list?.length) {
      const picture = super.renderPicture()
      const ref = this.data.media_list[this._pictureIndex()]
      return this.companionEnabled &&
        !this.edit &&
        !this.preview &&
        isMainPicture(ref)
        ? html`${picture}
            <grampsjs-photo-actions
              portraitOnly
              .appState=${this.appState}
              .handle=${ref.ref}
              .person=${this.data.handle}
            ></grampsjs-photo-actions>`
        : picture
    }
    if (!this.edit || this.preview) {
      return html``
    }
    return html`
      <div class="profile-picture-actions">
        <md-text-button
          id="add-profile-picture"
          type="button"
          class="profile-picture-placeholder"
          aria-label="${this._('Add profile picture')}"
          aria-haspopup="menu"
          @click=${this._openProfilePictureMenu}
        >
          <span class="profile-picture-content">
            <grampsjs-icon
              path=${mdiAccountPlus}
              height="48"
              width="48"
              color="currentColor"
            ></grampsjs-icon>
            <span>${this._('Add profile picture')}</span>
          </span>
        </md-text-button>
        <md-menu
          id="profile-picture-menu"
          anchor="add-profile-picture"
          positioning="fixed"
          @close-menu=${menuSelectionHandler(item =>
            this._addProfilePicture(item.dataset.action)
          )}
        >
          <md-menu-item data-action="upload">
            <div slot="headline">${this._('Add a new media object')}</div>
          </md-menu-item>
          <md-menu-item data-action="link">
            <div slot="headline">
              ${this._('Select an existing media object')}
            </div>
          </md-menu-item>
        </md-menu>
      </div>
    `
  }

  _openProfilePictureMenu() {
    const menu = this.renderRoot.querySelector('#profile-picture-menu')
    menu.open = true
  }

  _addProfilePicture(action) {
    if (!this.edit || this.preview) return
    const gallery = this.renderRoot.querySelector('grampsjs-gallery')
    if (action === 'upload') {
      gallery?.openNewMedia()
    } else if (action === 'link') {
      gallery?.openMediaRef()
    }
  }

  renderProfile() {
    return html`
      <h2>
        <grampsjs-edit-gender
          ?edit="${this.edit}"
          gender="${this.data.gender}"
          .appState="${this.appState}"
        ></grampsjs-edit-gender>
        ${this._displayName()}
      </h2>
      ${this.companionEnabled && !this.edit && !this.preview
        ? keyed(
            this.data.handle,
            html`<grampsjs-add-photos
              .appState=${this.appState}
              .person=${this.data.handle}
              .grampsId=${this.data.gramps_id}
              .personName=${personName(this.data, {unnamed: ''})}
            ></grampsjs-add-photos>`
          )
        : ''}
      ${this.edit && !this.preview ? this._renderNameButtons() : ''}
      ${this.companionEnabled && !this.edit && !this.preview
        ? html`<grampsjs-companion-claims
            .appState=${this.appState}
            .handle=${this.data.handle}
          ></grampsjs-companion-claims>`
        : ''}
      ${this._renderCompanionFact('name')} ${this._renderBirth()}
      ${this._renderCompanionFact('birth')} ${this._renderDeath()}
      ${this._renderCompanionFact('death')} ${this._renderRelation()}
      ${this._renderCompanionFact('marriage')}
      ${this._renderCompanionFact('children')}
      ${this.companionUnavailable
        ? html`
            <p role="status">${this._('Suggestions could not be loaded.')}</p>
            <md-text-button
              ?disabled=${this.companionRetryDisabled}
              @click=${() => fireEvent(this, 'companion:retry-items')}
              >${this._('Try again')}</md-text-button
            >
          `
        : ''}
      ${this.companionEnabled &&
      !this.edit &&
      !this.appState.permissions?.canEdit &&
      canSuggestCompanionChange(this.appState)
        ? keyed(
            this.data.handle,
            renderPersonSuggestion(this.appState, this.data)
          )
        : ''}
      ${this.preview ? '' : this._renderButtons()}
      ${this.companionEnabled &&
      !this.edit &&
      !this.preview &&
      this.appState.permissions?.canEdit
        ? html`<grampsjs-contacts
            .appState=${this.appState}
            .handle=${this.data.handle}
          ></grampsjs-contacts>`
        : ''}
    `
  }

  // The names section is far down the page and needs a row to be selected
  // first, so the name can also be edited from the heading.
  _renderNameButtons() {
    return html`
      <p class="name-buttons">
        <md-outlined-button
          id="edit-name"
          class="edit"
          @click="${this._handleEditName}"
        >
          ${this._('Edit name')}
          <grampsjs-icon
            path="${mdiPencil}"
            color="currentColor"
            slot="icon"
          ></grampsjs-icon>
        </md-outlined-button>
        <md-outlined-button
          id="add-married-name"
          class="edit"
          @click="${this._handleAddMarriedName}"
        >
          ${this._('Add married name')}
          <grampsjs-icon
            path="${mdiPlus}"
            color="currentColor"
            slot="icon"
          ></grampsjs-icon>
        </md-outlined-button>
      </p>
    `
  }

  _handleEditName() {
    this.dialogContent = html`
      <grampsjs-form-edit-name
        id="name"
        primary
        .dialogTitle="${this._('Edit name')}"
        .appState="${this.appState}"
        .data="${this.data.primary_name}"
        @object:save="${e =>
          this._handleNameSave(e, 'updateName', {
            index: 0,
            name: e.detail.data,
          })}"
        @object:cancel="${this._handleCancelDialog}"
      ></grampsjs-form-edit-name>
    `
  }

  // The birth name stays the main name; the married name is an alternate one
  _handleAddMarriedName() {
    const name = {
      _class: 'Name',
      type: 'Married Name',
      first_name: this.data.primary_name?.first_name ?? '',
      surname_list: [{_class: 'Surname', surname: '', primary: true}],
    }
    this.dialogContent = html`
      <grampsjs-form-edit-name
        id="name"
        surnameRequired
        .dialogTitle="${this._('Add married name')}"
        .appState="${this.appState}"
        .data="${name}"
        @object:save="${e => {
          this._handleNameSave(e, 'addName', e.detail.data)
          // the heading keeps the birth name: show where the new one goes
          this.renderRoot
            .querySelector('#section-names')
            ?.scrollIntoView({behavior: 'smooth', block: 'start'})
        }}"
        @object:cancel="${this._handleCancelDialog}"
      ></grampsjs-form-edit-name>
    `
  }

  _handleNameSave(e, action, data) {
    fireEvent(this, 'edit:action', {action, data})
    e.preventDefault()
    e.stopPropagation()
    this.dialogContent = ''
  }

  get _showFamilyPicture() {
    return (
      this.companionEnabled &&
      !this.edit &&
      !this.preview &&
      canShowFamilyPicture(this.appState)
    )
  }

  _renderFamilyPicture() {
    return keyed(
      this.data.handle,
      html`<grampsjs-family-picture
        .appState=${this.appState}
        .person=${this.data}
        .items=${this.companionItems}
        .kinConfirmation=${this.kinConfirmation}
        .saved=${this.companionSaved}
        .halfSiblingFamilies=${this.halfSiblingFamilies}
      ></grampsjs-family-picture>`
    )
  }

  _renderCompanionFact(fact) {
    if (!this.companionEnabled || this.edit) return ''
    const items = this.companionItems.filter(
      item =>
        companionFact(item) === fact &&
        !(this._showFamilyPicture && isFamilySlotItem(item, this.data.handle))
    )
    return keyed(
      this.data.handle,
      html`<grampsjs-companion-overlays
        data-fact=${fact}
        .livingBirthday=${this._showFamilyPicture &&
        fact === 'birth' &&
        !this.data.profile?.death?.date}
        .appState=${this.appState}
        .items=${items}
        .kinConfirmation=${this.kinConfirmation}
      ></grampsjs-companion-overlays>`
    )
  }

  _displayName() {
    if (!this.data.profile) {
      return ''
    }
    const surname = this.data.profile.name_surname || '…'
    const suffix = this.data.profile.name_suffix || ''
    const call = this.data?.primary_name?.call
    let given = this.data.profile.name_given || call || '…'
    const callIndex = call && call !== given ? given.search(call) : -1
    given =
      callIndex > -1
        ? html`
            ${given.substring(0, callIndex)}
            <span class="given-name"
              >${given.substring(callIndex, callIndex + call.length)}</span
            >
            ${given.substring(callIndex + call.length)}
          `
        : given
    return html`${given} ${surname} ${suffix}`
  }

  _renderBirth() {
    const obj = this.data?.profile?.birth
    if (obj === undefined || Object.keys(obj).length === 0) {
      return ''
    }
    const {birthSymbol} = getEventWords(this.appState.settings, s => this._(s))
    const note = this.preview ? '' : birthDateNote(this.data, this.appState)
    return html`
      <span class="event">
        <span class="sym">${birthSymbol}</span>
        ${displayDate(obj.date) || ''} ${obj.place ? this._('in') : ''}
        ${obj.place_name || obj.place || ''}
      </span>
      ${note ? html`<small style="display:block">${this._(note)}</small>` : ''}
    `
  }

  _renderDeath() {
    const obj = this.data?.profile?.death
    if (obj === undefined || Object.keys(obj).length === 0) {
      return ''
    }
    const {deathSymbol} = getEventWords(this.appState.settings, s => this._(s))
    return html`
      <span class="event">
        <span class="sym">${deathSymbol}</span>
        ${displayDate(obj.date) || ''} ${obj.place ? this._('in') : ''}
        ${obj.place_name || obj.place || ''}
      </span>
    `
  }

  _renderRelation() {
    const {handle} = this.homePersonDetails
    if (!handle || handle === this.data.handle) {
      // no home person set, or this is their own page
      return ''
    }
    const isYou = handle === this.appState.linkedPerson?.handle
    return html`
      <dl>
        <dt>
          ${this._(
            isYou ? 'Relationship to you' : 'Relationship to home person'
          )}
        </dt>
        <dd>
          <grampsjs-person-relationship
            person1="${this.homePersonDetails.handle}"
            person2="${this.data.handle}"
            .appState="${this.appState}"
          ></grampsjs-person-relationship>
        </dd>
      </dl>
    `
  }

  _getButtons() {
    const hasDna = this.data?.person_ref_list?.some(ref => ref.rel === 'DNA')
    return [
      {
        label: 'Show in tree',
        short: 'Tree',
        path: mdiFamilyTree,
        handler: this._handleTreeButtonClick,
      },
      ...(this.appState.permissions?.canEdit
        ? [
            {
              label: 'Show on timeline',
              short: 'Timeline',
              path: mdiTimelineOutline,
              handler: this._handleTimelineButtonClick,
            },
          ]
        : []),
      ...(canOpenPage(this.appState, 'map')
        ? [
            {
              label: 'Open in map',
              short: 'Map',
              path: mdiMap,
              handler: this._handleMapButtonClick,
            },
          ]
        : []),
      ...(hasDna && canOpenPage(this.appState, 'dna-matches')
        ? [
            {
              label: 'DNA matches',
              path: mdiDna,
              handler: this._handleDnaButtonClick,
            },
          ]
        : []),
      // Its links send the name to other sites: only for people who have died
      ...(this._hasDied()
        ? [
            {
              label: 'Search the web',
              path: mdiSearchWeb,
              handler: this._handleExternalSearchClick,
            },
          ]
        : []),
    ]
  }

  _hasDied() {
    return Object.keys(this.data?.profile?.death ?? {}).length > 0
  }

  _renderButtons() {
    const buttons = this._getButtons()
    return html`
      <p class="button-list labeled">
        ${buttons.map(
          btn => html`
            <md-filled-tonal-button @click="${btn.handler}">
              ${this._(btn.label)}
              <grampsjs-icon
                path="${btn.path}"
                color="currentColor"
                slot="icon"
              ></grampsjs-icon>
            </md-filled-tonal-button>
          `
        )}
      </p>
      <p class="button-list icon-only">
        ${buttons.map(
          btn => html`
            <button type="button" class="round-button" @click="${btn.handler}">
              <span class="circle">
                <grampsjs-icon
                  path="${btn.path}"
                  color="currentColor"
                ></grampsjs-icon>
              </span>
              ${this._(btn.short ?? btn.label)}
            </button>
          `
        )}
      </p>
    `
  }

  // The tree view opens the person in its chart
  _handleTreeButtonClick() {
    fireEvent(this, 'pedigree:person-selected', {grampsId: this.data.gramps_id})
  }

  _handleTimelineButtonClick() {
    window.dispatchEvent(
      new CustomEvent('timeline:person-selected', {
        detail: {object: this.data},
      })
    )
    fireEvent(this, 'nav', {path: 'timeline'})
  }

  _handleMapButtonClick() {
    window.dispatchEvent(
      new CustomEvent('map:person-selected', {
        detail: {person: this.data},
      })
    )
    fireEvent(this, 'nav', {path: 'map'})
  }

  _handleExternalSearchClick() {
    // Helper to extract year from date string (format: "YYYY-MM-DD" or "YYYY")
    const extractYear = dateStr => {
      if (!dateStr) return ''
      const match = dateStr.match(/^\d{4}/)
      return match ? match[0] : ''
    }
    const data = {
      name_given: this.data?.profile?.name_given,
      name_surname: this.data?.profile?.name_surname,
      name_middle: this.data?.profile?.name_given?.split(' ')[1] || '',
      place_name:
        this.data?.profile?.birth?.place_name ||
        this.data?.profile?.birth?.place ||
        this.data?.profile?.death?.place_name ||
        this.data?.profile?.death?.place ||
        '',
      birth_year: extractYear(this.data?.profile?.birth?.date),
      death_year: extractYear(this.data?.profile?.death?.date),
    }
    this.dialogContent = html`
      <div>
        <grampsjs-form-external-search
          @object:cancel=${this._handleCancelDialog}
          .appState="${this.appState}"
          .data=${data}
          .dialogTitle=${this._('Search the web')}
          .hideSaveButton=${true}
        >
        </grampsjs-form-external-search>
      </div>
    `
  }

  _handleCancelDialog() {
    this.dialogContent = ''
  }

  _handleDnaButtonClick() {
    fireEvent(this, 'nav', {path: `dna-matches/${this.data.gramps_id}`})
  }

  _handleFamilyEventsToggle(e) {
    this._showFamilyEvents = e.target.selected
    if (this._showFamilyEvents || this._showRelatedEvents) {
      fireEvent(this, 'person:timeline-needed')
    }
  }

  _handleRelatedEventsToggle(e) {
    this._showRelatedEvents = e.target.selected
    if (this._showFamilyEvents || this._showRelatedEvents) {
      fireEvent(this, 'person:timeline-needed')
    }
  }

  // Build a single combined ordered list from the timeline. Personal events
  // are always included; family/related are gated by their toggle. The
  // timeline API returns events in chronological order, so we preserve that
  // ordering.
  _getCombinedTimelineEvents() {
    const personalHandles = new Set(
      (this.data?.extended?.events || []).map(e => e.handle)
    )
    const familyEventHandles = new Set(
      (this.data?.extended?.families || [])
        .flatMap(f => f.event_ref_list || [])
        .map(er => er.ref)
    )

    // The timeline API returns events in chronological order. Use each
    // event's position in that array as a sort key so we can interleave
    // personal and family/related events correctly.
    const timelineOrder = new Map(
      this.timelineData.map((te, i) => [te.handle, i])
    )
    const timelineAge = new Map(
      this.timelineData.map(te => [te.handle, te.age || ''])
    )

    const entries = []

    // Personal events: always from main data (timeline may omit undated ones).
    for (const [i, event] of (this.data?.extended?.events || []).entries()) {
      const sortKey = timelineOrder.has(event.handle)
        ? timelineOrder.get(event.handle)
        : event.date?.sortval ?? Infinity
      const baseProfile = (this.data?.profile?.events || [])[i] || {}
      entries.push({
        sortKey,
        data: event,
        profile: {...baseProfile, age: timelineAge.get(event.handle) || ''},
      })
    }

    // Family/related events: only from timeline.
    for (const te of this.timelineData) {
      if (personalHandles.has(te.handle)) continue
      if (familyEventHandles.has(te.handle)) {
        if (!this._showFamilyEvents) continue
      } else {
        if (!this._showRelatedEvents) continue
      }
      const isRelated = !familyEventHandles.has(te.handle)
      const personName = isRelated
        ? personProfileName(te.person, {unnamed: ''})
        : ''
      entries.push({
        sortKey: timelineOrder.get(te.handle),
        data: {
          gramps_id: te.gramps_id,
          handle: te.handle,
          type: te.type,
          description: te.description || '',
          media_list: (te.media || []).map(h => ({ref: h})),
        },
        profile: {
          type: this._(te.type),
          date: te.date || '',
          place: te.place?.name || '',
          place_name: te.place?.name || '',
          role: isRelated ? te.person?.relationship || '' : '',
          summary: te.label || te.type || '',
          context: isRelated ? personName : this._('Family'),
          age: te.age || '',
        },
      })
    }

    entries.sort((a, b) => a.sortKey - b.sortKey)

    return {
      data: entries.map(e => e.data),
      profile: entries.map(e => e.profile),
    }
  }

  renderSectionContent(sectionKey) {
    if (sectionKey !== 'events' || this.edit) {
      return super.renderSectionContent(sectionKey)
    }

    const hasFamilies =
      (this.data?.family_list?.length || 0) +
        (this.data?.parent_family_list?.length || 0) >
      0

    const chips = hasFamilies
      ? html`
          <div class="events-chips">
            <md-chip-set>
              <md-filter-chip
                label="${this._('Personal')}"
                selected
                @click="${e => {
                  e.target.selected = true
                }}"
              ></md-filter-chip>
              <md-filter-chip
                label="${this._('Family')}"
                ?selected="${this._showFamilyEvents}"
                @click="${this._handleFamilyEventsToggle}"
              ></md-filter-chip>
              <md-filter-chip
                label="${this._('Relatives')}"
                ?selected="${this._showRelatedEvents}"
                @click="${this._handleRelatedEventsToggle}"
              ></md-filter-chip>
            </md-chip-set>
          </div>
        `
      : ''

    // While neither toggle is active (or timeline not yet loaded), show
    // the normal personal events list with full edit capability.
    if (
      (!this._showFamilyEvents && !this._showRelatedEvents) ||
      !this.timelineData.length
    ) {
      return html`
        ${chips}
        <grampsjs-events
          hasShare
          hasAdd
          hasEdit
          defaultRole="Primary"
          .appState="${this.appState}"
          .data=${this.data?.extended?.events}
          .profile=${this.data?.profile?.events}
          .eventRef=${this.data?.event_ref_list}
          ownerHandle="${this.data?.handle || ''}"
        ></grampsjs-events>
      `
    }

    // Combined chronological view using the timeline endpoint.
    const {data, profile} = this._getCombinedTimelineEvents()
    return html`
      ${chips}
      <grampsjs-events
        .appState="${this.appState}"
        .data=${data}
        .profile=${profile}
      ></grampsjs-events>
    `
  }
}

window.customElements.define('grampsjs-person', GrampsjsPerson)
