import {fetchPages} from '../paging.js'
import {html, css} from 'lit'

import {GrampsjsConnectedComponent} from '../components/GrampsjsConnectedComponent.js'
import '../components/GrampsjsSearchResultList.js'
import {blogRules, formatBlogPostDate, sortBlogPosts} from '../blog.js'

export class GrampsjsViewRecentBlogPosts extends GrampsjsConnectedComponent {
  static get styles() {
    return [
      super.styles,
      css`
        .change {
          font-size: 0.8em;
          color: var(--grampsjs-text-secondary-color);
          margin-top: 0.3em;
        }

        h3 {
          margin-bottom: 15px;
        }
      `,
    ]
  }

  renderContent() {
    if (!this._data?.data?.length) {
      return html``
    }
    const [latest] = this._data.data
    return html`
      <h3>${this._('Latest Blog Post')}</h3>
      <grampsjs-search-result-list
        large
        linked
        .data="${[
          {
            object: latest,
            object_type: 'source',
            path: `blog/${latest.gramps_id}`,
            secondary: formatBlogPostDate(latest, this.appState.i18n.lang),
          },
        ]}"
        .appState="${this.appState}"
        noSep
      >
      </grampsjs-search-result-list>
    `
  }

  // Most trees have no blog, so nothing shows until there is a post
  // eslint-disable-next-line class-methods-use-this
  renderLoading() {
    return html``
  }

  // Tells the container to hide this panel
  updated(changed) {
    super.updated(changed)
    this.toggleAttribute('empty', !this._data?.data?.length)
  }

  getUrl() {
    return `/api/sources/?rules=${encodeURIComponent(
      JSON.stringify(blogRules)
    )}&keys=handle,attribute_list,change`
  }

  // The API can't sort by the date attribute, so this fetches the dates of
  // all posts, sorts them here and then fetches the latest post with its
  // media.
  async _updateGetData(url) {
    const list = await fetchPages(this.appState.apiGet, url)
    this._readingStalled = list.stalled
    if ('error' in list) {
      this._setError(list)
      return
    }
    const [latest] = sortBlogPosts(list.data ?? [])
    if (!latest) {
      this._setData([])
      return
    }
    const data = await this.appState.apiGet(
      `/api/sources/${latest.handle}?extend=media_list&keys=handle,gramps_id,title,attribute_list,change,media_list,extended`
    )
    if ('error' in data) {
      this._setError(data)
      return
    }
    this._setData([data.data])
  }

  _setData(data) {
    this._data = {data}
    this.error = false
    this._fireUpdateEvent()
  }

  _setError(data) {
    this.error = true
    this._errorMessage = data.error
    this._errorDetail = data.errorDetail ?? {}
  }
}

window.customElements.define(
  'grampsjs-view-recent-blog-posts',
  GrampsjsViewRecentBlogPosts
)
