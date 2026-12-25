import {html, LitElement, nothing} from 'lit'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import '../views/GrampsjsViewNewStories.js'
import '../views/GrampsjsViewPrivacy.js'
import '../views/GrampsjsViewRecord.js'

// The pages /record, /new-stories and /privacy
class GrampsjsRecordingPages extends GrampsjsAppStateMixin(LitElement) {
  render() {
    const page = this.appState.path?.page
    // Stays once it was open: it keeps a paused recording.
    this._recorded ||= page === 'record'
    return html`
      ${this._recorded
        ? html`<grampsjs-view-record
            ?active=${page === 'record'}
            ?hidden=${page !== 'record'}
            .appState=${this.appState}
          ></grampsjs-view-record>`
        : nothing}
      ${page === 'new-stories'
        ? html`<grampsjs-view-new-stories
            active
            .appState=${this.appState}
          ></grampsjs-view-new-stories>`
        : nothing}
      ${page === 'privacy'
        ? html`<grampsjs-view-privacy
            active
            .appState=${this.appState}
          ></grampsjs-view-privacy>`
        : nothing}
    `
  }
}

customElements.define('grampsjs-recording-pages', GrampsjsRecordingPages)
