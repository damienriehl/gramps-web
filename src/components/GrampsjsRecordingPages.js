import {css, html, LitElement, nothing} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {draftAccount} from '../recordings/drafts.js'
import '../views/GrampsjsViewNewStories.js'
import '../views/GrampsjsViewPrivacy.js'
import '../views/GrampsjsViewRecord.js'
import '../views/GrampsjsViewStories.js'

// The pages /stories, /record, /new-stories and /privacy
class GrampsjsRecordingPages extends GrampsjsAppStateMixin(LitElement) {
  static get styles() {
    return css`
      .page {
        display: none;
      }

      .page[active] {
        display: block;
      }
    `
  }

  willUpdate() {
    draftAccount(this.appState.auth)
  }

  render() {
    const page = this.appState.path?.page
    // Stays once it was open: it keeps a paused recording.
    this._recorded ||= page === 'record'
    return html`
      ${this._recorded
        ? html`<grampsjs-view-record
            class="page"
            ?active=${page === 'record'}
            .appState=${this.appState}
          ></grampsjs-view-record>`
        : nothing}
      ${page === 'stories'
        ? html`<grampsjs-view-stories
            class="page"
            active
            .appState=${this.appState}
          ></grampsjs-view-stories>`
        : nothing}
      ${page === 'new-stories'
        ? html`<grampsjs-view-new-stories
            class="page"
            active
            .appState=${this.appState}
          ></grampsjs-view-new-stories>`
        : nothing}
      ${page === 'privacy'
        ? html`<grampsjs-view-privacy
            class="page"
            active
            .appState=${this.appState}
          ></grampsjs-view-privacy>`
        : nothing}
    `
  }
}

customElements.define('grampsjs-recording-pages', GrampsjsRecordingPages)
