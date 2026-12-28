import {LitElement, css, html, nothing} from 'lit'
import {
  activityDate,
  activityPeople,
  activityStyles,
  personName,
} from '../activity.js'
import {companionRequest} from '../companionApi.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {loadStories} from '../recordings/api.js'
import {isStory} from '../stories.js'
import {fireEvent, intlLocale} from '../util.js'
import {groupByDay} from '../views/GrampsjsViewRevisions.js'
import {photoNews, visibleHistory} from '../treeNews.js'
import './GrampsjsPhotoActions.js'

const pageSize = 20
const historyLimit = 50
const historyPages = 5

function touchesMedia({changes, description}) {
  return (
    /^Photo\b/i.test(description) ||
    changes?.some(
      change =>
        change.obj_class === 'Media' ||
        JSON.stringify(change.old_data?.media_list ?? []) !==
          JSON.stringify(change.new_data?.media_list ?? [])
    )
  )
}

// A transaction has one link even when it created a whole album.
function historyItem(txn) {
  const {changes, connection, timestamp, id} = txn
  const created = changes.filter(change => change.trans_type === 0)
  const photo = created.some(
    change =>
      change.obj_class === 'Media' &&
      change.new_data?.mime?.startsWith('image/')
  )
  const story = created.some(
    change => change.obj_class === 'Event' && isStory(change.new_data)
  )
  const user = connection?.user
  const target = changes.length === 1 && changes[0].new_data?.gramps_id
  const href =
    target && (photo || story)
      ? `/${photo ? 'media' : 'event'}/${encodeURIComponent(target)}`
      : `/revision/${id}`
  return {
    timestamp,
    history: txn,
    touchesMedia: touchesMedia(txn),
    description: txn.description,
    name: user?.full_name || user?.name,
    label: photo ? 'Photo' : story ? 'Story' : 'Edit',
    href,
  }
}

class GrampsjsWhatsNew extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      _items: {state: true},
      _people: {state: true},
      _errors: {state: true},
      _limit: {state: true},
      _loading: {state: true},
      _room: {state: true},
    }
  }

  static get styles() {
    return [
      ...activityStyles,
      css`
        h3 {
          margin-block: 18px 4px;
          font-size: 1rem;
        }
        li {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          align-items: center;
          gap: 0 12px;
          border-top: 1px solid var(--companion-border);
          padding-block: 8px;
        }
        button {
          padding-inline-start: 0;
        }
        .change,
        .name {
          min-width: 0;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .change a span,
        .name a {
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .name a {
          display: block;
          line-height: 44px;
        }
        .change a {
          display: flex;
          gap: 6px;
          text-decoration: none;
        }
        .change strong,
        .change a span {
          text-decoration: underline;
        }
        .name {
          grid-column: 1;
          grid-row: 2;
        }
        .change {
          grid-column: 1 / -1;
        }
        time {
          text-align: end;
          grid-column: 2;
          grid-row: 2;
        }
        .photo {
          display: flex;
          flex-wrap: wrap;
          gap: 12px;
        }
        .photo grampsjs-img {
          width: 88px;
          height: 88px;
        }
        .photo span {
          flex: 1 1 9rem;
          min-width: 0;
        }
        .room {
          margin-block: 12px;
        }
        @container (min-width: 42rem) {
          li {
            grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto;
          }
          .change {
            grid-column: 1;
          }
          .name {
            grid-column: 2;
            grid-row: 1;
          }
          time {
            grid-column: 3;
            grid-row: 1;
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this._items = []
    this._errors = []
    this._people = {}
    this._limit = pageSize
  }

  connectedCallback() {
    super.connectedCallback()
    if (this.appState.permissions?.canEdit) this._load()
  }

  updated(changed) {
    if (
      changed.get('appState') &&
      (changed.get('appState').hiddenPhotos !== this.appState.hiddenPhotos ||
        changed.get('appState').photoStatus !== this.appState.photoStatus) &&
      this.appState.permissions?.canEdit
    )
      this._load()
  }

  async _load() {
    const request = {}
    this._request = request
    const {auth} = this.appState
    this._loading = true
    const items = []
    const errors = []
    const {hiddenPhotos: hidden, photoStatus} = this.appState
    const recent =
      hidden &&
      (!photoStatus || photoStatus === 'ready') &&
      this.appState.permissions?.canViewPrivate
        ? await companionRequest(auth, '/photos/recent', {
            signal: AbortSignal.timeout(10000),
          }).catch(() => null)
        : null
    if (this._request !== request || !this.isConnected) return
    this._room = recent?.room
    const photos = Array.isArray(recent?.photos) ? recent.photos : []
    items.push(...photoNews(photos, hidden))
    try {
      const {joins} = await companionRequest(auth, '/activity/joins')
      items.push(
        ...joins.map(join => ({
          ...join,
          timestamp: Date.parse(join.at) / 1000,
          label: 'Joined',
        }))
      )
    } catch {
      errors.push(
        "We couldn't load recent joins. Reload the page to try again."
      )
    }
    if (this._request !== request || !this.isConnected) return
    try {
      let shown = 0
      let size = historyLimit
      const seen = new Set()
      // The server counts raw transactions. Hidden rows do not use up the feed.
      for (
        let page = 1;
        shown < historyLimit && page <= historyPages;
        page += 1
      ) {
        // eslint-disable-next-line no-await-in-loop
        const {data, total_count: total} = await this.appState.apiGet(
          `/api/transactions/history/?sort=-id&page=${page}&pagesize=${size}&new=1`,
          {background: true}
        )
        if (this._request !== request || !this.isConnected) return
        if (page === 1 && data.length && total > data.length) size = data.length
        const unread = data.filter(txn => {
          if (txn.id != null) {
            if (seen.has(txn.id)) return false
            seen.add(txn.id)
          }
          return photoStatus !== 'pending' || !touchesMedia(txn)
        })
        const visible = visibleHistory(
          unread,
          photos,
          hidden,
          photoStatus
        ).slice(0, historyLimit - shown)
        items.push(...visible.map(historyItem))
        shown += visible.length
        if (data.length < size || (total != null && page * size >= total)) break
      }
    } catch {
      errors.push(
        "We couldn't load edits and photos. Reload the page to try again."
      )
    }
    if (this._request !== request || !this.isConnected) return
    try {
      const stories = await loadStories(auth, {})
      items.push(
        ...stories.map(story => ({
          description: story.storyteller?.name || story.recorder?.name,
          name: story.recorder?.name || story.storyteller?.name,
          timestamp: Date.parse(story.created_at) / 1000,
          label: 'Recording',
          href: `/recording/${encodeURIComponent(story.id)}`,
        }))
      )
    } catch {
      errors.push("We couldn't load recordings. Reload the page to try again.")
    }
    if (!this.isConnected) return
    if (this._request !== request) return
    this._items = items.sort((a, b) => b.timestamp - a.timestamp)
    this._errors = errors
    this._loading = false
    const people = await activityPeople(this.appState, items)
    if (this.isConnected && this._request === request) {
      this._people = people
      fireEvent(this, 'news:loaded')
    }
  }

  render() {
    if (!this.appState.permissions?.canEdit) return nothing
    const {hiddenPhotos, photoStatus} = this.appState
    const visible = this._items.flatMap(item =>
      photoStatus === 'pending' && item.touchesMedia
        ? []
        : visibleHistory(
            [item.history ?? item],
            [],
            hiddenPhotos,
            photoStatus
          ).map(row =>
            !item.history || row === item.history ? item : historyItem(row)
          )
    )
    const groups = groupByDay(visible.slice(0, this._limit))
    return html`<section aria-labelledby="news">
      <h2 id="news">${this._("What's new")}</h2>
      ${this._room
        ? html`<div class="room">
            <h3>${this._('Photos')}</h3>
            <p>
              ${this._(
                '%s of %s MB used',
                this._mb(this._room.used_bytes),
                this._mb(this._room.total_bytes)
              )}
            </p>
            ${this._room.notice
              ? html`<p>
                  ${this._('At least 80% of the room for photos is in use.')}
                </p>`
              : nothing}
            ${!this._room.accepting
              ? html`<p>${this._('Photo uploads are paused.')}</p>`
              : nothing}
          </div>`
        : nothing}
      ${this._errors.map(error => html`<p role="alert">${this._(error)}</p>`)}
      ${this._loading
        ? html`<p role="status">${this._('Loading…')}</p>`
        : nothing}
      ${!this._loading && !groups.length && !this._errors.length
        ? html`<p>${this._('Nothing new yet.')}</p>`
        : nothing}
      ${groups.map(
        group => html`
          <h3>${activityDate(this.appState, group.date)}</h3>
          <ul>
            ${group.transactions.map(item => this._renderItem(item))}
          </ul>
        `
      )}
      ${visible.length > this._limit
        ? html`
            <button
              type="button"
              @click=${() => {
                this._limit += pageSize
              }}
            >
              ${this._('Show more')}
            </button>
          `
        : nothing}
    </section>`
  }

  _mb(bytes) {
    return (bytes / 1000000).toLocaleString(
      intlLocale(this.appState.i18n.lang),
      {maximumFractionDigits: 1}
    )
  }

  _renderItem({label, href, name, person, timestamp, description, photo}) {
    if (photo)
      return html`<li class="photo">
        <grampsjs-img
          handle=${photo.handle}
          size="100"
          mime="image/jpeg"
          checksum=${photo.checksum}
          square
        ></grampsjs-img>
        <span
          >${this._(
            photo.people.some(link => link.state === 'shown')
              ? '%s added a photo of %s.'
              : '%s added a photo.',
            photo.author.display_name,
            photo.people
              .filter(link => link.state === 'shown')
              .map(link => link.name)
              .join(', ')
          )}</span
        >
        <grampsjs-photo-actions
          news
          .appState=${this.appState}
          .handle=${photo.handle}
          .recent=${photo}
          @photo:answered=${this._load}
        ></grampsjs-photo-actions>
      </li>`
    const date = new Date(timestamp * 1000)
    const detail =
      label === 'Recording' ? description : this._(description || '')
    return html`<li>
      <span class="change"
        >${href
          ? html`<a href=${href} title=${detail || this._(label)}
              ><strong>${this._(label)}</strong> <span>${detail}</span></a
            >`
          : this._(label)}</span
      >
      <time class="muted" datetime=${date.toISOString()}
        >${date.toLocaleTimeString(intlLocale(this.appState.i18n?.lang), {
          timeStyle: 'short',
        })}</time
      >
      <span class="name" title=${name || this._('Unknown')}
        >${personName(this._people, person, name || this._('Unknown'))}</span
      >
    </li>`
  }
}

customElements.define('grampsjs-whats-new', GrampsjsWhatsNew)
