import {LitElement, css, html} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import {companionRequest} from '../companionApi.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import './GrampsjsCompanionClaim.js'

class GrampsjsCompanionClaims extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return css`
      section {
        display: grid;
        gap: 12px;
        margin-block: 16px;
        overflow-wrap: anywhere;
      }

      h3 {
        margin: 0;
      }
    `
  }

  static get properties() {
    return {
      handle: {attribute: false},
      _claims: {state: true},
    }
  }

  constructor() {
    super()
    this._claims = []
    this._request = 0
  }

  willUpdate(changed) {
    if (
      changed.has('handle') ||
      (changed.has('appState') &&
        changed.get('appState')?.auth !== this.appState.auth)
    ) {
      this._claims = []
      this._loadClaims()
    }
  }

  async _loadClaims() {
    const request = ++this._request
    if (!this.handle || !this.appState.auth) return
    try {
      // Only the server can determine close kin from a verified account link
      // and the committed tree. A 403 exposes neither claims nor controls.
      const {claims} = await companionRequest(
        this.appState.auth,
        `/people/${encodeURIComponent(this.handle)}/claims`
      )
      if (request === this._request && this.isConnected) {
        this._claims = claims.filter(claim => claim.state === 'claimed')
      }
    } catch {
      if (request === this._request) this._claims = []
    }
  }

  _claimUpdated({detail: {claim}}) {
    this._claims = this._claims.filter(entry => entry.id !== claim.id)
  }

  render() {
    if (!this._claims.length) return ''
    return html`
      <section aria-labelledby="claims-heading">
        <h3 id="claims-heading">${this._('Open identity claims')}</h3>
        ${repeat(
          this._claims,
          claim => claim.id,
          claim => html`<grampsjs-companion-claim
            .claim=${claim}
            .appState=${this.appState}
            @companion:claim-updated=${this._claimUpdated}
          ></grampsjs-companion-claim>`
        )}
      </section>
    `
  }
}

window.customElements.define(
  'grampsjs-companion-claims',
  GrampsjsCompanionClaims
)
