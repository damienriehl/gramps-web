import {html, css, LitElement} from 'lit'
import {classMap} from 'lit/directives/class-map.js'
import {
  mdiAccountSearch,
  mdiChevronLeft,
  mdiChevronRight,
  mdiFormatListBulleted,
  mdiMapMarkerPath,
  mdiStar,
  mdiStarOutline,
} from '@mdi/js'

import './GrampsjsIcon.js'
import {sharedStyles} from '../SharedStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import {
  GROUP_ALL,
  GROUP_FATHER,
  GROUP_MOTHER,
  GROUP_PERSON,
  SCOPE_ANCESTORS,
  SCOPE_BOTH,
  SCOPE_DESCENDANTS,
} from '../mapRelatives.js'

// The width of the arrow over each end of the row, as in the styles.
const ARROW_WIDTH = 48

const SCOPE_LABELS = [
  [SCOPE_BOTH, 'Both'],
  [SCOPE_ANCESTORS, 'Ancestors'],
  [SCOPE_DESCENDANTS, 'Descendants'],
]

// The row above the map that chooses whose places it shows. Reports a choice
// with map:group-change, and asks for a search with map:pick-person and for the
// list of the shown places with map:list-places.
class GrampsjsMapFamilyFilter extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: block;
          padding: 8px 20px 6px;
          background: var(--md-sys-color-surface);
          border-bottom: 1px solid var(--md-sys-color-outline-variant);
        }

        .controls {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px 20px;
        }

        /* One line, in which the choices scroll and the stories stay */
        .row {
          display: flex;
          align-items: center;
          gap: 12px;
          min-width: 0;
          max-width: 100%;
        }

        .scroller {
          position: relative;
          min-width: 0;
          max-width: calc(100% + 6px);
          /* room for the focus ring, which the scrolling row would cut */
          margin: -3px;
        }

        .groups {
          display: flex;
          gap: 8px;
          overflow-x: auto;
          scrollbar-width: none;
          padding: 3px;
        }

        .groups::-webkit-scrollbar {
          display: none;
        }

        button {
          font-family: inherit;
          font-size: 14px;
          font-weight: 500;
          line-height: 1.2;
          cursor: pointer;
          color: var(--md-sys-color-on-surface);
          background: transparent;
        }

        button:focus-visible {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 1px;
        }

        .group {
          flex: none;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          min-height: 44px;
          max-width: 260px;
          padding: 0 16px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 9999px;
        }

        .group span {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .group:hover,
        .scope:hover {
          background: var(--md-sys-color-surface-container-high);
        }

        .group.selected,
        .scope.selected {
          background: var(--md-sys-color-primary);
          color: var(--md-sys-color-on-primary);
          border-color: var(--md-sys-color-primary);
        }

        /* the way to their own family for a user who is not in the tree */
        .group.suggested {
          border: 2px solid var(--md-sys-color-primary);
          color: var(--md-sys-color-primary);
          font-weight: 700;
        }

        .group.picking {
          box-shadow: 0 0 0 2px var(--md-sys-color-primary);
        }

        button:disabled {
          opacity: 0.5;
          cursor: default;
        }

        .scopes {
          display: inline-flex;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 9999px;
          overflow: hidden;
        }

        .scope {
          min-height: 44px;
          padding: 0 16px;
          border: none;
        }

        .scope + .scope {
          border-left: 1px solid var(--md-sys-color-outline);
        }

        .scope:focus-visible {
          outline-offset: -4px;
          outline-color: currentColor;
        }

        .more {
          position: absolute;
          top: 0;
          bottom: 0;
          width: 48px;
          display: flex;
          align-items: center;
          border: none;
          padding: 0;
        }

        .more.end {
          right: 0;
          justify-content: flex-end;
          background: linear-gradient(
            to right,
            transparent,
            var(--md-sys-color-surface) 45%
          );
        }

        .more.start {
          left: 0;
          background: linear-gradient(
            to left,
            transparent,
            var(--md-sys-color-surface) 45%
          );
        }

        .status {
          display: flex;
          align-items: center;
          gap: 4px 12px;
          min-height: 44px;
          font-size: 13px;
          line-height: 1.35;
          color: var(--md-sys-color-on-surface-variant);
        }

        .status[hidden] {
          display: none;
        }

        .status p {
          margin: 0;
        }

        .status strong {
          font-weight: 600;
          color: var(--md-sys-color-on-surface);
        }

        .list {
          flex: none;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          min-height: 44px;
          padding: 0 8px;
          border: none;
          border-radius: 8px;
          font-size: 13px;
          color: var(--md-sys-color-primary);
        }

        @media (max-width: 599px) {
          :host {
            padding: 8px 12px 2px;
          }

          .controls {
            gap: 8px;
          }

          /* two buttons beside the choices leave no room for their pictures */
          .stories + .tours grampsjs-icon,
          .stories:has(+ .tours) grampsjs-icon {
            display: none;
          }

          /* where the choices would not fit beside them, these take a line */
          .row:has(.tours) {
            flex-wrap: wrap;
          }

          .row:has(.tours) .scroller {
            flex: 1 1 150px;
          }

          .scopes {
            display: flex;
            flex: 1 1 100%;
            /* large text takes a second line */
            flex-wrap: wrap;
            border-radius: 22px;
          }

          .scope {
            flex: 1 1 auto;
            padding: 0 8px;
          }

          .status {
            justify-content: space-between;
            margin-top: 4px;
          }
        }
      `,
    ]
  }

  static get properties() {
    return {
      // {kind, scope} of the choice, or null while none applies
      group: {attribute: false},
      // whether the tree has the user's father and mother
      father: {type: Boolean},
      mother: {type: Boolean},
      // whether the user is linked to a person in the tree
      linked: {type: Boolean},
      ownScope: {type: Boolean},
      // the name of the chosen person
      personName: {type: String},
      picking: {type: Boolean},
      // whether choices other than everyone can be used
      available: {type: Boolean},
      count: {type: String},
      description: {type: String},
      canList: {type: Boolean},
      // whether the tree has stories, and whether the map shows them
      hasStories: {type: Boolean},
      stories: {type: Boolean},
      // whether there are tours to follow
      hasTours: {type: Boolean},
      _moreStart: {state: true},
      _moreEnd: {state: true},
    }
  }

  constructor() {
    super()
    this.group = null
    this.father = false
    this.mother = false
    this.linked = false
    this.personName = ''
    this.picking = false
    this.available = false
    this.count = ''
    this.description = ''
    this.canList = false
    this.hasStories = false
    this.stories = false
    this.hasTours = false
    this._moreStart = false
    this._moreEnd = false
  }

  connectedCallback() {
    super.connectedCallback()
    this._resizeObserver = new ResizeObserver(() => this._updateMore())
    this._resizeObserver.observe(this)
  }

  disconnectedCallback() {
    this._resizeObserver?.disconnect()
    super.disconnectedCallback()
  }

  render() {
    return html`
      <div class="controls">
        <div class="row">
          <div class="scroller">
            <div
              class="groups"
              role="group"
              aria-label="${this._('Whose places to show')}"
              @scroll="${this._updateMore}"
            >
              ${this.father
                ? this._renderGroup(this._("Father's side"), {
                    kind: GROUP_FATHER,
                  })
                : ''}
              ${this.mother
                ? this._renderGroup(this._("Mother's side"), {
                    kind: GROUP_MOTHER,
                  })
                : ''}
              ${!this.ownScope && this.group && this.group.kind !== GROUP_ALL
                ? this._renderGroup(this._('Clear'), {kind: GROUP_ALL})
                : ''}
              ${this._renderPersonButton()}
            </div>
            ${this._moreStart ? this._renderMore('start', mdiChevronLeft) : ''}
            ${this._moreEnd ? this._renderMore('end', mdiChevronRight) : ''}
          </div>
          ${this.hasStories ? this._renderStories() : ''}
          ${this.hasTours ? this._renderTours() : ''}
        </div>
        ${this._renderScopes()}
      </div>
      <div
        class="status"
        ?hidden=${!this.count && !this.description && !this.canList}
      >
        ${this.count || this.description
          ? html`<p role="status">
              ${this.count ? html`<strong>${this.count}</strong>` : ''}
              ${this.description}
            </p>`
          : ''}
        ${this.canList
          ? html`<button
              class="list"
              @click="${() => fireEvent(this, 'map:list-places')}"
            >
              <grampsjs-icon
                path="${mdiFormatListBulleted}"
                color="currentColor"
                height="18"
                width="18"
              ></grampsjs-icon>
              ${this._('List')}
            </button>`
          : ''}
      </div>
    `
  }

  _renderGroup(label, group) {
    const selected = this.group?.kind === group.kind
    return html`
      <button
        class="${classMap({group: true, selected})}"
        aria-pressed="${selected}"
        ?disabled="${!this.available && group.kind !== GROUP_ALL}"
        @click="${() => fireEvent(this, 'map:group-change', group)}"
      >
        <span>${label}</span>
      </button>
    `
  }

  // Shows the chosen person; another click chooses someone else.
  _renderPersonButton() {
    const selected = this.group?.kind === GROUP_PERSON
    const label = this._(
      this.ownScope ? 'Show a person’s family' : 'Choose a person'
    )
    return html`
      <button
        class="${classMap({
          group: true,
          selected,
          picking: this.picking,
          suggested:
            this.available && !this.ownScope && !this.linked && !selected,
        })}"
        aria-pressed="${selected}"
        title="${label}"
        ?disabled="${!this.available}"
        @click="${() => fireEvent(this, 'map:pick-person')}"
      >
        <grampsjs-icon
          path="${mdiAccountSearch}"
          color="currentColor"
          height="20"
          width="20"
          aria-hidden="true"
        ></grampsjs-icon>
        <span>${selected && this.personName ? this.personName : label}</span>
      </button>
    `
  }

  _renderStories() {
    return html`<button
      class="${classMap({group: true, stories: true, selected: this.stories})}"
      aria-pressed="${this.stories}"
      @click="${() => fireEvent(this, 'map:stories-toggle')}"
    >
      <grampsjs-icon
        path="${this.stories ? mdiStar : mdiStarOutline}"
        color="currentColor"
        height="20"
        width="20"
        aria-hidden="true"
      ></grampsjs-icon>
      <span>${this._('Stories')}</span>
    </button>`
  }

  _renderTours() {
    return html`<button
      class="group tours"
      @click="${() => fireEvent(this, 'map:tours-open')}"
    >
      <grampsjs-icon
        path="${mdiMapMarkerPath}"
        color="currentColor"
        height="20"
        width="20"
        aria-hidden="true"
      ></grampsjs-icon>
      <span>${this._('Tours')}</span>
    </button>`
  }

  _renderScopes() {
    if (this.group?.kind !== GROUP_PERSON) return ''
    return html`
      <div
        class="scopes"
        role="group"
        aria-label="${this._('Which relatives to show')}"
      >
        ${SCOPE_LABELS.map(([scope, label]) => {
          const selected = this.group.scope === scope
          return html`<button
            class="${classMap({scope: true, selected})}"
            aria-pressed="${selected}"
            @click="${() =>
              fireEvent(this, 'map:group-change', {...this.group, scope})}"
          >
            ${this._(label)}
          </button>`
        })}
      </div>
    `
  }

  // Keyboard users reach every choice with Tab, which scrolls the row.
  _renderMore(side, path) {
    return html`
      <button
        class="more ${side}"
        tabindex="-1"
        aria-hidden="true"
        @click="${() => this._scroll(side === 'end' ? 1 : -1)}"
      >
        <grampsjs-icon path="${path}" color="currentColor"></grampsjs-icon>
      </button>
    `
  }

  get _row() {
    return this.renderRoot.querySelector('.groups')
  }

  _scroll(direction) {
    const row = this._row
    row.scrollBy({
      left: direction * row.clientWidth * 0.7,
      behavior: 'smooth',
    })
  }

  _updateMore() {
    const row = this._row
    if (!row) return
    this._moreStart = row.scrollLeft > 8
    this._moreEnd = row.scrollLeft + row.clientWidth < row.scrollWidth - 8
  }

  updated(changed) {
    if (
      ['father', 'mother', 'linked', 'group', 'personName', 'appState'].some(
        key => changed.has(key)
      )
    ) {
      this._showSelected()
      this._updateMore()
    }
  }

  // Scrolls only the row, so the page stays where it is.
  _showSelected() {
    const row = this._row
    const button = row.querySelector('.group.selected')
    if (!button) return
    const start = button.offsetLeft - row.offsetLeft
    const end = start + button.offsetWidth
    // The arrows cover both ends of the row.
    if (
      start < row.scrollLeft + ARROW_WIDTH ||
      end > row.scrollLeft + row.clientWidth - ARROW_WIDTH
    ) {
      row.scrollLeft = start - (row.clientWidth - button.offsetWidth) / 2
    }
  }
}

window.customElements.define(
  'grampsjs-map-family-filter',
  GrampsjsMapFamilyFilter
)
