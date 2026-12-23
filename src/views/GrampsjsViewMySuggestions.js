import {css, html} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import '@material/web/button/text-button.js'

import {companionRequest} from '../companionApi.js'
import {introductionRelationships} from '../companionIntroduction.js'
import {
  companionErrorMessage,
  companionKind,
  companionParentProposal,
  companionStyles,
  focusCompanionMessage,
  renderCompanionParentImpact,
  renderCompanionState,
  renderParkNotice,
} from '../companionDisplay.js'
import '../components/GrampsjsCompanionActions.js'
import {GrampsjsView} from './GrampsjsView.js'

const authorActions = ['withdraw', 'add_detail']

class GrampsjsViewMySuggestions extends GrampsjsView {
  static get properties() {
    return {
      _items: {state: true},
      _introduction: {state: true},
      _fetchError: {state: true},
      _conflict: {state: true},
    }
  }

  static get styles() {
    return [
      ...GrampsjsView.styles,
      companionStyles,
      css`
        .suggestions {
          max-width: 50rem;
        }
        article {
          border-bottom: 1px solid var(--companion-border);
          padding-block: 14px;
          overflow-wrap: anywhere;
        }
        h2 {
          margin: 0 0 6px;
          font-size: 1.125rem;
        }
        .notes {
          padding-inline-start: 20px;
        }
        .notes li {
          white-space: pre-wrap;
        }
        [role='alert'] {
          color: var(--md-sys-color-error);
        }
      `,
    ]
  }

  constructor() {
    super()
    this._items = []
    this._fetchError = ''
    this._conflict = null
    this._request = 0
  }

  willUpdate(changed) {
    if (
      this.active &&
      (changed.has('active') ||
        (changed.has('appState') &&
          changed.get('appState')?.auth !== this.appState.auth))
    ) {
      this._items = []
      this._introduction = null
      this._conflict = null
      this._load()
    }
  }

  async _load(focusError = false) {
    const request = ++this._request
    this.loading = true
    this._fetchError = ''
    try {
      const {auth} = this.appState
      const [{items}, {introduction}] = await Promise.all([
        companionRequest(auth, '/me/items'),
        companionRequest(auth, '/me'),
      ])
      if (request === this._request) {
        this._items = items
        this._introduction = introduction
      }
    } catch (error) {
      if (request === this._request) {
        this._fetchError = companionErrorMessage(error, this._.bind(this))
        if (focusError) focusCompanionMessage(this, '#load-error')
      }
    } finally {
      if (request === this._request) this.loading = false
    }
  }

  _updateItem(event) {
    const {item} = event.detail
    this._items = this._items.map(previous =>
      previous.id === item.id ? item : previous
    )
    this._conflict = event.type === 'companion:item-conflict' ? item : null
    if (this._conflict) focusCompanionMessage(this, '#item-conflict')
  }

  renderContent() {
    if (this._fetchError) {
      return html`
        <p id="load-error" role="alert" tabindex="-1">${this._fetchError}</p>
        <md-text-button @click=${() => this._load(true)}
          >${this._('Retry')}</md-text-button
        >
      `
    }
    if (!this._items.length && !this._introduction) {
      return html`<p role="status">
        ${this._(this.loading ? 'Loading…' : 'You have no suggestions yet.')}
      </p>`
    }
    return html`<section
      class="suggestions"
      aria-label=${this._('My suggestions')}
    >
      ${this._introduction ? this._renderIntroduction(this._introduction) : ''}
      ${repeat(
        this._items,
        item => item.id,
        item => this._renderItem(item)
      )}
    </section>`
  }

  _renderIntroduction({relative, relation, state}) {
    return html`<article>
      <h2>
        ${this._(
          introductionRelationships[relation]?.own,
          relative?.name ?? this._('Unknown')
        )}
      </h2>
      ${renderCompanionState({state}, this._.bind(this))}
    </article>`
  }

  _renderItem(item) {
    const translate = this._.bind(this)
    const proposal = companionParentProposal(item, translate)
    return html`
      <article>
        <h2>
          ${item.person.name} ·
          ${proposal || translate(companionKind(item.kind))}
        </h2>
        ${renderCompanionState(item, translate)}
        ${proposal ? '' : html`<p>${item.proposed}</p>`}
        ${renderCompanionParentImpact(item, translate)}
        ${renderParkNotice(item.parked, translate)}
        ${item.notes?.length
          ? html`
              <ul class="notes" aria-label=${this._('Notes')}>
                ${item.notes.map(
                  note =>
                    html`<li><strong>${note.by}</strong> · ${note.text}</li>`
                )}
              </ul>
            `
          : ''}
        ${this._conflict?.id === item.id
          ? html`<p id="item-conflict" role="alert" tabindex="-1">
              ${this._('Revision %s', item.revision)} · ${item.current} ·
              ${this._('Review the current value and decide again.')}
            </p>`
          : ''}
        <grampsjs-companion-actions
          .appState=${this.appState}
          .item=${item}
          .allowed=${authorActions}
          .discussion=${true}
          @companion:item-updated=${this._updateItem}
          @companion:item-conflict=${this._updateItem}
        ></grampsjs-companion-actions>
      </article>
    `
  }
}

customElements.define('grampsjs-view-my-suggestions', GrampsjsViewMySuggestions)
