/*
The home page of a signed-in relative: a greeting, one-click ways to their own
branch and to the tree, and the latest news of the tree in plain sentences
*/

import {
  fetchList,
  listReader,
  readBatches,
  incompleteListMessage,
} from '../paging.js'
import {LitElement, css, html, nothing} from 'lit'
import {mdiAccountPlus, mdiImage, mdiMagnify, mdiMap} from '@mdi/js'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {listAvatarStyles, sharedStyles} from '../SharedStyles.js'
import {renderIcon} from '../objectRender.js'
import {personName} from '../personName.js'
import {mainPictureIndex} from '../pictures.js'
import {companionRequest} from '../companionApi.js'
import {joinAccountKey} from '../companionJoin.js'
import {hiddenPhoto} from '../photoVisibility.js'
import {firstName} from '../firstName.js'
import {
  TREE_CONFIG_NEWS_ACCOUNTS,
  mediaChangeHandle,
  newsKind,
  newsSentence,
  parseNewsAccounts,
  photoNews,
  treeNews,
  visibleHistory,
} from '../treeNews.js'
import '@material/web/button/text-button.js'
import './GrampsjsIcon.js'
import './GrampsjsNewcomer.js'
import './GrampsjsTimedelta.js'

const NEWS_SHOWN = 6
// The history is read until there is a page of news, at most this far back
const HISTORY_PAGE = 100
const HISTORY_LIMIT = 1000
const MEDIA_BATCH_SIZE = 100
const MEDIA_BATCHES = 5
const PLACES = [
  {href: '/search', label: 'Search', icon: mdiMagnify},
  {href: '/map', label: 'Map', icon: mdiMap},
  {href: '/medialist', label: 'Photos', icon: mdiImage},
]

const parentHandles = person => {
  const {father, mother} = person?.profile?.primary_parent_family ?? {}
  return [father?.handle, mother?.handle].filter(Boolean)
}

class GrampsjsMemberHome extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      treeName: {type: String},
      active: {type: Boolean},
      _name: {state: true},
      _me: {state: true},
      _parents: {state: true},
      _grandparents: {state: true},
      _news: {state: true},
      _newsPeople: {state: true},
      _allNews: {state: true},
    }
  }

  static get styles() {
    return [
      sharedStyles,
      listAvatarStyles,
      css`
        :host {
          display: block;
          container-type: inline-size;
        }

        h2 {
          margin: 8px 0 4px;
          line-height: 1.2;
          overflow-wrap: anywhere;
        }

        .greeting {
          margin: 0 0 20px;
          font-size: 19px;
          color: var(--grampsjs-text-secondary-color);
          overflow-wrap: anywhere;
        }

        .cards {
          display: grid;
          grid-template-columns: repeat(
            auto-fit,
            minmax(min(100%, 250px), 1fr)
          );
          gap: 12px;
        }

        /* large text wraps to another line */
        .places {
          display: flex;
          flex-wrap: wrap;
          margin-top: 12px;
        }

        .card {
          box-sizing: border-box;
          min-width: 0;
          border-radius: 12px;
          background: var(--grampsjs-panel-color);
          padding: 12px;
        }

        .card h3 {
          margin: 4px 8px;
          font-size: 16px;
          color: var(--grampsjs-text-secondary-color);
        }

        a.row,
        a.place {
          display: flex;
          align-items: center;
          gap: 12px;
          box-sizing: border-box;
          min-height: 52px;
          padding: 6px 8px;
          border-radius: 8px;
          color: var(--md-sys-color-on-surface);
          text-decoration: none;
          overflow-wrap: anywhere;
          line-height: 1.35;
        }

        a.row grampsjs-img,
        a.row grampsjs-icon {
          flex: none;
        }

        .fit a.row grampsjs-icon {
          width: 40px;
          text-align: center;
        }

        a.place {
          flex: 1 1 0;
          min-width: min-content;
          justify-content: center;
          min-height: 64px;
          border-radius: 12px;
          background: var(--grampsjs-panel-color);
          font-weight: var(--grampsjs-font-weight-medium);
          text-align: center;
          overflow-wrap: normal;
        }

        a.place grampsjs-icon {
          flex: none;
          color: var(--md-sys-color-primary);
        }

        a.row:hover,
        a.place:hover {
          background: color-mix(
            in srgb,
            var(--md-sys-color-on-surface) 10%,
            var(--grampsjs-panel-color)
          );
          text-decoration: none;
        }

        a:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .fit p {
          margin: 0 8px 4px;
          line-height: 1.45;
        }

        .fit a.row {
          color: var(--grampsjs-color-link-font);
          font-weight: var(--grampsjs-font-weight-medium);
        }

        #news {
          margin-top: 12px;
        }

        #news ul {
          list-style: none;
          margin: 0;
          padding: 0;
        }

        #news a.row,
        #news .row {
          display: block;
          padding: 10px 8px;
          line-height: 1.45;
          overflow-wrap: anywhere;
        }

        #news li:focus {
          outline: none;
        }

        #more-news {
          --md-text-button-container-height: 44px;
          margin: 4px 0 0 -4px;
        }

        .when {
          display: block;
          font-size: 14px;
          color: var(--grampsjs-text-secondary-color);
        }

        #news > p {
          margin: 4px 8px 8px;
        }

        @container (max-width: 480px) {
          a.place {
            flex-direction: column;
            gap: 4px;
            padding: 10px 12px;
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this.treeName = ''
    this.active = true
    this._reset()
    this._handleDbChanged = () => {
      if (this.active) this._load()
      else this._needsRefresh = true
    }
    this._resumeReading = ({detail}) => {
      if (detail.auth !== this.appState.auth) return
      if (this.active) this._resume()
      else this._needsResume = true
    }
  }

  _resume() {
    if (!this._skipNewsResume) this._loadNews()
    else if (this._allNews && this._deferredPhotos.length) this._showAllNews()
    else this._loadDeferredPhotos()
    if (this._branchOf) this._loadBranch(this._branchOf)
  }

  _reset() {
    this._name = ''
    this._me = null
    this._parents = []
    this._grandparents = []
    this._news = null
    this._newsPeople = {}
    this._skipNewsResume = false
    this._deferredPhotos = []
    this._allNews = false
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('db:changed', this._handleDbChanged)
    window.addEventListener('reading:resumed', this._resumeReading)
  }

  disconnectedCallback() {
    window.removeEventListener('db:changed', this._handleDbChanged)
    window.removeEventListener('reading:resumed', this._resumeReading)
    super.disconnectedCallback()
  }

  willUpdate(changed) {
    if (!this.active) return
    const {auth} = this.appState
    const session = auth?.session ?? auth
    const account = joinAccountKey(auth)
    const accountChanged =
      this._account !== undefined && account !== this._account
    this._account = account
    const sessionChanged = session !== this._session || accountChanged
    const previousState = changed.get('appState')
    const resume = this._needsResume
    this._needsResume = false
    if (sessionChanged) {
      this._session = session
      this._reset()
      this._branchOf = undefined
    }
    if (sessionChanged || this._needsRefresh) {
      this._needsRefresh = false
      if (session) this._load()
    } else if (
      previousState &&
      (previousState.hiddenPhotos !== this.appState.hiddenPhotos ||
        previousState.photoStatus !== this.appState.photoStatus)
    ) {
      this._deferredPhotos = []
      const settlingPhotoStatus =
        previousState.photoStatus === 'pending' ||
        this.appState.photoStatus === 'pending'
      this._loadNews(settlingPhotoStatus)
      if (resume && this._branchOf) this._loadBranch(this._branchOf)
    } else if (resume) {
      this._resume()
    }
    const handle = this.appState.linkedPerson?.handle
    if (handle !== this._branchOf) {
      this._branchOf = handle
      this._loadBranch(handle)
    }
  }

  _load() {
    this._loadName()
    this._loadNews()
    if (this._branchOf) this._loadBranch(this._branchOf)
  }

  async _get(url) {
    const {_session: session} = this
    const result = await this.appState.apiGet(url, {background: true})
    return session === this._session && 'data' in result ? result.data : null
  }

  async _loadName() {
    const user = await this._get('/api/users/-/')
    if (user) this._name = user.full_name?.trim() ?? ''
    return user
  }

  // The people with these handles, in this order
  async _people(handles, profile = 'self', get = this.appState.apiGet) {
    if (!handles.length) return []
    const session = this._session
    const fields =
      profile === 'name' ? 'keys=handle,gramps_id,profile' : 'extend=media_list'
    const result = await fetchList(
      get,
      `/api/people/?handles=${handles.join(',')}&locale=${
        this.appState.i18n.lang || 'en'
      }&profile=${profile}&${fields}`,
      {background: true}
    )
    if (session !== this._session || result.error) return null
    const byHandle = new Map(result.data.map(person => [person.handle, person]))
    return handles.map(handle => byHandle.get(handle)).filter(Boolean)
  }

  async _loadBranch(handle) {
    if (!handle) {
      this._me = null
      this._parents = []
      this._grandparents = []
      return
    }
    const people = await this._people([handle], 'self,families')
    if (!people) return
    const [me] = people
    if (handle !== this._branchOf || this.appState.auth?.readingBlock) return
    this._me = me ?? null
    const parents = await this._people(parentHandles(me), 'self,families')
    if (handle !== this._branchOf || this.appState.auth?.readingBlock) return
    if (!parents) return
    this._parents = parents
    const grandparents = await this._people(parents.flatMap(parentHandles))
    if (handle !== this._branchOf || this.appState.auth?.readingBlock) return
    if (grandparents) this._grandparents = grandparents
  }

  // A day of research fills many pages of the history but is a few lines of news
  async _loadNews(reuseHistory = false) {
    const {auth, apiGet} = this.appState
    if (!reuseHistory || !this._newsPages) this._newsPages = new Map()
    const pages = this._newsPages
    this._newsRequest = {}
    const current = this._newsCurrent()
    const reader = listReader(apiGet, auth)
    const read = () =>
      readBatches(reader, 'news', get => this._readNews(get, current, pages))
    let result = await read()
    // A changed total invalidates the offset pages already read.
    if (result.moved && current()) {
      pages.clear()
      result = await read()
    }
    if (!current()) return
    this._skipNewsResume =
      result.stalled ||
      (!result.error &&
        (result.mediaRefused ||
          result.data?.deferred.some(item => item.interrupted)))
    if (!result.data || (result.error && this._news)) return
    const {news, people, deferred} = result.data
    this._deferredPhotos = deferred
    this._newsPeople = Object.fromEntries(
      people.map(person => [person.handle, person])
    )
    // Media additions can be shown without naming a person the reader cannot open.
    this._news = news.filter(
      ({handle, kind}) =>
        !handle ||
        kind === 'photo' ||
        kind === 'voice' ||
        handle in this._newsPeople
    )
  }

  _newsCurrent() {
    const {auth, hiddenPhotos, photoStatus} = this.appState
    const session = auth?.session
    const account = joinAccountKey(auth)
    const request = this._newsRequest
    return () =>
      request === this._newsRequest &&
      auth === this.appState.auth &&
      session === auth?.session &&
      account === joinAccountKey(auth) &&
      hiddenPhotos === this.appState.hiddenPhotos &&
      photoStatus === this.appState.photoStatus
  }

  async _readNewsMedia(handles, get, current) {
    const mediaTypes = new Map()
    for (let start = 0; start < handles.length; start += MEDIA_BATCH_SIZE) {
      const batch = handles.slice(start, start + MEDIA_BATCH_SIZE)
      // eslint-disable-next-line no-await-in-loop
      const result = await get(
        `/api/media/?handles=${batch
          .map(encodeURIComponent)
          .join(',')}&keys=handle,mime&pagesize=${batch.length}`,
        {background: true, optional: true}
      ).catch(() => ({error: incompleteListMessage}))
      if (!current()) return null
      if (result?.error && this.appState.auth?.readingBlock)
        return {mediaTypes, mediaRefused: true}
      if (!result?.error && Array.isArray(result?.data)) {
        for (const row of result.data) {
          if (typeof row?.mime === 'string')
            mediaTypes.set(row.handle, row.mime)
        }
      }
    }
    return {mediaTypes, mediaRefused: false}
  }

  async _readNews(get, current = this._newsCurrent(), pages = new Map()) {
    const accounts = parseNewsAccounts(
      this.appState.treeConfig?.[TREE_CONFIG_NEWS_ACCOUNTS]
    )
    const visible = []
    const {hiddenPhotos: hidden, photoStatus} = this.appState
    const pending = photoStatus === 'pending'
    const managed = new Set(
      !pending &&
      photoStatus !== 'failed' &&
      this.appState.permissions?.canViewPrivate
        ? hidden?.managed
        : []
    )
    const history = (mediaTypes = new Map()) =>
      pending
        ? visibleHistory(visible, [], hidden, photoStatus, mediaTypes)
        : visible
    const candidates = new Map()
    const remaining = []
    let news = []
    let size = HISTORY_PAGE
    let page = 1
    let total
    let complete
    let historyEnded = false
    for (let read = 0; read < HISTORY_LIMIT; ) {
      if (!historyEnded && remaining.length < Math.min(size, HISTORY_PAGE)) {
        const url = `/api/news/?page=${page}&pagesize=${size}`
        // Photo visibility can change the projection while the history is in flight.
        if (!pages.has(url)) pages.set(url, get(url, {background: true}))
        // eslint-disable-next-line no-await-in-loop
        const result = await pages.get(url)
        const more = result?.data
        if (!Array.isArray(more)) pages.delete(url)
        if (!current() || !Array.isArray(more))
          return {error: result?.error || incompleteListMessage}
        const count = Number(result.total_count ?? Infinity)
        const first = total === undefined
        total ??= count
        if (count !== total) return {error: incompleteListMessage, moved: true}
        const start = (page - 1) * size
        const fetched = start + more.length
        if (page === 1 && more.length) size = more.length
        historyEnded = fetched >= total || more.length < size
        if (historyEnded && fetched < total && total !== Infinity)
          return {error: incompleteListMessage}
        // The larger first page overlaps the rows already processed.
        remaining.push(...more.slice(read + remaining.length - start))
        if (first && size === HISTORY_PAGE) size = HISTORY_LIMIT
        else page += 1
      }
      // Keep the same stopping points even when a request brings more rows.
      const portion = remaining.splice(
        0,
        Math.min(size, HISTORY_PAGE, HISTORY_LIMIT - read)
      )
      read += portion.length
      complete = historyEnded && !remaining.length
      visible.push(...visibleHistory(portion, [], hidden))
      // Reserve positions in history order before asking for the pictures.
      for (const row of portion) {
        for (const change of row.changes ?? []) {
          if (change.obj_class !== 'Media') continue
          const handle = mediaChangeHandle(change)
          if (
            managed.has(handle) &&
            !candidates.has(handle) &&
            !hiddenPhoto(
              hidden,
              handle,
              change.new_data?.checksum ?? change.old_data?.checksum
            )
          )
            candidates.set(handle, {timestamp: row.timestamp, media: handle})
        }
      }
      news = treeNews(history(), {accounts, complete})
      if (complete) break
      if (
        news.filter(({partial}) => !partial).length + candidates.size >
        NEWS_SHOWN
      )
        break
    }
    const ordered = [...news, ...candidates.values()].sort(
      (a, b) => b.timestamp - a.timestamp
    )
    const limit = this._allNews ? ordered.length : NEWS_SHOWN
    // A refusal of the optional MIME lookup can pause further reads.
    const {photos, interrupted} = await this._newsPhotos(
      ordered.slice(0, limit).filter(item => item.media),
      current
    )
    if (!current()) return {error: incompleteListMessage}
    const deferred = [
      ...interrupted,
      ...ordered.slice(limit).filter(item => item.media),
    ]
    const mediaHandles = [
      ...new Set(
        visible
          .filter(({undo}) => !undo)
          .flatMap(({changes}) => newsKind(changes))
          .filter(({kind}) => kind === 'photo')
          .flatMap(({records}) => records)
          .filter(Boolean)
      ),
    ].slice(0, MEDIA_BATCH_SIZE * MEDIA_BATCHES)
    const media = await this._readNewsMedia(mediaHandles, get, current)
    if (!media || !current()) return {error: incompleteListMessage}
    const {mediaTypes, mediaRefused} = media
    if (mediaTypes.size)
      news = treeNews(history(mediaTypes), {accounts, complete, mediaTypes})
    news = [...news, ...photos].sort((a, b) => b.timestamp - a.timestamp)
    const handles = [
      ...new Set(news.map(({handle}) => handle).filter(Boolean)),
    ].slice(0, HISTORY_PAGE)
    const people = await this._people(handles, 'name', get)
    if (!current()) return {error: incompleteListMessage}
    if (!people)
      return {
        error: incompleteListMessage,
        // An optional refusal can block the person request too. Show the news
        // we can before readBatches resumes the required lookup.
        ...(mediaRefused && {data: {news, people: [], deferred}}),
      }
    return {data: {news, people, deferred}, mediaRefused}
  }

  async _newsPhotos(items, current) {
    const {auth, hiddenPhotos} = this.appState
    const photos = new Map()
    const queue = [...items]
    const interrupted = []
    const read = async () => {
      while (queue.length && current() && !auth?.readingBlock) {
        const item = queue.shift()
        const {media} = item
        // eslint-disable-next-line no-await-in-loop
        const result = await companionRequest(
          auth,
          `/photos/media/${encodeURIComponent(media)}`,
          {
            signal: AbortSignal.timeout(10000),
          }
        ).catch(() => {
          if (auth?.readingBlock) interrupted.push(item)
          return null
        })
        if (!result?.down) photos.set(media, result?.photo)
      }
    }
    await Promise.all(Array.from({length: Math.min(4, items.length)}, read))
    return {
      photos: photoNews(
        items.map(item => photos.get(item.media)),
        hiddenPhotos
      ),
      interrupted: [...interrupted, ...queue].map(item => ({
        ...item,
        interrupted: true,
      })),
    }
  }

  _renderPerson(person) {
    const refs = person.media_list ?? []
    const media = person.extended?.media
    const ref = refs[mainPictureIndex(refs, media, this.appState.hiddenPhotos)]
    return html`<a class="row" href="/person/${person.gramps_id}">
      ${renderIcon(
        {
          object_type: 'person',
          object: {...person, media_list: ref ? [ref] : []},
        },
        'start'
      )}
      <span>${personName(person)}</span>
    </a>`
  }

  _renderPeople(id, title, people) {
    if (!people.length) return nothing
    return html`<section class="card" id="${id}" aria-labelledby="${id}-title">
      <h3 id="${id}-title">${this._(title)}</h3>
      ${people.map(person => this._renderPerson(person))}
    </section>`
  }

  // For someone who is not linked to a person in the tree
  _renderFit() {
    const {linkedPerson, identity} = this.appState
    if (linkedPerson !== null) return nothing
    let message = 'Which one is you? It takes a moment.'
    let action = 'Find myself in the tree'
    if (identity?.claim) {
      message =
        identity.claim.waits_for === 'help'
          ? 'Let us help you find your place.'
          : "We're sorting out who you are in the tree."
      action = 'Choose somebody else'
    } else if (identity?.introduction?.state === 'open') {
      message = "Thank you. We'll add you to the tree."
      action = 'Look for myself again'
    }
    return html`<section class="card fit" id="fit">
      <p>${this._(message)}</p>
      <a class="row" href="/identity">
        <grampsjs-icon
          path="${mdiAccountPlus}"
          color="currentColor"
        ></grampsjs-icon>
        <span>${this._(action)}</span>
      </a>
    </section>`
  }

  _renderNews() {
    if (!this._news) return nothing
    const translate = this._.bind(this)
    const lang = this.appState.i18n.lang || 'en'
    const visible = this._news.filter(
      item =>
        (this.appState.photoStatus !== 'pending' || item.kind !== 'photo') &&
        !hiddenPhoto(
          this.appState.hiddenPhotos,
          item.photo?.handle,
          item.photo?.checksum
        )
    )
    const shown = this._allNews ? visible : visible.slice(0, NEWS_SHOWN)
    return html`<section class="card" id="news" aria-labelledby="news-title">
      <h3 id="news-title">${this._('New in the tree')}</h3>
      ${visible.length
        ? html`<ul>
            ${shown.map(item => {
              const person = this._newsPeople[item.handle]
              const content = html`${item.photo
                  ? html`<grampsjs-img
                      handle=${item.photo.handle}
                      mime="image/jpeg"
                      size="100"
                      checksum=${item.photo.checksum}
                      displayHeight="72"
                      square
                    ></grampsjs-img>`
                  : nothing}${newsSentence(
                  item,
                  item.photo?.people
                    .filter(link => link.state === 'shown')
                    .map(link => link.name)
                    .join(', ') ||
                    (person && personName(person, {unnamed: ''})),
                  translate,
                  lang
                )}
                <span class="when"
                  ><grampsjs-timedelta
                    timestamp="${item.timestamp}"
                    locale="${lang}"
                  ></grampsjs-timedelta
                ></span>`
              return html`<li tabindex="-1">
                ${person
                  ? html`<a class="row" href="/person/${person.gramps_id}"
                      >${content}</a
                    >`
                  : html`<div class="row">${content}</div>`}
              </li>`
            })}
          </ul>`
        : html`<p>${this._('Nothing new yet.')}</p>`}
      ${shown.length < visible.length || this._deferredPhotos.length
        ? html`<md-text-button id="more-news" @click=${this._showAllNews}
            >${this._('See more')}</md-text-button
          >`
        : nothing}
    </section>`
  }

  async _loadDeferredPhotos() {
    const deferred = this._deferredPhotos
    const items = new Set(
      deferred.filter(item => this._allNews || item.interrupted)
    )
    if (!items.size) return true
    if (this.appState.auth?.readingBlock) return false
    const current = this._newsCurrent()
    const {photos, interrupted} = await this._newsPhotos([...items], current)
    if (!current() || deferred !== this._deferredPhotos) return false
    this._deferredPhotos = [
      ...interrupted,
      ...deferred.filter(item => !items.has(item)),
    ]
    this._news = [...this._news, ...photos].sort(
      (a, b) => b.timestamp - a.timestamp
    )
    return !this.appState.auth?.readingBlock
  }

  // The focus goes on to the first line that was hidden
  async _showAllNews() {
    this._allNews = true
    if (!(await this._loadDeferredPhotos())) return
    await this.updateComplete
    const next = this.renderRoot.querySelectorAll('#news li')[NEWS_SHOWN]
    ;(next?.querySelector('a') ?? next)?.focus()
  }

  render() {
    return html`
      <h2>${this.treeName}</h2>
      <p class="greeting">
        ${this._name
          ? this._('Hello, %s', firstName(this._name))
          : this._('Welcome')}
      </p>
      <slot name="welcome"></slot>
      <grampsjs-newcomer .appState=${this.appState}></grampsjs-newcomer>
      <div class="cards">
        ${this._me
          ? this._renderPeople('my-page', 'My page', [this._me])
          : this._renderFit()}
        ${this._renderPeople('my-parents', 'My parents', this._parents)}
        ${this._renderPeople(
          'my-grandparents',
          'My grandparents',
          this._grandparents
        )}
      </div>
      <nav class="cards places" aria-label="${this._('Quick Access')}">
        ${PLACES.map(
          ({href, label, icon}) => html`<a class="place" href="${href}">
            <grampsjs-icon path="${icon}" color="currentColor"></grampsjs-icon>
            <span>${this._(label)}</span>
          </a>`
        )}
      </nav>
      ${this._renderNews()}
    `
  }
}

customElements.define('grampsjs-member-home', GrampsjsMemberHome)
