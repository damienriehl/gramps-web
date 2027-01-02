import {css, html, nothing} from 'lit'
import {chartLimitMessage, chartTooLarge} from '../chartLimit.js'
import {keyed} from 'lit/directives/keyed.js'
import {map} from 'lit/directives/map.js'
import {repeat} from 'lit/directives/repeat.js'
import {ifDefined} from 'lit/directives/if-defined.js'

import '@material/web/textfield/filled-text-field.js'
import '@material/web/button/filled-button'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'
import '@material/web/dialog/dialog.js'
import '@material/web/fab/fab.js'
import '@material/web/iconbutton/icon-button.js'
import '@material/web/select/filled-select.js'
import '@material/web/select/select-option.js'

import {
  mdiArrowLeft,
  mdiChevronRight,
  mdiCog,
  mdiFamilyTree,
  mdiFitToScreen,
  mdiHomeAccount,
  mdiPencil,
  mdiTargetAccount,
} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {GrampsjsStaleDataMixin} from '../mixins/GrampsjsStaleDataMixin.js'
import '../components/GrampsjsFormSelectObject.js'
import '../components/GrampsjsIcon.js'
import '../components/GrampsjsPillToggle.js'
import '../components/GrampsjsDownloadButton.js'
import '../components/GrampsjsTooltip.js'
import '../components/GrampsjsTreeChartAddPerson.js'
import '../components/GrampsjsSlotForm.js'
import '../components/GrampsjsJustAdded.js'
import {
  chartDataUrl,
  chartDefinitions,
  chartSettingValues,
  clampSettingValue,
} from './treeChartDefinitions.js'
import {fireEvent, isKeyEventInInput} from '../util.js'
import {chartTransitionDuration, formatChartName} from '../charts/util.js'
import {renderPersonAvatar} from '../components/personListUtils.js'
import {CompanionPersonItems} from '../companionPersonItems.js'
import {isGuestIdentity} from '../companionJoin.js'
import {
  canAddAtPlacement,
  canKeepCompanionGrant,
  canShowFamilyPicture,
  companionGrant,
  focusCompanionMessage,
  hasCompanionGrant,
  isAppliedCompanionResult,
  isOpenCompanionState,
  isRecordUnavailable,
  settlesCompanionLink,
} from '../companionDisplay.js'
import {
  hasMissingPartner,
  missingParentSlots,
} from '../charts/layout/treeLayout.js'
import {addedRelative} from '../components/GrampsjsFamilyPicture.js'
import {personName, personProfileName} from '../personName.js'
import '../components/GrampsjsCompanionOverlays.js'
import {iconButtonColorStyles, listAvatarStyles} from '../SharedStyles.js'
import {
  chartFanIconPath,
  hourglassIconPath,
  relationshipGraphIconPath,
} from '../icons.js'
import {
  DEFAULT_TREE_VIEW,
  TREE_VIEWS,
  getTreeViewTabIndex,
  treeViewPath,
} from '../treeDefaults.js'

// Zoom factor of one zoom step, distance of one pan step in pixels, and the
// duration of a zoom or pan in milliseconds
const zoomStep = 1.25
const panStep = 100
const viewportDuration = 300

// Milliseconds a number setting waits after its last change before it is
// saved, so that clicking through the steps of the field fetches the people
// of the chart once
const numberSettingDelay = 600

// Changes of the chart viewport, by name
const viewportActions = {
  zoomIn: (viewport, duration) => viewport.zoomBy(zoomStep, {duration}),
  zoomOut: (viewport, duration) => viewport.zoomBy(1 / zoomStep, {duration}),
  panLeft: (viewport, duration) => viewport.panBy(panStep, 0, {duration}),
  panRight: (viewport, duration) => viewport.panBy(-panStep, 0, {duration}),
  panUp: (viewport, duration) => viewport.panBy(0, panStep, {duration}),
  panDown: (viewport, duration) => viewport.panBy(0, -panStep, {duration}),
  fit: (viewport, duration) => viewport.fit({duration}),
  centre: (viewport, duration) => viewport.centreRoot({duration}),
}

// Viewport actions by key
const viewportKeys = {
  '+': 'zoomIn',
  '=': 'zoomIn',
  '-': 'zoomOut',
  ArrowLeft: 'panLeft',
  ArrowRight: 'panRight',
  ArrowUp: 'panUp',
  ArrowDown: 'panDown',
  0: 'fit',
}

// Elements that handle keys themselves, such as arrow keys in tabs and menus
const keyHandlingElements = ['grampsjs-pill-toggle', 'md-menu', 'md-dialog']

// Shows the charts of the selected person in tabs. Each chart is described by
// its definition in `chartDefinitions`, which gives its settings, the people
// it needs and edit mode. People are fetched again only when the request
// changes, and a response that arrives after a newer request was sent is
// ignored.
//
// The branches of a tree chart can grow by one generation at a time. The
// people of the expanded branches are fetched with the others.
export class GrampsjsViewTree extends GrampsjsStaleDataMixin(GrampsjsView) {
  static get styles() {
    return [
      super.styles,
      iconButtonColorStyles,
      listAvatarStyles,
      css`
        .with-margin {
          margin: 25px 40px;
        }

        #start-from-default {
          margin-top: 12px;
        }

        /* The chart switcher, 40px high like Material 3 segmented buttons,
           and a gap of 20px to the controls bar */
        #tabs {
          height: 60px;
          --grampsjs-pill-toggle-margin: 0;
          --grampsjs-pill-toggle-padding: 9px 16px;
        }

        #controls {
          position: absolute;
          background-color: var(--md-sys-color-surface-container-low);
          border-radius: 16px;
          z-index: 1;
          /* The first icon is centred below the first icon of the switcher */
          padding: 0 10px 0 5px;
          display: flex;
          align-items: center;
          --grampsjs-icon-button-color: var(--grampsjs-body-font-color-60);
          --grampsjs-icon-button-disabled-color: var(
            --grampsjs-body-font-color-10
          );
          --grampsjs-icon-button-disabled-opacity: 1;
        }

        #button-home {
          --md-icon-button-state-layer-height: 44px;
          --md-icon-button-state-layer-width: 44px;
          --grampsjs-icon-button-color: var(--md-sys-color-on-surface);
        }

        #select-home-person {
          --md-filled-tonal-button-container-height: 44px;
          min-inline-size: 44px;
        }

        .tree-viewport {
          display: grid;
          grid-template-rows: auto minmax(180px, 1fr);
          min-block-size: calc(var(--grampsjs-content-height) - 25px);
        }

        .chart-area {
          position: relative;
        }

        .tree-viewport > .chart-area {
          container-type: size;
          --grampsjs-chart-height: 100cqh;
        }

        #chart {
          height: calc(var(--grampsjs-content-height) - 85px);
          margin-left: -40px;
          margin-right: -40px;
          margin-bottom: -25px;
        }

        .tree-viewport #chart {
          height: 100%;
          margin-bottom: 0;
        }

        #family-slots {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-bottom: 12px;
        }

        #family-slots button {
          box-sizing: border-box;
          min-inline-size: 44px;
          min-block-size: 44px;
          max-inline-size: 100%;
          padding: 8px 12px;
          border: 2px dashed var(--md-sys-color-outline);
          border-radius: 8px;
          background: var(--md-sys-color-surface);
          color: var(--md-sys-color-primary);
          font: 600 1rem/1.25 'Inter var', sans-serif;
          overflow-wrap: anywhere;
          scroll-margin-block-start: calc(
            var(--grampsjs-app-bar-height, 64px) + 8px
          );
          cursor: pointer;
        }

        #family-slots button:focus-visible {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        @media (max-width: 768px) {
          #chart {
            margin-left: -20px;
            margin-right: -20px;
          }
        }

        #controls md-icon-button,
        #controls grampsjs-download-button {
          --md-icon-button-icon-size: 26px;
        }

        /* Below the controls bar, in the same colours, with the avatar centred
           below the first button of the bar */
        #selected-person {
          position: absolute;
          top: 60px;
          left: 0;
          z-index: 1;
          display: inline-flex;
          align-items: center;
          gap: 12px;
          max-width: min(360px, 80vw);
          height: 48px;
          padding: 0 8px 0 9px;
          border: none;
          border-radius: 24px;
          background-color: var(--md-sys-color-surface-container-low);
          color: var(--grampsjs-body-font-color);
          font: inherit;
          text-align: left;
          text-decoration: none;
          cursor: pointer;
        }

        /* A phone on its side has no room above the cards, so the person goes
           beside the chart switcher. */
        @media (max-height: 500px) {
          #selected-person {
            top: -58px;
            left: auto;
            right: 0;
            max-width: 32vw;
          }
        }

        #selected-person:hover {
          background-color: var(--md-sys-color-surface-container);
        }

        #selected-person:focus-visible {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        #selected-person .avatar {
          flex: none;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 40px;
        }

        #selected-person .text {
          display: flex;
          flex-direction: column;
          min-width: 0;
          line-height: 1.3;
        }

        #selected-person .name {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 14px;
          font-weight: 500;
        }

        #selected-person .gramps-id {
          font-size: 12px;
          color: var(--grampsjs-text-secondary-color);
        }

        #selected-person .chevron {
          flex: none;
          color: var(--grampsjs-text-secondary-color);
        }

        #controls .divider {
          display: inline-block;
          width: 1px;
          height: 24px;
          margin: 0 8px;
          background-color: var(--grampsjs-body-font-color-10);
        }

        #controls md-input-chip {
          --md-sys-color-outline: var(--grampsjs-body-font-color-30);
          --md-sys-color-primary: var(--grampsjs-body-font-color-40);
          max-width: 240px;
          margin: 0 4px;
        }

        @media (max-width: 599px) {
          #controls md-input-chip {
            max-width: 140px;
          }
        }

        #usage-menu {
          min-width: 13em;
          --md-menu-item-one-line-container-height: 48px;
        }

        #menu-controls md-filled-text-field {
          width: 6em;
        }

        md-fab {
          position: fixed;
          bottom: max(32px, var(--snackbar-room, 0px));
          right: 32px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      grampsId: {type: String},
      _history: {type: Array},
      _currentTabId: {type: Number},
      _data: {type: Array},
      _expanded: {type: Object},
      _editMode: {type: Boolean},
      _chartState: {type: Object},
      _defaultPerson: {state: true},
      _slotDraft: {state: true},
      _slotSave: {state: true},
    }
  }

  constructor() {
    super()
    this.grampsId = ''
    this._companionItems = new CompanionPersonItems(this, (_previous, items) =>
      this._reconcileSlotSave(items)
    )
    this._history = this.grampsId ? [this.grampsId] : []
    this._backTo = undefined
    this._currentTabId = getTreeViewTabIndex(DEFAULT_TREE_VIEW)
    this._appliedTreeDefaultView = null
    this._data = []
    this._dataChart = undefined
    this._dataUrl = ''
    this._dataRequest = null
    // The expanded branches of the shown chart and person, by the handle of
    // the person, with their Gramps ID and the direction of the branch
    this._branches = new Map()
    this._branchesOf = ''
    // The handles of the expanded branches that the fetched people include
    this._expanded = new Set()
    this._selectedPerson = undefined
    this._editMode = false
    this._chartState = {}
    // The timers of number settings waiting to be saved, by setting key
    this._settingTimers = new Map()
    this._boundSelectPerson = this._selectPerson.bind(this)
    this._boundToggleEditMode = this._toggleEditMode.bind(this)
    this._boundDisableEditMode = this._disableEditMode.bind(this)
    this._boundHandleChartKey = this._handleChartKey.bind(this)
  }

  get chart() {
    return TREE_VIEWS[this._currentTabId]
  }

  get definition() {
    return chartDefinitions[this.chart] ?? chartDefinitions.ancestor
  }

  get _usesFamilySlots() {
    return this.definition.familySlots && canShowFamilyPicture(this.appState)
  }

  get _canEditChart() {
    return this.definition.editable && this.appState.permissions?.canEdit
  }

  _currentSlotContext(context) {
    return (
      this.active &&
      this._usesFamilySlots &&
      !this._chartTooLarge &&
      context?.grant === this._grant &&
      canKeepCompanionGrant(this.appState, this._grant) &&
      context?.grampsId === this.grampsId &&
      context?.chart === this.chart
    )
  }

  get settingValues() {
    return chartSettingValues(this.definition, this.appState?.settings)
  }

  get chartState() {
    return this._chartState
  }

  setChartState(changes) {
    this._chartState = {...this._chartState, ...changes}
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('pedigree:person-selected', this._boundSelectPerson)
    window.addEventListener('edit-mode:toggle', this._boundToggleEditMode)
    window.addEventListener('edit-mode:off', this._boundDisableEditMode)
    window.addEventListener('keydown', this._boundHandleChartKey)
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    window.removeEventListener(
      'pedigree:person-selected',
      this._boundSelectPerson
    )
    window.removeEventListener('edit-mode:toggle', this._boundToggleEditMode)
    window.removeEventListener('edit-mode:off', this._boundDisableEditMode)
    window.removeEventListener('keydown', this._boundHandleChartKey)
    this._defaultPersonRequest?.controller.abort()
    this._defaultPersonRequest = null
    this._dataRequest?.abort()
    this._dataUrl = ''
  }

  shouldUpdate(changed) {
    return (
      this.active ||
      changed.get('active') === true ||
      (this._grant &&
        changed.has('appState') &&
        !hasCompanionGrant(this.appState, this._grant))
    )
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    if (this.active) {
      this._readPath()
    }
    if (!hasCompanionGrant(this.appState, this._grant)) {
      const grant = companionGrant(this.appState)
      const initialLink = settlesCompanionLink(this._grant, grant)
      // The first link should not reset the chart or its open editor.
      if (!initialLink) this._chartGrant = grant
      if (initialLink) {
        if (this._slotDraft) this._slotDraft = {...this._slotDraft, grant}
        if (this._slotSave) this._slotSave = {...this._slotSave, grant}
      } else if (this._grant) {
        this._dataRequest?.abort()
        this._defaultPersonRequest?.controller.abort()
        this._defaultPersonRequest = null
        this._dataUrl = ''
        this._history = []
        this._backTo = undefined
        this._branches.clear()
        this.loading = false
        this.error = false
        this._clearChartData()
      }
      this._grant = grant
    }
    if (
      this._slotDraft &&
      (!this._currentSlotContext(this._slotDraft) ||
        !canAddAtPlacement(
          this.appState,
          this._slotDraft.slot.kind,
          this._slotDraft.slot.family
        ))
    )
      this._slotDraft = null
    if (this._slotSave && !this._currentSlotContext(this._slotSave))
      this._slotSave = null
    if (this._editMode && !this._canEditChart) {
      this._disableEditMode()
      fireEvent(this, 'edit-mode:off', {})
    }
    // The history gets each newly shown person. Going back to the previous
    // person removes the last one instead, once that person is shown.
    if (this.grampsId && this.grampsId !== this._history.at(-1)) {
      if (this.grampsId === this._backTo) {
        this._history = this._history.slice(0, -1)
      } else {
        // limit history to 100 people
        this._history = [...this._history, this.grampsId].slice(-100)
      }
      this._backTo = undefined
    }
    // The selected person shown below the chart, who stays until the people
    // of a newly selected person arrive
    const selected = this._data.find(p => p.gramps_id === this.grampsId)
    if (selected || changed.has('_data')) {
      this._selectedPerson = selected
    }
    this._syncCompanionItems()
    this._syncDefaultPerson()
    // People fetched for another chart are not passed to a new chart
    if (this.chart !== this._dataChart) {
      this._dataChart = this.chart
      this._data = []
      this._dataUrl = ''
      this._chartState = {}
    }
    // Expanded branches belong to one chart of one person
    const branchesOf = `${this.chart}:${this.grampsId}`
    if (branchesOf !== this._branchesOf) {
      this._branchesOf = branchesOf
      this._branches = new Map()
      this._expanded = new Set()
    }
  }

  update(changed) {
    super.update(changed)
    // A chart that changed during this update fetches in the next one
    if (this.active && this.chart === this._dataChart) {
      this._fetchIfNeeded()
    }
  }

  updated(changed) {
    super.updated(changed)
    if (this.active) {
      this._completePath()
    }
    if (changed.has('_currentTabId')) {
      fireEvent(this, 'edit-mode:off', {})
    }
    this._focusAddedRelative()
  }

  _syncCompanionItems(refresh = false) {
    const handle =
      this.isConnected &&
      this.active &&
      !isGuestIdentity(this.appState) &&
      canKeepCompanionGrant(this.appState, this._grant) &&
      this._selectedPerson?.gramps_id === this.grampsId
        ? this._selectedPerson.handle
        : ''
    this._companionItems.sync(
      handle,
      handle ? this.appState.auth : null,
      refresh,
      this._grant
    )
  }

  handleUpdateStaleData(resumed) {
    if (this._usesFamilySlots && !resumed) this._syncCompanionItems(true)
    if (this._dataUrl) {
      // The next update has the current route and settings.
      this._dataUrl = ''
      this.requestUpdate()
    }
  }

  // Fetches the people the chart needs when the request differs from the last
  // one, which happens when the selected person, the chart, the language or a
  // setting of the request changes
  _fetchIfNeeded() {
    if (!this.grampsId) {
      return
    }
    const url = chartDataUrl(
      this.definition,
      this.grampsId,
      this.settingValues,
      this.appState?.i18n?.lang,
      [...this._branches.values()],
      this._usesFamilySlots
    )
    if (url !== this._dataUrl) {
      this._dataUrl = url
      this._fetchData(url)
    }
  }

  async _fetchData(url) {
    this._dataRequest?.abort()
    const request = new AbortController()
    this._dataRequest = request
    const grant = companionGrant(this.appState)
    const expanded = new Set(this._branches.keys())
    this.loading = true
    const data = await this.appState.apiGet(url, {signal: request.signal})
    if (
      request.signal.aborted ||
      !canKeepCompanionGrant(this.appState, grant)
    ) {
      return
    }
    this.loading = false
    if (data.error && this.appState.auth?.readingBlock) return
    this._chartTooLarge = chartTooLarge(data)
    if (this._chartTooLarge) {
      this.error = false
      this._data = []
      this._branches.clear()
      this._expanded = new Set()
      return
    }
    if ('data' in data) {
      this.error = false
      this._data = data.data
      this._expanded = expanded
    } else if ('error' in data) {
      if (isRecordUnavailable(data)) this._clearChartData()
      this.error = true
      this._errorMessage = data.error
    }
  }

  _clearChartData() {
    this._data = []
    this._selectedPerson = undefined
    this._chartState = {}
    this._chartTooLarge = false
    this._expanded = new Set()
    this._slotDraft = null
    this._slotSave = null
    this._focusedSave = null
    if (this._editMode) {
      this._disableEditMode()
      fireEvent(this, 'edit-mode:off', {})
    }
  }

  // Shows one more generation in a branch of the chart
  _expandBranch(e) {
    const {handle, direction} = e.detail
    const grampsId = this._data.find(
      person => person.handle === handle
    )?.gramps_id
    if (grampsId && !this._branches.has(handle)) {
      this._branches.set(handle, {grampsId, direction})
      this._fetchIfNeeded()
    }
  }

  renderContent() {
    if (!this.active) return ''
    if (this.grampsId === '') {
      return this._renderNoHomePerson()
    }
    const editable = this._canEditChart
    return html`
      <div class=${this._usesFamilySlots ? 'tree-viewport' : nothing}>
        <div>
          <div id="tabs">${this.renderTabs()}</div>
          ${this._renderFamilySlots()}
        </div>
        <div class="chart-area">
          <div id="controls">${this.renderControls()}</div>
          <div id="chart" @pedigree:expand-branch=${this._expandBranch}>
            ${keyed(this._chartGrant, this.renderChart())}
          </div>
          ${this.renderSelectedPerson()}
        </div>
      </div>
      ${this._renderCompanionItems()} ${this._renderSlotDialog()}
      ${this._renderSlotReceipt()}
      ${editable && this.appState.permissions.canEdit && !this._editMode
        ? this.renderFab()
        : ''}
      ${editable
        ? keyed(
            this._chartGrant,
            html`<grampsjs-tree-chart-add-person
              .appState="${this.appState}"
            ></grampsjs-tree-chart-add-person>`
          )
        : ''}
    `
  }

  _renderCompanionItems() {
    if (
      !this._selectedPerson?.handle ||
      this._selectedPerson.gramps_id !== this.grampsId ||
      isGuestIdentity(this.appState)
    )
      return ''
    return keyed(
      this._grant,
      keyed(
        this._selectedPerson.handle,
        html` ${this._companionItems.error
            ? html`
                <p role="status">
                  ${this._('Suggestions could not be loaded.')}
                </p>
                <md-text-button
                  ?disabled=${this._companionItems.retryDisabled}
                  @click=${() => this._companionItems.retry()}
                  >${this._('Try again')}</md-text-button
                >
              `
            : ''}
          <grampsjs-companion-overlays
            .appState=${this.appState}
            .items=${this._companionItems.items}
            @companion:item-updated=${this._onCompanionItem}
            @companion:item-conflict=${this._onCompanionItem}
          ></grampsjs-companion-overlays>`
      )
    )
  }

  _onCompanionItem(event) {
    if (
      !event.currentTarget.isConnected ||
      !canKeepCompanionGrant(this.appState, this._grant)
    )
      return
    const {item, undoMessage} = event.detail
    this._companionItems.apply(item)
    const saved = this._slotSave
    if (saved?.item.id === item.id) {
      this._slotSave = {
        ...saved,
        item,
        undoMessage,
        applied: ['applied', 'validated'].includes(item.state),
        undone: item.state === 'reversed',
      }
    }
  }

  _parentSlots(person) {
    const saved = this._slotSave
    const waiting = this._companionItems.items
    return missingParentSlots(person).filter(
      slot =>
        !(
          saved?.applied &&
          saved.slot.kind === 'parent' &&
          saved.slot.person === slot.person &&
          saved.slot.role === slot.role &&
          saved.slot.family === slot.family
        ) &&
        !waiting.some(item => {
          const family = item.family ?? item.targets?.family
          return (
            item.kind === 'parent' &&
            item.person?.handle === slot.person &&
            item.parent_role === slot.role &&
            isOpenCompanionState(item.state) &&
            (!family || (family.handle ?? family) === slot.family)
          )
        })
    )
  }

  _reconcileSlotSave(items) {
    const saved = this._slotSave
    if (
      !saved ||
      saved.applied ||
      saved.undone ||
      !this._currentSlotContext(saved)
    )
      return
    const item = items.find(item => item.id === saved.item.id)
    this._slotSave =
      item && isOpenCompanionState(item.state) ? {...saved, item} : null
  }

  _renderFamilySlots() {
    const person = this._data.find(p => p.gramps_id === this.grampsId)
    if (!person || !this._usesFamilySlots || this._chartTooLarge || this.error)
      return nothing
    const name = person.profile?.name_given || personName(person)
    const target = {person: person.handle}
    const slots = this._parentSlots(person).map(slot => ({
      slot,
      label: this._(
        slot.role === 'mother' ? 'Add %s’s mother' : 'Add %s’s father',
        name
      ),
    }))
    if (
      hasMissingPartner(person) &&
      !this._companionItems.items.some(
        item =>
          ['marriage', 'partner'].includes(item.kind) &&
          isOpenCompanionState(item.state)
      )
    )
      slots.push({
        slot: {...target, kind: 'marriage'},
        label: this._('Add a partner for %s', name),
      })
    const couple = person.profile?.families?.find(
      family =>
        family?.handle &&
        family.father?.handle &&
        family.mother?.handle &&
        [family.father.handle, family.mother.handle].includes(person.handle)
    )
    const partner =
      couple?.father.handle === person.handle ? couple.mother : couple?.father
    slots.push({
      slot: {
        ...target,
        kind: 'birth',
        family: couple?.handle,
        ...(couple && {childFamily: couple}),
      },
      label: partner
        ? this._(
            'Add a child of %s and %s',
            name,
            partner.name_given || personProfileName(partner)
          )
        : this._('Add %s’s child', name),
    })
    const available = slots.filter(({slot}) =>
      canAddAtPlacement(this.appState, slot.kind, slot.family)
    )
    if (!available.length) return nothing
    return html`<div
      id="family-slots"
      role="group"
      aria-label=${this._('Add a relative')}
    >
      ${repeat(
        available,
        ({slot}) => slot.role ?? slot.kind,
        ({slot, label}) => html`
          <button
            type="button"
            aria-haspopup="dialog"
            data-kind=${slot.kind}
            @click=${event => this._openSlot(slot, label, event.currentTarget)}
          >
            ${label}
          </button>
        `
      )}
    </div>`
  }

  _openSlot(slot, label, trigger) {
    if (
      !this._usesFamilySlots ||
      !canAddAtPlacement(this.appState, slot.kind, slot.family) ||
      this._slotDraft ||
      this.error ||
      !canKeepCompanionGrant(this.appState, this._grant)
    )
      return
    this._slotDraft = {
      grant: this._grant,
      grampsId: this.grampsId,
      chart: this.chart,
      slot,
      label,
      trigger,
    }
  }

  _slotPerson(person) {
    const family = person.extended?.primary_parent_family
    if (!family?.handle) return person
    const primary = person.profile?.primary_parent_family
    const summary = handle => {
      const record = this._data.find(person => person.handle === handle)
      return {...record?.profile, handle, gramps_id: record?.gramps_id}
    }
    return {
      ...person,
      profile: {
        ...person.profile,
        primary_parent_family: {
          ...primary,
          handle: family.handle,
          father: primary?.father ?? summary(family.father_handle),
          mother: primary?.mother ?? summary(family.mother_handle),
        },
      },
    }
  }

  _renderSlotDialog() {
    const draft = this._slotDraft
    if (!draft) return nothing
    const person = this._data.find(p => p.handle === draft.slot.person)
    if (!person) return nothing
    return html`<md-dialog
      id="tree-slot-dialog"
      aria-label=${draft.label}
      open
      @opened=${event =>
        focusCompanionMessage(
          event.currentTarget.querySelector('grampsjs-slot-form'),
          '#slot-heading'
        )}
      @cancel=${event => {
        // Escape and backdrop clicks must respect the form's pending save.
        if (event.currentTarget.querySelector('grampsjs-slot-form')._busy)
          event.preventDefault()
      }}
      @closed=${this._slotDialogClosed}
    >
      <grampsjs-slot-form
        slot="content"
        .appState=${this.appState}
        .slot=${draft.slot}
        .person=${this._slotPerson(person)}
        @companion:slot-cancelled=${this._closeSlotDialog}
        @companion:slot-saved=${this._slotSaved}
      ></grampsjs-slot-form>
    </md-dialog>`
  }

  _closeSlotDialog() {
    this.renderRoot.querySelector('#tree-slot-dialog')?.close()
  }

  _slotDialogClosed() {
    const draft = this._slotDraft
    this._slotDraft = null
    if (this._currentSlotContext(draft) && draft.trigger.isConnected)
      draft.trigger.focus()
  }

  _slotSaved({detail: {result, body, slot}, currentTarget}) {
    const draft = this._slotDraft
    if (
      !currentTarget.isConnected ||
      !this._currentSlotContext(draft) ||
      slot !== draft.slot
    )
      return
    const item = {
      ...result.item,
      family: body.family ?? result.item.family,
      ...(slot.role && {parent_role: slot.role}),
      ...(result.admin_review && {admin_review: true}),
    }
    const applied = isAppliedCompanionResult(result)
    const previous = this._data.find(person => person.handle === slot.person)
    this._companionItems.apply(item)
    this._slotSave = {...draft, item, applied, body, result, previous}
    this._closeSlotDialog()
  }

  _addedRelative() {
    const saved = this._slotSave
    if (!saved?.applied) return undefined
    const person = this._data.find(
      person => person.handle === saved.slot.person
    )
    if (!person || person === saved.previous) return undefined
    const relative = addedRelative(
      this._slotPerson(person),
      this._slotPerson(saved.previous),
      saved
    )
    if (!relative) return undefined
    const record = this._data.find(person => person.handle === relative.handle)
    return record
      ? {...relative, ...record.profile, gramps_id: record.gramps_id}
      : relative
  }

  _hasAddedCard(relative, slot) {
    const direction = {parent: 'descendant', birth: 'ancestor'}[slot.kind]
    return (
      direction &&
      direction !== this.chart &&
      this._data.some(person => person.handle === relative.handle)
    )
  }

  async _focusAddedRelative() {
    const saved = this._slotSave
    if (
      !saved?.applied ||
      this._slotDraft ||
      this._focusedSave === saved.result
    )
      return
    const relative = this._addedRelative()
    if (!relative) return
    const chart = this.renderRoot.querySelector('grampsjs-tree-chart')
    await chart?.updateComplete
    if (
      saved !== this._slotSave ||
      !this._currentSlotContext(saved) ||
      this._slotDraft ||
      this._focusedSave === saved.result
    )
      return
    this._focusedSave = saved.result
    if (!chart?.focusJustAdded()) {
      const receipt = this.renderRoot.querySelector('grampsjs-just-added')
      if (receipt) focusCompanionMessage(receipt, '#added-relative')
    }
  }

  _renderSlotReceipt() {
    const saved = this._slotSave
    if (!saved || this._slotDraft) return nothing
    const {applied, undone, item, body, slot} = saved
    if (!applied && !undone && !isOpenCompanionState(item.state)) return nothing
    const relative = this._addedRelative()
    const name =
      (relative && personProfileName(relative)) ||
      [body.new_person?.name?.first_name, body.new_person?.name?.surname]
        .filter(Boolean)
        .join(' ')
    const subject = item.person?.name || personName(this._selectedPerson)
    const relationship = {
      birth: 'Child',
      marriage: 'Partner',
      parent: slot.role === 'mother' ? 'Mother' : 'Father',
    }[slot.kind]
    const message = undone
      ? this._('The change was undone.')
      : applied
      ? this._(
          '%s is now %s’s %s.',
          name,
          subject,
          this._(relationship).toLocaleLowerCase()
        )
      : this._(
          item.admin_review || item.state === 'validated-needs-review'
            ? 'Waiting for an admin'
            : 'Waiting for one more relative'
        )
    return html`<grampsjs-just-added
      .appState=${this.appState}
      .saved=${saved}
      .message=${message}
      .name=${name}
      .showRelative=${Boolean(relative && !this._hasAddedCard(relative, slot))}
      href=${ifDefined(
        relative?.gramps_id &&
          `/person/${encodeURIComponent(relative.gramps_id)}`
      )}
      .focusStatus=${!relative || Boolean(saved.undoMessage)}
      @companion:item-updated=${this._onCompanionItem}
      @companion:item-conflict=${this._onCompanionItem}
    ></grampsjs-just-added>`
  }

  _handleTabChange(e) {
    this._navigate(e.detail.value, this.grampsId)
  }

  // A segmented control to switch between the charts
  renderTabs() {
    const options = [
      {
        value: 'ancestor',
        label: this._('Ancestor Tree'),
        icon: mdiFamilyTree,
        rotate: -90,
      },
      {
        value: 'descendant',
        label: this._('Descendant Tree'),
        icon: mdiFamilyTree,
        rotate: 90,
      },
      {
        value: 'hourglass',
        label: this._('Hourglass Graph'),
        icon: hourglassIconPath,
      },
      {
        value: 'relationship',
        label: this._('Relationship Graph'),
        icon: relationshipGraphIconPath,
      },
      {value: 'fan', label: this._('Fan Chart'), icon: chartFanIconPath},
    ]
    return html`
      <grampsjs-pill-toggle
        muted
        icons-only-narrow
        .ariaLabel="${this._('Family Tree')}"
        .options=${options}
        .selected=${this.chart}
        .appState=${this.appState}
        @pill-toggle:change=${this._handleTabChange}
      ></grampsjs-pill-toggle>
    `
  }

  renderChart() {
    if (this._chartTooLarge) {
      return html`<p role="alert">${this._(chartLimitMessage)}</p>`
    }
    if (this.error && !this._data.length) {
      return html`<p role="status">${this._("This page isn't available.")}</p>`
    }
    const {definition} = this
    const chart = keyed(
      this.chart,
      definition.render({
        grampsId: this.grampsId,
        values: this.settingValues,
        data: this._data,
        canEdit: this._editMode && this._canEditChart,
        appState: this.appState,
        state: this._chartState,
        expanded: this._expanded,
        justAdded: this._addedRelative()?.handle,
      })
    )
    if (!this._canEditChart) {
      return chart
    }
    return html`
      <div @add-new-person-relation="${this._handleAddPersonRelation}">
        ${chart}
      </div>
    `
  }

  renderFab() {
    return html`
      <md-fab variant="primary" @click="${this._enableEditMode}">
        <grampsjs-icon
          slot="icon"
          .path="${mdiPencil}"
          color="currentColor"
        ></grampsjs-icon>
      </md-fab>
    `
  }

  renderControls() {
    const homeIsYou =
      this.settings.homePerson &&
      this.settings.homePerson === this.appState.linkedPerson?.gramps_id
    const homeLabel = this._(homeIsYou ? 'You' : 'Main person')
    return html`
      <md-icon-button
        @click=${this._backToHomePerson}
        ?disabled=${this.grampsId === this.settings.homePerson}
        aria-label="${homeLabel}"
        id="button-home"
        ><grampsjs-icon
          path="${mdiHomeAccount}"
          color="currentColor"
        ></grampsjs-icon
      ></md-icon-button>
      <grampsjs-tooltip for="button-home" .appState="${this.appState}"
        >${homeLabel}</grampsjs-tooltip
      >
      <md-icon-button
        @click=${this._prevPerson}
        ?disabled=${this._history.length < 2}
        aria-label="${this._('_Back')}"
        id="btn-back"
        ><grampsjs-icon
          path="${mdiArrowLeft}"
          color="currentColor"
        ></grampsjs-icon
      ></md-icon-button>
      <grampsjs-tooltip for="btn-back" .appState="${this.appState}"
        >${this._('_Back')}</grampsjs-tooltip
      >
      <span class="divider"></span>
      ${this.definition.zoomable ? this.renderViewportControls() : ''}
      ${this.definition.renderControls?.(this) ?? ''}
      <span class="divider"></span>
      ${this.definition.exportable ? this.renderExportControls() : ''}
      <md-icon-button
        id="btn-controls"
        aria-label="${this._('Preferences')}"
        @click=${this._openMenuControls}
        ><grampsjs-icon path="${mdiCog}" color="currentColor"></grampsjs-icon
      ></md-icon-button>
      <grampsjs-tooltip for="btn-controls" .appState="${this.appState}"
        >${this._('Preferences')}</grampsjs-tooltip
      >
      <md-dialog id="menu-controls">
        <div slot="content">
          <table>
            ${repeat(
              this.definition.settings,
              // Each setting has its own input, so that an input does not
              // keep what it showed for another chart's setting
              setting => setting.key,
              setting => html`
                <tr>
                  <td>${this._(setting.label)}</td>
                  <td>${this._renderSettingInput(setting)}</td>
                </tr>
              `
            )}
          </table>
        </div>
        <div slot="actions">
          <md-text-button @click="${this._resetSettings}"
            >${this._('Reset')}</md-text-button
          >
          <md-text-button @click="${this._closeMenuControls}"
            >${this._('Close')}</md-text-button
          >
        </div>
      </md-dialog>
    `
  }

  // The selected person, with the avatar of person lists, their name in the
  // chart's name display format and, for editors, their Gramps ID, as a link
  // to their page
  renderSelectedPerson() {
    const profile = this._selectedPerson?.profile
    if (!profile) {
      return ''
    }
    const name = formatChartName(profile, this.settingValues.nameDisplayFormat)
    return html`
      <a
        id="selected-person"
        href="/${this._selectedPersonPath}"
        aria-label="${this._('Person Details')}: ${name}"
      >
        <span class="avatar">${renderPersonAvatar(this._selectedPerson)}</span>
        <span class="text">
          <span class="name">${name}</span>
          ${this.appState.permissions?.canEdit
            ? html`<span class="gramps-id"
                >${this._selectedPerson.gramps_id}</span
              >`
            : ''}
        </span>
        <grampsjs-icon
          class="chevron"
          path="${mdiChevronRight}"
          color="currentColor"
          height="20"
          width="20"
        ></grampsjs-icon>
      </a>
      <grampsjs-tooltip for="selected-person" .appState="${this.appState}"
        >${this._('Person Details')}</grampsjs-tooltip
      >
    `
  }

  // Buttons for the chart viewport. Zooming uses the mouse wheel, pinching or
  // keys.
  renderViewportControls() {
    const button = (id, action, path, label) => html`
      <md-icon-button
        id=${id}
        aria-label="${this._(label)}"
        @click=${() => this._runViewportAction(action)}
        ><grampsjs-icon path="${path}" color="currentColor"></grampsjs-icon
      ></md-icon-button>
      <grampsjs-tooltip for=${id} .appState="${this.appState}"
        >${this._(label)}</grampsjs-tooltip
      >
    `
    return html`
      ${button(
        'btn-centre',
        'centre',
        mdiTargetAccount,
        'Center on selected person'
      )}
      ${button('btn-fit', 'fit', mdiFitToScreen, 'Fit to window')}
    `
  }

  // Saves the chart as an SVG file named after the selected person and the
  // chart
  renderExportControls() {
    return html`
      <grampsjs-download-button
        filename="${this.grampsId}-${this.chart}.svg"
        mimeType="image/svg+xml"
        .content=${() => this._chartComponent()?.svgDocument() ?? null}
        .appState="${this.appState}"
      ></grampsjs-download-button>
    `
  }

  // The component of the chart
  _chartComponent() {
    return this.renderRoot?.querySelector(
      '#chart grampsjs-tree-chart, #chart grampsjs-relationship-chart, #chart grampsjs-fan-chart'
    )
  }

  // The viewport of the chart, if it has viewport controls
  _chartViewport() {
    if (!this.definition.zoomable) {
      return undefined
    }
    return this._chartComponent()?.viewport
  }

  _runViewportAction(action) {
    const viewport = this._chartViewport()
    if (viewport) {
      viewportActions[action](
        viewport,
        chartTransitionDuration(viewportDuration)
      )
    }
  }

  // Zooms and moves the chart with the keys in `viewportKeys`. Keys with a
  // modifier, keys typed into a field and keys for elements that handle them
  // themselves are left alone.
  _handleChartKey(e) {
    const action = viewportKeys[e.key]
    if (
      !action ||
      !this.active ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      isKeyEventInInput(e) ||
      e
        .composedPath()
        .some(el => keyHandlingElements.includes(el.tagName?.toLowerCase()))
    ) {
      return
    }
    if (!this._chartViewport()) {
      return
    }
    e.preventDefault()
    this._runViewportAction(action)
  }

  _renderSettingInput(setting) {
    const value = this.settingValues[setting.name]
    if (setting.type === 'select') {
      return html`
        <md-filled-select
          id="setting-${setting.name}"
          @change=${e => this._changeSetting(setting, e.target.value)}
        >
          ${map(
            setting.options,
            option => html`<md-select-option
              value="${option.value}"
              ?selected="${option.value === value}"
            >
              <div slot="headline">${this._(option.label)}</div>
            </md-select-option>`
          )}
        </md-filled-select>
      `
    }
    return html`
      <md-filled-text-field
        id="setting-${setting.name}"
        value=${value}
        type="number"
        min=${setting.min ?? nothing}
        @change=${e => this._changeNumberSetting(setting, e.target)}
      ></md-filled-text-field>
    `
  }

  _changeSetting(setting, value) {
    this.appState.updateSettings({[setting.key]: value}, false)
  }

  // Saves the value of a number setting's input, raised to its minimum, once it
  // has not changed for `numberSettingDelay`, and shows the saved value in the
  // input. An empty input is not saved.
  _changeNumberSetting(setting, input) {
    clearTimeout(this._settingTimers.get(setting.key))
    const value = parseInt(input.value, 10)
    if (Number.isNaN(value)) {
      this._settingTimers.delete(setting.key)
      return
    }
    this._settingTimers.set(
      setting.key,
      setTimeout(() => {
        this._settingTimers.delete(setting.key)
        const saved = clampSettingValue(setting, value)
        // The input binding does not update an input whose setting keeps
        // its value
        input.value = String(saved)
        this._changeSetting(setting, saved)
      }, numberSettingDelay)
    )
  }

  _resetSettings() {
    // A number setting waiting to be saved would undo its reset
    for (const timer of this._settingTimers.values()) {
      clearTimeout(timer)
    }
    this._settingTimers.clear()
    // The input of a setting whose saved value is the default would keep
    // showing an unsaved change
    for (const setting of this.definition.settings) {
      const input = this.renderRoot?.querySelector?.(`#setting-${setting.name}`)
      if (setting.type === 'number' && input) {
        input.value = String(setting.default)
      }
    }
    this.appState.updateSettings(
      Object.fromEntries(
        this.definition.settings.map(setting => [setting.key, setting.default])
      ),
      false
    )
  }

  _openMenuControls() {
    this.renderRoot.getElementById('menu-controls').show()
  }

  _closeMenuControls() {
    this.renderRoot.getElementById('menu-controls').close()
  }

  _enableEditMode() {
    if (!this._canEditChart) {
      return
    }
    this._editMode = true
    fireEvent(this, 'edit-mode:on', {
      title: this._('Edit'),
      hideDeleteButton: true,
    })
  }

  _disableEditMode() {
    this._editMode = false
  }

  _toggleEditMode() {
    if (
      !this.active ||
      !this._canEditChart ||
      !this.appState.permissions.canEdit
    ) {
      return
    }
    if (this._editMode) {
      this._disableEditMode()
      fireEvent(this, 'edit-mode:off', {})
    } else {
      this._enableEditMode()
    }
  }

  _handleAddPersonRelation(e) {
    const personData = this._data.find(p => p.handle === e.detail.handle)
    if (!personData) {
      return
    }
    this.renderRoot
      .querySelector('grampsjs-tree-chart-add-person')
      ?.open(personData)
  }

  // Shown whenever no home person is set. An empty tree has nobody to pick, so
  // users who can add people are shown how to start: creating a person or
  // importing. The first person created becomes the home person, which brings
  // the user straight back here with a chart to look at.
  _renderNoHomePerson() {
    // A missing object_counts counts as empty: person creation and import lead
    // somewhere either way, while the picker has nothing to offer an empty
    // tree.
    const hasPeople = this.appState.dbInfo?.object_counts?.people
    if (!hasPeople && this.appState.permissions?.canAdd) {
      return html`
        <div class="with-margin">
          <grampsjs-get-started
            .appState="${this.appState}"
          ></grampsjs-get-started>
        </div>
      `
    }
    if (hasPeople !== 0) {
      return html`
        <div class="with-margin">
          <h2>${this._('Choose someone to start from')}</h2>
          <grampsjs-form-select-object
            @select-object:changed=${this._handleStartingPerson}
            objectType="person"
            .appState=${this.appState}
            label=${this._('Search')}
            primary
          ></grampsjs-form-select-object>
          ${this._defaultPerson?.gramps_id
            ? html`<md-outlined-button
                id="start-from-default"
                @click=${() =>
                  this._navigate(this.chart, this._defaultPerson.gramps_id)}
                >${this._(
                  'Start from %s',
                  personName(this._defaultPerson, {unnamed: this._('Unknown')})
                )}</md-outlined-button
              >`
            : ''}
        </div>
      `
    }
    return html`
      <div class="with-margin">
        <p>
          ${this._('No main person set.')}
          <a href="/">${this._('Home')}</a>
        </p>
      </div>
    `
  }

  async _syncDefaultPerson() {
    const handle =
      this.isConnected && this.active && !this.grampsId
        ? this.appState.dbInfo?.default_person
        : null
    const {auth} = this.appState
    const grant = this._grant
    if (
      handle &&
      this._defaultPersonRequest?.handle === handle &&
      this._defaultPersonRequest.auth === auth &&
      this._defaultPersonRequest.session === auth?.session
    )
      return
    this._defaultPersonRequest?.controller.abort()
    this._defaultPersonRequest = null
    this._defaultPerson = null
    if (!handle) return
    const controller = new AbortController()
    const request = {handle, auth, session: auth?.session, controller}
    this._defaultPersonRequest = request
    try {
      const {data} = await this.appState.apiGet(
        `/api/people/${encodeURIComponent(handle)}?profile=self`,
        {background: true, signal: controller.signal}
      )
      if (
        this._defaultPersonRequest === request &&
        !controller.signal.aborted &&
        canKeepCompanionGrant(this.appState, grant)
      )
        this._defaultPerson = data
    } catch {
      // The search is still available if the default record is unreadable.
    }
  }

  _handleStartingPerson(e) {
    const grampsId = e.detail.objects[0]?.object?.gramps_id
    if (grampsId) {
      this._navigate(this.chart, grampsId)
    }
    e.preventDefault()
    e.stopPropagation()
  }

  // Shows the previous person in the shown chart. The history is shortened
  // when that person arrives from the URL.
  _prevPerson() {
    this._backTo = this._history.at(-2)
    this._navigate(this.chart, this._backTo)
  }

  _backToHomePerson() {
    this._navigate(this.chart, this.settings.homePerson)
  }

  // Shows `grampsId` in `chart` by going to its URL, which adds an entry to
  // the browser history, or with `replace`, replaces the current one
  _navigate(chart, grampsId, replace = false) {
    fireEvent(this, 'nav', {path: treeViewPath(chart, grampsId), replace})
  }

  get _preferredView() {
    return this.settings?.treeDefaultView ?? DEFAULT_TREE_VIEW
  }

  // The chart for a URL without one: the preferred chart at first and when
  // it has changed since, otherwise the shown chart
  get _chartWithoutPath() {
    return this._preferredView === this._appliedTreeDefaultView
      ? this.chart
      : this._preferredView
  }

  // Reads the chart and the person from the URL, /tree/<chart>/<grampsId>. A
  // URL without a chart gets `_chartWithoutPath`, one with an unknown chart
  // the preferred chart. A URL without a person keeps the shown person, at
  // first the home person.
  _readPath() {
    const {pageId, pageId2} = this.appState?.path ?? {}
    let chart = this._chartWithoutPath
    if (TREE_VIEWS.includes(pageId)) {
      chart = pageId
    } else if (pageId) {
      chart = this._preferredView
    }
    this._currentTabId = getTreeViewTabIndex(chart)
    this._appliedTreeDefaultView = this._preferredView
    this.grampsId = pageId2 || this.grampsId || this.settings?.homePerson || ''
  }

  // Replaces a URL that does not name the shown chart and person with one
  // that does
  _completePath() {
    const {pageId = '', pageId2 = ''} = this.appState?.path ?? {}
    if (pageId !== this.chart || pageId2 !== this.grampsId) {
      this._navigate(this.chart, this.grampsId, true)
    }
  }

  get _selectedPersonPath() {
    return `person/${this._selectedPerson?.gramps_id ?? this.grampsId}`
  }

  // Shows a person selected in a chart or elsewhere, such as on a person's
  // page, in the chart that is shown or that a URL without a chart would get
  _selectPerson(event) {
    const chart = this.active ? this.chart : this._chartWithoutPath
    this._navigate(chart, event.detail.grampsId)
  }
}

window.customElements.define('grampsjs-view-tree', GrampsjsViewTree)
