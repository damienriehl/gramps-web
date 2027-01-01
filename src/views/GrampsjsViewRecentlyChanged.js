import {html} from 'lit'

import {isFirstSignInEvidence} from '../companionDisplay.js'
import {visibleResults} from '../photoVisibility.js'

import {GrampsjsConnectedComponent} from '../components/GrampsjsConnectedComponent.js'
import '../components/GrampsjsSearchResultList.js'
import {primaryObjectTypes} from '../util.js'

export class GrampsjsViewRecentlyChanged extends GrampsjsConnectedComponent {
  renderContent() {
    const visible = visibleResults(this._data, this.appState.hiddenPhotos)
    const results = (visible?.data ?? []).filter(
      ({object_type: type, object}) =>
        this.appState.permissions?.canEdit ||
        type !== 'note' ||
        !isFirstSignInEvidence(object?.text?.string)
    )
    return html` <h3>${this._('Recently changed objects')}</h3>
      ${!results.length
        ? html` <p>${this._('None')}.</p> `
        : html`
            <grampsjs-search-result-list
              linked
              large
              .data="${results}"
              .appState="${this.appState}"
              showTags
              date
              noSep
            ></grampsjs-search-result-list>
          `}`
  }

  renderLoading() {
    return html`
      <h3>${this._('Recently changed objects')}</h3>
      <grampsjs-search-result-list
        .data="${[]}"
        .appState="${this.appState}"
        loading
        numberLoading="8"
        noSep
      ></grampsjs-search-result-list>
    `
  }

  getUrl() {
    const now = Math.floor(Date.now() / 1000)
    // round down to nearest 100k seconds to avoid reloading every second (issue 641)
    const roundedNow = now - (now % 100000)
    const ts = roundedNow - 365 * 24 * 60 * 60 // ~1 year ago
    return `/api/search/?sort=-change&query=${encodeURIComponent(
      '*'
    )}&change=${encodeURIComponent(`>${ts}`)}&locale=${
      this.appState.i18n.lang || 'en'
    }&type=${primaryObjectTypes.join(',')}&profile=all&page=1&pagesize=8`
  }
}

window.customElements.define(
  'grampsjs-view-recently-changed',
  GrampsjsViewRecentlyChanged
)
