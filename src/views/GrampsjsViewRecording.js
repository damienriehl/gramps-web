import {css, html} from 'lit'
import {activityStyles} from '../activity.js'
import {loadStory} from '../recordings/api.js'
import '../components/GrampsjsStoryCard.js'
import {GrampsjsView} from './GrampsjsView.js'

class GrampsjsViewRecording extends GrampsjsView {
  static get properties() {
    return {
      _story: {state: true},
      _problem: {state: true},
    }
  }

  static get styles() {
    return [
      ...GrampsjsView.styles,
      ...activityStyles,
      css`
        :host {
          max-width: 40rem;
        }
      `,
    ]
  }

  willUpdate(changed) {
    const {auth, permissions, path} = this.appState
    const session = permissions?.canEdit && (auth?.session ?? auth)
    const id = path?.pageId
    if (session === this._session && id === this._id && !changed.has('active'))
      return
    this._session = session
    this._id = id
    this._story = null
    this._problem = ''
    if (session) this._load()
  }

  async _load() {
    const {auth} = this.appState
    const id = this._id
    const session = this._session
    const current = () =>
      this._session === session &&
      session === (auth.session ?? auth) &&
      this._id === id
    try {
      const story =
        id && !['.', '..'].includes(id) ? await loadStory(auth, id) : null
      if (current()) this._show(story)
    } catch (error) {
      if (!current()) return
      if ([404, 410].includes(error.status)) this._show(null)
      else
        this._problem = this._(
          "We couldn't load this recording. Reload the page to try again."
        )
    }
  }

  _show(story) {
    this._story = story
    if (!story || story.state === 'erased') {
      this._problem = this._('This recording is no longer available.')
    }
  }

  renderContent() {
    if (!this._session)
      return html`<p>${this._('Only admins can see this page')}</p>`
    if (this._problem) return html`<p role="alert">${this._problem}</p>`
    if (!this._story) return html`<p role="status">${this._('Loading…')}</p>`
    return html`<grampsjs-story-card
      .appState=${this.appState}
      .story=${this._story}
      @story:changed=${event => this._show(event.detail.story)}
    ></grampsjs-story-card>`
  }
}

customElements.define('grampsjs-view-recording', GrampsjsViewRecording)
