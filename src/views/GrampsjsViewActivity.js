import {css, html, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import {activityStyles} from '../activity.js'
import {companionRequest} from '../companionApi.js'
import {GrampsjsView} from './GrampsjsView.js'
import '../components/GrampsjsInvitations.js'
import '../components/GrampsjsWhatsNew.js'
import '../components/GrampsjsSiteUse.js'

class GrampsjsViewActivity extends GrampsjsView {
  static get styles() {
    return [
      ...GrampsjsView.styles,
      ...activityStyles,
      css`
        :host {
          max-width: 72rem;
          container-type: inline-size;
        }
        section,
        grampsjs-whats-new,
        grampsjs-site-use {
          margin-top: 32px;
        }
        .waiting {
          display: flex;
          flex-wrap: wrap;
          gap: 4px 24px;
        }
        a {
          gap: 8px;
        }
        strong {
          font-variant-numeric: tabular-nums;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _invitations: {state: true},
      _waiting: {state: true},
      _figures: {state: true},
    }
  }

  willUpdate(changed) {
    const {auth, permissions} = this.appState
    const session = permissions?.canEdit && (auth?.session ?? auth)
    if (session === this._session && !changed.has('active')) return
    this._session = session
    this._invitations = null
    this._waiting = null
    this._figures = null
    if (session) this._load(auth, session)
  }

  async _load(auth, session) {
    const read = path =>
      companionRequest(auth, `/activity/${path}`).catch(() => false)
    const invitations = await read('invitations')
    if (this._session !== session || !this.isConnected) return
    this._invitations = invitations
    const waiting = await read('waiting')
    if (this._session === session) this._waiting = waiting
  }

  async _loadFigures() {
    const session = this._session
    if (!session) return
    const figures = await companionRequest(
      this.appState.auth,
      '/activity/views'
    ).catch(() => null)
    if (this._session === session && figures?.enabled) this._figures = figures
  }

  _renderWaiting() {
    const counts = this._waiting
    if (!counts)
      return html`<p role="alert">
        ${this._(
          "We couldn't load the waiting counts. Reload the page to try again."
        )}
      </p>`
    const links = [
      [counts.sign_ups, 'Sign-ups'],
      [counts.suggestions, 'Suggestions'],
      [counts.reports, 'Reports'],
    ]
    return html`
      <div class="waiting">
        ${links.map(
          ([count, label]) =>
            html`<a href="/review"
              ><strong>${count}</strong> ${this._(label)}</a
            >`
        )}
      </div>
      ${links.every(([count]) => count === 0)
        ? html`<p>${this._('Nothing is waiting for an admin.')}</p>`
        : nothing}
    `
  }

  renderContent() {
    if (!this._session)
      return html`<p>${this._('Only admins can see this page')}</p>`
    const data = this._invitations
    return keyed(
      this._session,
      html`
        ${data === null
          ? html`<p role="status">${this._('Loading…')}</p>`
          : data === false
          ? html`<p role="alert">
              ${this._(
                "We couldn't load invitations. Reload the page to try again."
              )}
            </p>`
          : data.enabled
          ? html`<grampsjs-invitations
              .appState=${this.appState}
              .data=${data}
            ></grampsjs-invitations>`
          : nothing}
        ${this._waiting === null
          ? nothing
          : html`
              <section aria-labelledby="waiting">
                <h2 id="waiting">${this._('Needs an admin')}</h2>
                ${this._renderWaiting()}
              </section>
              <grampsjs-whats-new
                @news:loaded=${this._loadFigures}
                .appState=${this.appState}
              ></grampsjs-whats-new>
            `}
        ${this._figures
          ? html`<grampsjs-site-use
              .appState=${this.appState}
              .data=${this._figures}
            ></grampsjs-site-use>`
          : nothing}
      `
    )
  }
}

customElements.define('grampsjs-view-activity', GrampsjsViewActivity)
