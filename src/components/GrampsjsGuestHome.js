/*
The home page of a Guest: a welcome, a search for people, and the ancestors
that the server offers as starting points
*/

import {LitElement, css, html, nothing} from 'lit'
import {mdiChevronDown, mdiChevronUp} from '@mdi/js'
import '@material/web/button/filled-tonal-button.js'

import {companionRequest} from '../companionApi.js'
import {
  anchorsBySide,
  branchAnswers,
  branchQuestion,
  guestAnchors,
  joinAccountKey,
  rememberStart,
} from '../companionJoin.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from '../SharedStyles.js'
import {fireEvent} from '../util.js'
import './GrampsjsIcon.js'
import './GrampsjsSearchBox.js'

class GrampsjsGuestHome extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      _anchors: {state: true},
      _open: {state: true},
    }
  }

  static get styles() {
    return [
      sharedStyles,
      css`
        .welcome {
          max-width: 36rem;
          margin: 24px 0;
        }

        h2 {
          margin-block: 0 8px;
        }

        h3 {
          margin-block: 32px 12px;
        }

        p {
          margin-block: 0 20px;
          line-height: 1.5;
        }

        ul {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin: 0;
          padding: 0;
          list-style: none;
        }

        h4 {
          margin-block: 20px 8px;
          font-size: 1rem;
          font-weight: 500;
          color: var(--md-sys-color-on-surface-variant);
        }

        .children {
          box-sizing: border-box;
          margin-block-start: 16px;
          border-inline-start: 4px solid var(--md-sys-color-primary);
          padding: 4px 0 4px 16px;
          scroll-margin-block: 24px;
        }

        .children h4 {
          margin-block-start: 0;
          color: var(--md-sys-color-on-surface);
        }

        md-filled-tonal-button[aria-expanded='true'] {
          --md-filled-tonal-button-container-color: var(
            --md-sys-color-primary-container
          );
        }

        md-filled-tonal-button {
          --md-filled-tonal-button-container-height: 44px;
          max-width: 100%;
        }
      `,
    ]
  }

  constructor() {
    super()
    this._anchors = []
    this._open = ''
  }

  willUpdate() {
    const {auth, path} = this.appState
    const account = joinAccountKey(auth)
    if (path?.page !== 'home' || account === this._account) return
    // The app names the home page until it has read the address.
    if (window.location.pathname !== '/') return
    this._account = account
    this._anchors = []
    this._open = ''
    this._loadAnchors(auth, account)
  }

  // The search works without them, so a failure stays silent. The next visit
  // to the page tries again.
  async _loadAnchors(auth, account) {
    try {
      const data = await companionRequest(auth, '/me/identity/anchors')
      if (account === this._account) this._anchors = guestAnchors(data)
    } catch {
      if (account === this._account) this._account = undefined
    }
  }

  render() {
    return html`
      <div class="welcome">
        <h2>${this._('Welcome to the family tree')}</h2>
        <p>${this._('Search for a relative by name.')}</p>
        <grampsjs-search-box
          people
          .appState=${this.appState}
        ></grampsjs-search-box>
        ${this._anchors.length
          ? html`
              <h3 id="ancestors">${this._('Or start with an ancestor')}</h3>
              ${anchorsBySide(this._anchors).map(group =>
                this._renderSide(group)
              )}
            `
          : nothing}
      </div>
    `
  }

  // The children follow the side of the ancestor who was tapped.
  _renderSide({side, named, anchors}) {
    const open = anchors.find(({id}) => id === this._open)
    return html`
      ${side ? html`<h4>${named ? side : this._(side)}</h4>` : nothing}
      <ul aria-label=${this._('Ancestors')}>
        ${anchors.map(
          anchor =>
            html`<li>
              ${anchor.branches.length
                ? this._renderCouple(anchor)
                : this._renderLink(anchor, {choice: anchor.id})}
            </li>`
        )}
      </ul>
      ${open ? this._renderChildren(open) : nothing}
    `
  }

  _renderCouple({id, name}) {
    const open = this._open === id
    return html`<md-filled-tonal-button
      trailing-icon
      aria-expanded=${open}
      @click=${() => this._toggle(id)}
      >${name}<grampsjs-icon
        slot="icon"
        path=${open ? mdiChevronUp : mdiChevronDown}
        color="currentColor"
      ></grampsjs-icon
    ></md-filled-tonal-button>`
  }

  _renderChildren(anchor) {
    return html`<div class="children">
      <h4 id="branches">${this._(branchQuestion)}</h4>
      <ul aria-labelledby="branches">
        ${anchor.branches.map(
          branch =>
            html`<li>
              ${this._renderLink(branch, {
                choice: anchor.id,
                branch: branch.id,
              })}
            </li>`
        )}
        ${Object.entries(branchAnswers).map(
          ([branch, label]) =>
            html`<li>
              ${this._renderLink(
                {...anchor, name: this._(label)},
                {choice: anchor.id, branch},
                anchor.name
              )}
            </li>`
        )}
      </ul>
    </div>`
  }

  // Opens a person's page, and keeps the pick for the form.
  _renderLink({name, grampsId}, start, query = name) {
    const keep = () => rememberStart(this.appState.auth, start)
    return grampsId
      ? html`<md-filled-tonal-button href="/person/${grampsId}" @click=${keep}
          >${name}</md-filled-tonal-button
        >`
      : html`<md-filled-tonal-button
          @click=${() => {
            keep()
            this._find(query)
          }}
          >${name}</md-filled-tonal-button
        >`
  }

  async _toggle(id) {
    this._open = this._open === id ? '' : id
    await this.updateComplete
    this.renderRoot
      .querySelector('.children')
      ?.scrollIntoView({block: 'nearest'})
  }

  _find(query) {
    fireEvent(this, 'nav', {path: 'search'})
    fireEvent(window, 'search:query', {query, types: ['person']})
  }
}

customElements.define('grampsjs-guest-home', GrampsjsGuestHome)
