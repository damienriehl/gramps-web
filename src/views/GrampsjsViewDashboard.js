import {html, css, nothing} from 'lit'
import {cache} from 'lit/directives/cache.js'
import {keyed} from 'lit/directives/keyed.js'
import {html as staticHtml, unsafeStatic} from 'lit/static-html.js'

import '@material/web/button/text-button'
import '@material/web/button/filled-tonal-button.js'

import {GrampsjsView} from './GrampsjsView.js'
import './GrampsjsViewRecentlyChanged.js'
import './GrampsjsViewRecentBlogPosts.js'
import './GrampsjsViewAnniversaries.js'
import '../components/GrampsjsHomePerson.js'
import '../components/GrampsjsStatistics.js'
import '../components/GrampsjsConnectedNote.js'
import '../components/GrampsjsImg.js'
import '../components/GrampsjsGetStarted.js'
import '../components/GrampsjsGuestHome.js'
import '../components/GrampsjsPolicyNotice.js'
import {FIRST_NEWS_PAGE} from '../components/GrampsjsMemberHome.js'
import {clearPersonalHome} from '../components/GrampsjsPersonalHome.js'
import '../components/GrampsjsRecordButton.js'
import {PERSONAL_HOME} from '../personalHome.js'
import {
  TREE_CONFIG_HOME_PAGE_NOTE,
  TREE_CONFIG_HOME_PAGE_IMAGE,
  getTreeName,
} from '../api.js'
import {isGuestIdentity} from '../companionJoin.js'
import {treeIsEmpty} from '../util.js'
import {getCards} from '../plugins/registry.js'
import {incompleteListMessage, listReader} from '../paging.js'

export class GrampsjsViewDashboard extends GrampsjsView {
  static get properties() {
    return {
      dbInfo: {type: Object},
      homePersonDetails: {type: Object},
      homePersonMissing: {type: Boolean},
      homePersonGrampsId: {type: String},
    }
  }

  constructor() {
    super()
    this.dbInfo = {}
    this.homePersonDetails = {}
    this.homePersonMissing = false
    this.homePersonGrampsId = ''
    this._visit = 0
    this._homeRevision = 0
    this._homeReads = 0
    this._homeApiGet = this._getHomeData.bind(this)
    this._handlePluginsChanged = () => this.requestUpdate()
    this._markHomeStale = () => {
      if (!this.active || this._homeCheck) this._homeStale = true
    }
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('plugins:changed', this._handlePluginsChanged)
    window.addEventListener('db:changed', this._markHomeStale)
    window.addEventListener('history:changed', this._markHomeStale)
    window.addEventListener('photos:visibility', this._markHomeStale)
  }

  disconnectedCallback() {
    window.removeEventListener('plugins:changed', this._handlePluginsChanged)
    window.removeEventListener('db:changed', this._markHomeStale)
    window.removeEventListener('history:changed', this._markHomeStale)
    window.removeEventListener('photos:visibility', this._markHomeStale)
    super.disconnectedCallback()
  }

  // The registry only accepts valid custom element names, so the tag is
  // safe to put into the template
  _renderPluginCards() {
    return getCards().map(card => {
      const tag = unsafeStatic(card.tag)
      return staticHtml`
        <div>
          <${tag} .appState="${this.appState}"></${tag}>
        </div>
      `
    })
  }

  static get styles() {
    return [
      super.styles,
      css`
        .guest {
          max-width: 36rem;
        }
        /* the column count follows the width beside the navigation */
        .dashboard-container {
          container-type: inline-size;
        }

        .dashboard {
          max-width: 1200px;
        }

        /* two columns: the first column on the start side, the second and
           third stacked on the end side. The first column spans both rows,
           and the 1fr row lets the third column follow the second directly */
        .columns {
          margin-top: 24px;
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          grid-template-rows: auto 1fr;
          column-gap: 24px;
          align-items: start;
        }

        .column {
          overflow-x: hidden;
        }

        .column.first {
          grid-column: 1;
          grid-row: 1 / span 2;
        }

        .column.second {
          grid-column: 2;
          grid-row: 1;
        }

        .column.third {
          grid-column: 2;
          grid-row: 2;
        }

        /* three columns, each at most 560px wide */
        @container (min-width: 1500px) {
          .dashboard {
            max-width: calc(3 * 560px + 2 * 24px);
          }

          .columns {
            grid-template-columns: repeat(3, minmax(0, 1fr));
            grid-template-rows: auto;
          }

          .column.first,
          .column.second,
          .column.third {
            grid-column: auto;
            grid-row: auto;
          }
        }

        /* one column once two would be narrower than 360px each */
        @container (max-width: 743px) {
          .columns {
            grid-template-columns: minmax(0, 1fr);
            grid-template-rows: auto;
          }

          .column.first,
          .column.second,
          .column.third {
            grid-column: auto;
            grid-row: auto;
          }
        }

        /* each block on a panel in the light primary tint */
        .column > div {
          margin-bottom: 24px;
          /* lists bring their own 16px inset, which the title and other
             content match, so all start 24px from the panel's edge */
          padding: 20px 8px 12px 8px;
          border-radius: 12px;
          background-color: var(--grampsjs-panel-color);
          --grampsjs-h3-margin-top: 0;
          --grampsjs-h3-margin-bottom: 12px;
          --grampsjs-block-inset: 16px;
          /* panel titles: smaller than the page's section headings */
          --grampsjs-h3-font-size: 16px;
          /* lists inside show the panel through */
          --md-list-container-color: transparent;
          --md-list-item-container-color: transparent;
        }

        /* a block that failed to load or has nothing to say renders nothing; so
           does its panel */
        .column > div:has(> [error]),
        .column > div:has(> [empty]) {
          display: none;
        }

        .buttons {
          display: flex;
          gap: 1em;
          flex-wrap: wrap;
          margin: 1em 16px 0 16px;
        }

        /* the way to the stories, and the button that records one */
        .tell {
          display: flex;
          flex-wrap: wrap;
          gap: 12px 8px;
          margin-block: 20px;
        }

        .tell a {
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          min-height: 56px;
          padding: 10px 24px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 28px;
          color: var(--md-sys-color-on-surface);
          font-size: 1.125rem;
          font-weight: var(--grampsjs-font-weight-medium);
          line-height: 1.25;
          text-decoration: none;
        }

        .tell a:hover {
          background: var(--grampsjs-body-font-color-5);
        }

        .tell a:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 3px;
        }

        /* the welcome image the owner set, with the welcome note beside it */
        .welcome {
          display: grid;
          grid-template-columns: auto minmax(0, 70ch);
          grid-template-areas: 'image note';
          column-gap: 24px;
          align-items: start;
          /* auto columns would stretch to fill the width */
          justify-content: start;
          margin: 10px 0 32px 0;
        }

        .welcome.no-image {
          grid-template-columns: minmax(0, 70ch);
          grid-template-areas: 'note';
        }

        .welcome-image {
          grid-area: image;
          max-width: 100%;
        }

        /* the negative margins cancel the outer paragraphs' margins */
        .welcome-note {
          grid-area: note;
          margin: -1.2em 0;
        }

        /* narrow screens: the image first */
        @media screen and (max-width: 600px) {
          .welcome,
          .welcome.no-image {
            grid-template-columns: minmax(0, 1fr);
            grid-template-areas:
              'image'
              'note';
            grid-template-rows: auto;
            row-gap: 16px;
          }
        }
      `,
    ]
  }

  // The welcome image and note an owner can set for the home page
  _renderWelcome() {
    const noteHandle =
      this.appState.treeConfig?.[TREE_CONFIG_HOME_PAGE_NOTE] ?? ''
    const imageHandle =
      this.appState.treeConfig?.[TREE_CONFIG_HOME_PAGE_IMAGE] ?? ''
    if (!noteHandle && !imageHandle) {
      return ''
    }
    return html`
      <div slot="welcome" class="welcome ${imageHandle ? '' : 'no-image'}">
        ${imageHandle
          ? html`<div class="welcome-image">
              <grampsjs-img
                handle="${imageHandle}"
                size="300"
                displayHeight="180"
                radius="12"
              ></grampsjs-img>
            </div>`
          : ''}
        ${noteHandle
          ? html`<div class="welcome-note">
              <grampsjs-connected-note
                handle="${noteHandle}"
                .framed="${false}"
                .appState="${this._homeState}"
              ></grampsjs-connected-note>
            </div>`
          : ''}
      </div>
    `
  }

  // True while the tree holds no objects of any kind, so the dashboard can drop
  // the panels that would render as a row of blanks.
  get _treeIsEmpty() {
    return treeIsEmpty(this.appState.dbInfo)
  }

  // Onboarding guidance that advances with the tree: create the first person,
  // then connect people into families. It ends once families exist.
  _renderGetStarted() {
    const counts = this.appState.dbInfo?.object_counts
    if (!counts || !this.appState.permissions.canAdd) {
      return ''
    }
    if (counts.people === 0) {
      return html`
        <div>
          <h3>${this._('Get started')}</h3>
          <grampsjs-get-started
            .appState="${this._homeState}"
          ></grampsjs-get-started>
        </div>
      `
    }
    // adding a family links existing people, which needs edit permission
    if (!counts.families && this.appState.permissions.canEdit) {
      return this._renderGetStartedCard(
        this._('Connect the people in your tree by adding a family.'),
        html`<md-filled-tonal-button href="/new_family"
          >${this._('New Family')}</md-filled-tonal-button
        >`
      )
    }
    return ''
  }

  _renderGetStartedCard(text, buttons) {
    return html`
      <div>
        <h3>${this._('Get started')}</h3>
        <p>${text}</p>
        <div class="buttons">${buttons}</div>
      </div>
    `
  }

  shouldUpdate(changed) {
    return this.active || changed.has('active')
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    if (!this.active) {
      if (this._homeReads) this._homeStale = true
      this._homeCheck = null
      return
    }
    const {auth} = this.appState
    const session = auth?.session ?? auth
    const guest = isGuestIdentity(this.appState)
    const readerChanged =
      this._visit &&
      (this._homeSession !== session || this._homeGuest !== guest)
    this._homeSession = session
    this._homeGuest = guest
    if (this._homeAppState !== this.appState) {
      this._homeAppState = this.appState
      this._homeState = {
        ...this.appState,
        apiGet: listReader(this._homeApiGet, auth),
      }
    }
    if (readerChanged) {
      this._homeCheck = null
      this._discardHome()
    }
    if (changed.has('active')) {
      this._visit += 1
      if (this._visit === 1) this._homeStale = false
      else if (!readerChanged) {
        if (guest || this._homeStale || !this._newsEtag) this._discardHome()
        else this._checkHome()
      }
    }
  }

  _discardHome() {
    this._homeRevision += 1
    this._homeStale = false
    this._newsEtag = null
    this._firstNews = null
    clearPersonalHome()
  }

  async _checkHome() {
    const check = {}
    this._homeCheck = check
    let result
    try {
      result = await this.appState.apiGet(FIRST_NEWS_PAGE, {
        background: true,
        etag: this._newsEtag,
      })
    } catch {
      // Let a fresh set of panels handle unavailable data as on first opening.
    }
    if (this._homeCheck !== check || !this.active) return
    if (!result?.notModified || this._homeStale) {
      const changed = this._homeStale
      this._discardHome()
      // The server already sent page one. Use it for the new feed.
      if (!changed && result?.data) this._firstNews = result
    }
    this._homeCheck = null
    this.requestUpdate()
  }

  async _getHomeData(url, options) {
    const inactive = {error: incompleteListMessage}
    if (!this.active || !this.isConnected || this._homeCheck) return inactive
    const revision = this._homeRevision
    this._homeReads += 1
    try {
      const result =
        (url === FIRST_NEWS_PAGE && this._firstNews) ||
        (await this.appState.apiGet(url, options))
      if (!this.active || revision !== this._homeRevision) return inactive
      if (url === FIRST_NEWS_PAGE) {
        this._firstNews = null
        this._newsEtag = result.etag
      }
      return result
    } finally {
      this._homeReads -= 1
    }
  }

  render() {
    // Detach the panels off Home. Restore them only after the tree check,
    // and drop the cached DOM entirely when its revision is stale.
    return keyed(
      this._homeRevision,
      html`${cache(
        this.active && !this._homeCheck ? this.renderContent() : nothing
      )}`
    )
  }

  // Under the greeting, or under the question of who the reader is
  _renderPersonalHome(inside) {
    const {linkedPerson} = this.appState
    // while the link is unknown it holds the place of a linked reader
    if (inside !== (linkedPerson !== null)) return ''
    if (!PERSONAL_HOME || this._treeIsEmpty) {
      return html`<div slot="${inside ? 'welcome' : ''}">
        ${this._renderStoryButtons()}
      </div>`
    }
    return html`<grampsjs-personal-home
      slot="${inside ? 'welcome' : ''}"
      .appState="${this._homeState}"
      >${this._renderStoryButtons()}</grampsjs-personal-home
    >`
  }

  // The personal Home puts them below its first large picture.
  _renderStoryButtons() {
    return html`<div class="tell">
      <a href="/stories">${this._('Stories')}</a>
      <grampsjs-record-button
        .appState="${this._homeState}"
        .visit=${this._visit}
        label="Record a story"
      ></grampsjs-record-button>
    </div>`
  }

  renderContent() {
    const notice = html`<grampsjs-policy-notice
      .appState=${this._homeState}
    ></grampsjs-policy-notice>`
    if (isGuestIdentity(this.appState)) {
      return html`<div class="guest">
        ${notice}<grampsjs-guest-home
          .appState=${this._homeState}
        ></grampsjs-guest-home>
      </div>`
    }
    return html`
      <div class="dashboard-container">
        <div class="dashboard">
          ${notice}
          <grampsjs-member-home
            .appState="${this._homeState}"
            .treeName="${getTreeName(this.appState)}"
            >${this._renderWelcome()}${this._renderPersonalHome(
              true
            )}</grampsjs-member-home
          >
          ${this._renderPersonalHome(false)}
          ${this.appState.permissions?.canEdit
            ? this._renderEditorPanels()
            : this._renderMemberPanels()}
        </div>
      </div>
    `
  }

  _renderAnniversaries() {
    return this.appState.dbInfo?.object_counts?.events
      ? html`
          <div>
            <grampsjs-view-anniversaries
              id="anniversaries"
              .appState="${this._homeState}"
            >
            </grampsjs-view-anniversaries>
          </div>
        `
      : ''
  }

  // The panel hides while there is no post
  _renderBlog() {
    return this._treeIsEmpty
      ? ''
      : html`
          <div>
            <grampsjs-view-recent-blog-posts
              id="recent-blog"
              .appState="${this._homeState}"
            >
            </grampsjs-view-recent-blog-posts>
          </div>
        `
  }

  _renderMemberPanels() {
    return html`
      <div class="columns">
        <div class="column first">${this._renderAnniversaries()}</div>
        <div class="column second">
          ${this._renderBlog()} ${this._renderPluginCards()}
        </div>
      </div>
    `
  }

  _renderEditorPanels() {
    return html`
      <div class="columns">
        <div class="column first">
          ${this._renderGetStarted()}
          ${this.appState.dbInfo?.object_counts?.people ||
          this.homePersonGrampsId
            ? html`
                <div>
                  <grampsjs-home-person
                    id="homeperson"
                    .appState="${this._homeState}"
                    .homePersonDetails=${this.homePersonDetails}
                    .homePersonMissing=${this.homePersonMissing}
                    .homePersonGrampsId=${this.homePersonGrampsId}
                  >
                  </grampsjs-home-person>
                </div>
              `
            : ''}
          ${this._renderAnniversaries()}
        </div>
        <div class="column second">
          ${this._treeIsEmpty
            ? ''
            : html`
                <div>
                  <grampsjs-view-recently-changed
                    id="recently-changed"
                    .appState="${this._homeState}"
                  >
                  </grampsjs-view-recently-changed>
                </div>
              `}
        </div>
        <div class="column third">
          ${this._renderBlog()}
          ${this._treeIsEmpty
            ? ''
            : html`
                <div>
                  <grampsjs-statistics
                    .data="${this.dbInfo?.object_counts || {}}"
                    id="statistics"
                    .appState="${this._homeState}"
                  >
                  </grampsjs-statistics>
                </div>
              `}
          ${this._renderPluginCards()}
        </div>
      </div>
    `
  }
}

window.customElements.define('grampsjs-view-dashboard', GrampsjsViewDashboard)
