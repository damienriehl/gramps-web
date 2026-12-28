import {css, html, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import {activityStyles} from '../activity.js'
import {fetchPages} from '../paging.js'
import {companionRequest} from '../companionApi.js'
import {GrampsjsView} from './GrampsjsView.js'
import '../components/GrampsjsInvitations.js'
import '../components/GrampsjsWhatsNew.js'
import '../components/GrampsjsSiteUse.js'
import '../components/GrampsjsPausedAccounts.js'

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
      _accounts: {state: true},
      _reading: {state: true},
      _admins: {state: true},
    }
  }

  willUpdate(changed) {
    const {auth, permissions} = this.appState
    const account =
      permissions?.canEdit &&
      JSON.stringify([auth?.claims?.sub, auth?.claims?.tree])
    if (account !== this._account) {
      this._account = account
      this._drafts = new Map()
    }
    const session = permissions?.canEdit && (auth?.session ?? auth)
    if (session === this._session && !changed.has('active')) return
    this._session = session
    this._invitations = null
    this._waiting = null
    this._figures = null
    this._accounts = null
    this._reading = 'loading'
    this._admins = {}
    if (session) this._load(auth, session)
  }

  async _load(auth, session) {
    const read = path =>
      companionRequest(auth, `/activity/${path}`).catch(() => false)
    const invitations = await read('invitations')
    if (this._session !== session || !this.isConnected) return
    this._invitations = invitations
    const waiting = await read('waiting')
    if (this._session !== session || !this.isConnected) return
    this._waiting = waiting
    this._loadReading()
  }

  async _loadReading() {
    const {auth, apiGet} = this.appState
    const session = this._session
    this._reading = 'loading'
    const report = await companionRequest(auth, '/activity/reading').catch(
      () => null
    )
    if (session !== this._session) return
    this._accounts =
      report?.mode && report.mode !== 'off' && Array.isArray(report.accounts)
        ? report.accounts
        : null
    this._reading =
      report?.mode === 'off' ? 'off' : this._accounts ? 'loaded' : 'failed'
    if (this._accounts?.some(row => row.decision))
      this._loadAdmins(apiGet, session)
  }

  async _loadAdmins(apiGet, session) {
    const {data} = await fetchPages(apiGet, '/api/users/', {
      background: true,
    }).catch(() => ({}))
    if (session === this._session && Array.isArray(data)) {
      this._admins = Object.fromEntries(
        data.map(user => [user.user_id, user.full_name || user.name])
      )
    }
  }

  _decided({detail: {accounts}}) {
    this._accounts = accounts
    if (accounts.some(row => row.decision && !this._admins[row.decision.by])) {
      this._loadAdmins(this.appState.apiGet, this._session)
    }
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
      ${['loaded', 'off'].includes(this._reading) &&
      links.every(([count]) => count === 0) &&
      !this._accounts?.some(
        row => row.state === 'paused' && !row.decision?.pending
      )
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
              .drafts=${this._drafts}
            ></grampsjs-invitations>`
          : nothing}
        ${this._waiting === null
          ? nothing
          : html`
              <section aria-labelledby="waiting">
                <h2 id="waiting">${this._('Needs an admin')}</h2>
                ${this._reading === 'loading'
                  ? html`<p role="status">${this._('Loading…')}</p>`
                  : this._reading === 'failed'
                  ? html`<p role="alert">
                      ${this._("We couldn't load paused accounts.")}
                      <button type="button" @click=${this._loadReading}>
                        ${this._('Try again')}
                      </button>
                    </p>`
                  : nothing}
                ${this._accounts?.length
                  ? html`<grampsjs-paused-accounts
                      .appState=${this.appState}
                      .accounts=${this._accounts}
                      .admins=${this._admins}
                      @reading:decided=${this._decided}
                      @reading:refresh=${this._loadReading}
                    ></grampsjs-paused-accounts>`
                  : nothing}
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
