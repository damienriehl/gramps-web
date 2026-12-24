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
      _fetchError: {state: true},
      _conflict: {state: true},
      _retryWaiting: {state: true},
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
    this.loading = true
  }

  disconnectedCallback() {
    this._stop()
    this._auth = null
    super.disconnectedCallback()
  }

  connectedCallback() {
    super.connectedCallback()
    this.requestUpdate()
  }

  shouldUpdate(changed) {
    return this.active || changed.get('active') === true
  }

  willUpdate() {
    const auth = this.isConnected && this.active ? this.appState.auth : null
    if (this._auth !== auth || this._session !== auth?.session) {
      this._stop()
      this._auth = auth
      this._session = auth?.session
      this._items = []
      this._fetchError = ''
      this._conflict = null
      this.loading = Boolean(auth)
      this._needsLoad = Boolean(auth)
    }
  }

  updated(changed) {
    super.updated(changed)
    if (this._needsLoad) {
      this._needsLoad = false
      this._load()
    }
  }

  _stop() {
    this._request?.abort()
    this._request = null
    clearTimeout(this._retryTimer)
    this._retryWaiting = false
    this._failures = 0
  }

  async _load(focusError = false) {
    if (this._request || this._retryWaiting || !this.active || !this._auth)
      return
    const request = new AbortController()
    this._request = request
    this.loading = true
    try {
      const {items} = await companionRequest(this._auth, '/me/items', {
        signal: request.signal,
      })
      if (request.signal.aborted) return
      this._items = items
      this._fetchError = ''
      this._failures = 0
    } catch (error) {
      if (!request.signal.aborted) {
        this._fetchError = companionErrorMessage(error, this._.bind(this))
        this._failures += 1
        if (this._failures > 1) {
          this._retryWaiting = true
          this._retryTimer = setTimeout(() => {
            this._retryWaiting = false
          }, 1000 * 2 ** Math.min(this._failures - 2, 6))
        }
        if (focusError) focusCompanionMessage(this, '#load-error')
      }
    } finally {
      if (request === this._request) {
        this._request = null
        this.loading = false
      }
    }
  }

  _updateItem(event) {
    const {item, undoMessage} = event.detail
    this._items = this._items.map(previous =>
      previous.id === item.id ? item : previous
    )
    this._conflict =
      event.type === 'companion:item-conflict' ? {...item, undoMessage} : null
    if (this._conflict) focusCompanionMessage(this, '#item-conflict')
  }

  renderContent() {
    if (!this.active) return ''
    const introduction = this.appState.identity?.introduction
    return html`<section
      class="suggestions"
      aria-label=${this._('My suggestions')}
    >
      ${introduction ? this._renderIntroduction(introduction) : ''}
      ${this._fetchError
        ? html`
            <p id="load-error" role="alert" tabindex="-1">
              ${this._fetchError}
            </p>
            <md-text-button
              ?disabled=${this.loading || this._retryWaiting}
              @click=${() => this._load(true)}
              >${this._('Retry')}</md-text-button
            >
          `
        : this.loading || (!this._items.length && !introduction)
        ? html`<p role="status">
            ${this._(
              this.loading ? 'Loading…' : 'You have no suggestions yet.'
            )}
          </p>`
        : ''}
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
              ${this._conflict.undoMessage ||
              html`${this._('Revision %s', item.revision)} · ${item.current} ·
              ${this._('Review the current value and decide again.')}`}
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
