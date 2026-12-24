/*
The home page of a Guest: a welcome, a search for people, and the ancestors
that the server offers as starting points
*/

import {LitElement, css, html, nothing} from 'lit'
import '@material/web/button/filled-tonal-button.js'

import {companionRequest} from '../companionApi.js'
import {guestAnchors, joinAccountKey} from '../companionJoin.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from '../SharedStyles.js'
import {fireEvent} from '../util.js'
import './GrampsjsSearchBox.js'

class GrampsjsGuestHome extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      _anchors: {state: true},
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
  }

  willUpdate() {
    const {auth, path} = this.appState
    const account = joinAccountKey(auth)
    if (path?.page !== 'home' || account === this._account) return
    // The app names the home page until it has read the address.
    if (window.location.pathname !== '/') return
    this._account = account
    this._anchors = []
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
              <ul aria-labelledby="ancestors">
                ${this._anchors.map(
                  ({name, grampsId}) => html`<li>
                    ${grampsId
                      ? html`<md-filled-tonal-button href="/person/${grampsId}"
                          >${name}</md-filled-tonal-button
                        >`
                      : html`<md-filled-tonal-button
                          @click=${() => this._find(name)}
                          >${name}</md-filled-tonal-button
                        >`}
                  </li>`
                )}
              </ul>
            `
          : nothing}
      </div>
    `
  }

  _find(query) {
    fireEvent(this, 'nav', {path: 'search'})
    fireEvent(window, 'search:query', {query, types: ['person']})
  }
}

customElements.define('grampsjs-guest-home', GrampsjsGuestHome)
