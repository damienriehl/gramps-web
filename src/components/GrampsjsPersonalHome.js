/*
The top of the Home of a signed-in relative: one large photograph of a relative
who has died, a few smaller ones, and up to three stories from the family.
Whatever is unsure is left out.
*/

import {fetchList} from '../paging.js'
import {LitElement, css, html, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from '../SharedStyles.js'
import {joinAccountKey} from '../companionJoin.js'
import {personProfileName} from '../personName.js'
import {
  FAMILIES_URL,
  MEDIA_URL,
  PEOPLE_URL,
  STORIES_URL,
  TAGS_URL,
  addSeen,
  clearSeen,
  deriveHome,
  detailsUrl,
  hasDied,
  leadAllowed,
  pickVisit,
  readSeen,
  relationKey,
  storyExcerpt,
  storyText,
  tagHandles,
} from '../personalHome.js'
import './GrampsjsImg.js'

// The number changes with the rules, so that no tab keeps what they now leave out
const CACHE_KEY = 'grampsjs_personal_home_derived_2'
const OLD_CACHE_KEY = 'grampsjs_personal_home_derived'
const TIME_LIMIT = 8000
const SMALL_PICTURES = 5
const FACES = 3
const NAMES = 3
const LEADS = 3
const BUSY_PX = 10
const REFRESH_WAIT = 1500
const RETRY_WAIT = 4000

// The choice of this page load, so that Back shows the same pictures
let visit = null

const forget = () => {
  visit = null
  try {
    sessionStorage.removeItem(CACHE_KEY)
    sessionStorage.removeItem(OLD_CACHE_KEY)
  } catch {
    // storage may be off
  }
}

// The account whose eight seconds are over: it does not start again in this
// page load, whatever arrives later
let gaveUpFor = null

// A sign-out on another page clears what Home remembers, mounted or not
window.addEventListener('local-data:cleared', () => {
  gaveUpFor = null
  forget()
  clearSeen()
})

const BUSY_EVENTS = ['pointerdown', 'wheel', 'touchstart', 'keydown']
const LEAD_RATIO = 3 / 4
const CLOSE = 0.06
const close = (a, b) => Math.abs(a / b - 1) <= CLOSE

// People with a face first, the others in their order
const faceFirst = story => [
  ...story.people.filter(h => story.faces?.[h]),
  ...story.people.filter(h => !story.faces?.[h]),
]

// By the handle of the tag, never by its name
const hasTag = (record, handle) =>
  !!handle && (record?.extended?.tags ?? []).some(t => t?.handle === handle)

const BORN_BY = 1930

const yearOf = date => String(date ?? '').match(/\d{4}/)?.[0] ?? ''

const lifeYears = person => {
  const born = yearOf(person?.profile?.birth?.date)
  const died = yearOf(person?.profile?.death?.date)
  return born || died ? `${born}–${died}` : ''
}

const sexOf = person => {
  const sex = person?.profile?.sex ?? person?.gender
  if (sex === 'M' || sex === 1) return 'M'
  if (sex === 'F' || sex === 0) return 'F'
  return ''
}

// A cached story or picture keeps only handles, not the text
const slim = derived => {
  const side = ({pictures, stories}) => ({
    pictures,
    stories: stories.map(story => ({
      ...story,
      event: {handle: story.event.handle, gramps_id: story.event.gramps_id},
    })),
  })
  return {own: side(derived.own), wider: side(derived.wider)}
}

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve))
const idle = () =>
  new Promise(resolve => {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(resolve, {timeout: 500})
    } else {
      setTimeout(resolve, 50)
    }
  })

class GrampsjsPersonalHome extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      active: {type: Boolean},
      _view: {state: true},
      _waiting: {state: true},
      _gaveUp: {state: true},
      _busy: {state: true},
      _expanded: {state: true},
      _failed: {state: true},
      _leadIndex: {state: true},
    }
  }

  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: block;
          container-type: inline-size;
        }

        /* below the member Home, not inside its welcome slot */
        :host(:not([slot='welcome'])) {
          margin-top: 24px;
        }

        :host([data-empty]) {
          margin-top: 0;
        }

        h2,
        h3 {
          margin: 0 0 8px;
          line-height: 1.25;
          overflow-wrap: anywhere;
        }

        h2 {
          font-size: 19px;
          color: var(--grampsjs-text-secondary-color);
        }

        section {
          margin: 0 0 28px;
        }

        .reserve {
          margin: 0 0 28px;
        }

        .reserve .bar,
        .reserve .frame,
        .reserve .line {
          box-sizing: border-box;
          border-radius: 12px;
          background: var(--grampsjs-panel-color);
        }

        .reserve .bar {
          width: 40%;
          height: 24px;
          margin: 0 0 8px;
        }

        .reserve .frame {
          aspect-ratio: 3 / 4;
          width: min(100%, calc(70vh * 3 / 4));
        }

        .reserve .line {
          margin-top: 2px;
          border-radius: 6px;
        }

        .reserve .relation {
          width: 30%;
          height: 22px;
          margin-top: 8px;
        }

        .reserve .name {
          width: 60%;
          height: 34px;
        }

        .reserve .more {
          width: 50%;
          height: 44px;
        }

        /* nothing will come: plain page background, the height only */
        .quiet {
          margin: 0 0 28px;
        }

        .held {
          display: flex;
          flex-direction: column;
          margin: 0 0 28px;
          overflow-wrap: anywhere;
        }

        .held .lead {
          margin-bottom: 0;
        }

        .held .lead .frame {
          width: min(100%, calc(70vh * 3 / 4));
        }

        .held .clamp {
          display: -webkit-box;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }

        button.more {
          align-self: flex-start;
          min-height: 44px;
          margin-top: auto;
          padding: 0 4px;
          border: 0;
          background: none;
          color: var(--grampsjs-color-link-font);
          font: inherit;
          font-weight: var(--grampsjs-font-weight-medium);
          cursor: pointer;
        }

        button.more:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .held h2 + button.more {
          margin-top: 0;
        }

        .rest {
          margin-top: 20px;
        }

        grampsjs-img[data-wait] {
          visibility: hidden;
        }

        .reserve .years {
          width: 40%;
          height: 26px;
        }

        @container (min-width: 700px) {
          .reserve .frame,
          .held .lead .frame {
            width: min(45%, calc(70vh * 3 / 4));
          }
        }

        .album {
          display: block;
        }

        a.picture,
        a.story-link {
          color: var(--md-sys-color-on-surface);
          text-decoration: none;
        }

        a:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        figure {
          margin: 0;
          animation: fade 0.4s ease-out;
        }

        @keyframes fade {
          from {
            opacity: 0;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          figure {
            animation: none;
          }
        }

        .lead {
          margin-bottom: 20px;
        }

        .lead a {
          display: block;
        }

        .frame {
          box-sizing: border-box;
          aspect-ratio: 3 / 4;
          border-radius: 12px;
          background: var(--grampsjs-panel-color);
          overflow: hidden;
        }

        .lead .frame {
          width: min(100%, calc(70vh * 3 / 4));
        }

        .frame grampsjs-img {
          width: 100%;
          height: 100%;
        }

        .relation {
          margin: 8px 0 0;
          font-size: 14px;
          color: var(--grampsjs-text-secondary-color);
        }

        .name {
          display: block;
          margin: 2px 0 0;
          font-size: 28px;
          line-height: 1.2;
          overflow-wrap: anywhere;
          font-weight: var(--grampsjs-font-weight-medium);
        }

        .frame + .name {
          margin-top: 8px;
        }

        .small .name {
          font-size: 16px;
        }

        .years {
          display: block;
          margin: 2px 0 0;
          color: var(--grampsjs-text-secondary-color);
          font-size: 15px;
        }

        .mosaic {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 16px 12px;
        }

        .small {
          min-width: 0;
        }

        .small a {
          display: block;
          min-height: 44px;
        }

        .stories {
          display: grid;
          gap: 28px;
        }

        .story {
          min-width: 0;
          padding: 16px 0 12px;
          border-top: 1px solid var(--grampsjs-body-font-color-20);
        }

        .faces {
          display: flex;
          gap: 8px;
          margin-bottom: 8px;
        }

        .faces grampsjs-img {
          width: 64px;
          height: 64px;
        }

        .story h3 {
          font-size: 19px;
        }

        .excerpt {
          margin: 0 0 8px;
          font-size: 18px;
          line-height: 1.5;
          overflow-wrap: anywhere;
        }

        .with {
          margin: 0 0 4px;
          color: var(--grampsjs-text-secondary-color);
          overflow-wrap: anywhere;
        }

        a.story-link {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
          color: var(--grampsjs-color-link-font);
          font-weight: var(--grampsjs-font-weight-medium);
        }

        @container (min-width: 700px) {
          .album.has-lead {
            display: flex;
            gap: 24px;
            align-items: flex-start;
          }

          .album.has-lead .lead {
            flex: 0 0 45%;
            margin-bottom: 0;
          }

          .album.has-lead .mosaic {
            flex: 1;
            min-width: 0;
          }

          .album:not(.has-lead) .mosaic {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }

          .stories {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }
        }

        @container (min-width: 1000px) {
          .album.has-lead .mosaic {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }

          .album:not(.has-lead) .mosaic {
            grid-template-columns: repeat(4, minmax(0, 1fr));
          }
        }

        @container (min-width: 1300px) {
          .album:not(.has-lead) .mosaic {
            grid-template-columns: repeat(5, minmax(0, 1fr));
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this.active = true
    this._view = null
    this._waiting = false
    this._token = 0
    this._started = ''
    this._timer = null
    this._gaveUp = false
    this._delivered = false
    this._busy = false
    this._expanded = false
    this._failed = new Set()
    this._leadIndex = 0
    this._reserveHeight = 0
    this._reserveLead = 0
    this._held = false
    this._account = null
    this._watchers = new Map()
    this._pending = null
    this._scrollBase = new WeakMap()
    this._handleReset = () => {
      // nothing is written to the seen memory after sign-out
      this._queue = []
      clearTimeout(this._seenTimer)
      this._seenTimer = null
      this._seen = null
      this._restart()
    }
    this._handleChanged = () => {
      forget()
      this._restart()
    }
    this._resumeReading = () => {
      if (!this._view) this._restart()
    }
    this._handleVisible = () => {
      this._startDeadline()
      this._maybeStart()
    }
    this._handleBusy = () => {
      this._busy = true
    }
    this._handleScroll = event => {
      const {target} = event
      const top = (
        target === document || target === window
          ? document.scrollingElement
          : target
      )?.scrollTop
      if (typeof top !== 'number') return
      if (!this._scrollBase.has(target)) this._scrollBase.set(target, 0)
      if (Math.abs(top - this._scrollBase.get(target)) > BUSY_PX) {
        this._busy = true
      }
    }
    this._handleRefreshed = () => {
      this._watchers.forEach(w => {
        if (w.state !== 'wait') return
        clearTimeout(w.timer)
        w.state = 'retry'
        w.timer = setTimeout(() => this._fail(w), RETRY_WAIT)
      })
    }
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('local-data:cleared', this._handleReset)
    window.addEventListener('db:changed', this._handleChanged)
    window.addEventListener('reading:resumed', this._resumeReading)
    document.addEventListener('visibilitychange', this._handleVisible)
    window.addEventListener('token:refreshed', this._handleRefreshed)
    window.addEventListener('scroll', this._handleScroll, {
      capture: true,
      passive: true,
    })
    BUSY_EVENTS.forEach(name =>
      window.addEventListener(name, this._handleBusy, {
        capture: true,
        passive: true,
      })
    )
    this._scrollBase.set(document, document.scrollingElement?.scrollTop ?? 0)
    this._scrollBase.set(window, document.scrollingElement?.scrollTop ?? 0)
    this._account = joinAccountKey(this.appState?.auth)
    this._gaveUp = gaveUpFor === this._account
    this._startDeadline()
    this._maybeStart()
  }

  disconnectedCallback() {
    window.removeEventListener('local-data:cleared', this._handleReset)
    window.removeEventListener('db:changed', this._handleChanged)
    window.removeEventListener('reading:resumed', this._resumeReading)
    document.removeEventListener('visibilitychange', this._handleVisible)
    window.removeEventListener('token:refreshed', this._handleRefreshed)
    window.removeEventListener('scroll', this._handleScroll, {capture: true})
    BUSY_EVENTS.forEach(name =>
      window.removeEventListener(name, this._handleBusy, {capture: true})
    )
    clearTimeout(this._timer)
    this._timer = null
    this._flushSeen()
    this._watchers.forEach(w => {
      clearTimeout(w.timer)
      w.off?.()
    })
    this._watchers.clear()
    this._token += 1
    // coming back starts again
    this._started = ''
    this._delivered = false
    this._waiting = false
    super.disconnectedCallback()
  }

  get _identity() {
    const {auth, linkedPerson} = this.appState ?? {}
    if (linkedPerson === undefined) return ''
    return JSON.stringify([joinAccountKey(auth), linkedPerson?.handle ?? null])
  }

  updated(changed) {
    if (!this.active) {
      clearTimeout(this._timer)
      this._timer = null
      if (this._waiting) {
        this._token += 1
        this._started = ''
        this._waiting = false
      }
      return
    }
    if (changed.has('active')) this._startDeadline()
    const account = joinAccountKey(this.appState?.auth)
    if (account !== this._account) {
      // a new account: its eight seconds start anew
      this._account = account
      this._gaveUp = gaveUpFor === account
      this._delivered = false
      this._startDeadline(true)
    }
    if (this._identity !== this._started) this._maybeStart()
    this._fitPictures()
    this._watchPictures()
    this._fitHeld()
    this._letGo()
    this.toggleAttribute(
      'data-empty',
      !this.renderRoot.querySelector('.reserve, .held, .quiet, section')
    )
    if (this._focusRest) {
      const link = this.renderRoot.querySelector('.rest a, .full a')
      if (link) {
        this._focusRest = false
        link.focus({preventScroll: true})
      }
    }
  }

  // Eight seconds from the first sight of the element, the wait for the link
  // included
  // The count starts at the first visible moment; once started, hiding the
  // page neither pauses nor restarts it
  _startDeadline(force = false) {
    if (!this.active || this._gaveUp || this._delivered) return
    if (this._timer && !force) return
    clearTimeout(this._timer)
    this._timer = null
    if (document.visibilityState === 'hidden') return
    this._timer = setTimeout(() => {
      this._timer = null
      if (this._delivered) return
      gaveUpFor = this._account
      this._token += 1
      this._keepHeight()
      this._gaveUp = true
      this._waiting = false
    }, TIME_LIMIT)
  }

  // Once delivered, no visibilitychange starts another deadline; only a real
  // new start (_maybeStart, a new account) does
  _finishDeadline() {
    this._delivered = true
    clearTimeout(this._timer)
    this._timer = null
  }

  // A new account or linked person, or changed data, begins again
  _restart() {
    this._started = ''
    this._token += 1
    this._startDeadline(document.visibilityState === 'hidden')
    this._maybeStart()
  }

  // Once a picture has loaded, its frame follows the picture: a picture close
  // to the frame fills it, any other shows whole on the neutral ground
  _fitPictures() {
    this.renderRoot
      .querySelectorAll('.frame[data-kind]:not([data-fitted])')
      .forEach(frame => this._fit(frame))
  }

  async _fit(frame) {
    frame.setAttribute('data-fitted', '')
    const element = frame.querySelector('grampsjs-img')
    if (!element) return
    await element.updateComplete
    const img = element.renderRoot?.querySelector('img')
    if (!img) return
    const apply = () => {
      if (!img.naturalWidth || !img.naturalHeight) return
      const ratio = img.naturalWidth / img.naturalHeight
      const {kind} = frame.dataset
      let fit = close(ratio, LEAD_RATIO) ? 'cover' : 'contain'
      if (kind === 'face') {
        if (!close(ratio, LEAD_RATIO)) {
          // part of the face crop would be cut: a square one instead
          frame.style.aspectRatio = '1'
          element.square = true
          fit = 'cover'
        }
      } else if (kind === 'lead' && ratio > 1) {
        frame.style.aspectRatio = String(ratio)
        frame.style.width = '100%'
        fit = 'cover'
      }
      img.style.objectFit = fit
      frame.setAttribute('data-fit', fit)
    }
    if (img.complete && img.naturalWidth) apply()
    else img.addEventListener('load', apply, {once: true})
  }

  // A picture that did not load: grampsjs-img tries once more by itself after
  // a token refresh, so a failure counts only when that did not help
  _watchPictures() {
    this._watchers.forEach((w, el) => {
      if (el.isConnected) return
      clearTimeout(w.timer)
      w.off?.()
      this._watchers.delete(el)
    })
    this.renderRoot
      .querySelectorAll('grampsjs-img[data-role]:not([data-watched])')
      .forEach(el => this._watch(el))
  }

  async _watch(el) {
    el.setAttribute('data-watched', '')
    const w = {
      el,
      kind: el.dataset.role,
      media: el.dataset.media,
      state: 'init',
      timer: null,
    }
    this._watchers.set(el, w)
    await el.updateComplete
    const root = el.renderRoot
    if (!root || this._watchers.get(el) !== w) return
    const isImg = e => e.target instanceof HTMLImageElement
    const onLoad = e => {
      if (!isImg(e) || w.state === 'failed') return
      clearTimeout(w.timer)
      w.state = 'ok'
      el.removeAttribute('data-wait')
      if (w.kind !== 'face') this._countPicture(w.media)
    }
    const onError = e => {
      if (!isImg(e) || w.state === 'failed' || w.state === 'wait') return
      if (w.state === 'retry') {
        this._fail(w)
        return
      }
      w.state = 'wait'
      el.setAttribute('data-wait', '')
      w.timer = setTimeout(() => this._fail(w), REFRESH_WAIT)
    }
    root.addEventListener('load', onLoad, true)
    root.addEventListener('error', onError, true)
    w.off = () => {
      root.removeEventListener('load', onLoad, true)
      root.removeEventListener('error', onError, true)
    }
  }

  _fail(w) {
    clearTimeout(w.timer)
    w.state = 'failed'
    w.off?.()
    this._watchers.delete(w.el)
    if (w.kind === 'lead') {
      const lead = this._view && this._leadOf(this._view)
      if (lead?.media === w.media) this._leadIndex += 1
    } else {
      this._failed = new Set([...this._failed, w.media])
    }
  }

  // Once the new content has its size
  _letGo() {
    if (!this.style.minHeight || this.renderRoot.querySelector('.reserve')) {
      return
    }
    this.getBoundingClientRect()
    this.style.minHeight = ''
  }

  // The lead of a busy reader keeps the reserved height: its lines wrap only
  // as far as the space allows
  _fitHeld() {
    const box = this.renderRoot.querySelector('.held[data-lead]')
    if (!box || box.dataset.fitted === box.dataset.lead) return
    box.dataset.fitted = box.dataset.lead
    const limit = this._reserveHeight
    const set = (el, n) => {
      el.dataset.lines = String(n)
      el.style.webkitLineClamp = String(n)
    }
    box.querySelectorAll('.relation, .name, .years').forEach(el => set(el, 1))
    const name = box.querySelector('.name')
    if (!name) return
    for (let n = 2; n <= 4; n += 1) {
      set(name, n)
      if (box.scrollHeight > limit + 1) {
        set(name, n - 1)
        break
      }
    }
  }

  _maybeStart() {
    const identity = this._identity
    if (!this.active || !identity || identity === this._started) return
    if (document.visibilityState === 'hidden') return
    if (this._gaveUp) return
    this._started = identity
    this._token += 1
    this._view = null
    this._expanded = false
    this._failed = new Set()
    this._leadIndex = 0
    this._held = false
    this._waiting = true
    this._delivered = false
    this._startDeadline()
    this._run(identity, this._token)
  }

  async _run(identity, token) {
    const live = () => token === this._token && identity === this._identity
    let view = null
    let seen = null
    try {
      if (this.appState.linkedPerson === null && !(await this._unlinked())) {
        if (!live()) return
      } else if (visit?.identity === identity) {
        view = visit.view
      } else {
        await nextFrame()
        await nextFrame()
        await idle()
        if (!live()) return
        const built = await this._build(identity, live)
        if (!live()) return
        view = built?.view ?? null
        seen = built?.seen ?? null
        if (view) {
          visit = {identity, view}
        }
      }
    } catch {
      view = null
    }
    if (!live()) return
    this._finishDeadline()
    this._deliver(view, seen)
  }

  // A reader who is busy gets the result without any change of height
  _deliver(view, seen) {
    this._keepHeight()
    this._seen = seen
    this._waiting = false
    this._view = view
    if (view && !this._held) this._countStories()
  }

  // For a busy reader the reserved height stays, whatever comes
  _keepHeight() {
    const reserve = this.renderRoot.querySelector('.reserve')
    const height = reserve ? reserve.getBoundingClientRect().height : 0
    this._held = this._busy && height > 0
    this._reserveHeight = this._held ? height : 0
    // WebKit lays the page out between the old content and the new. A page that
    // is short for that moment loses its place, so this element stays as high.
    if (this._held) {
      this.style.minHeight = `${this.getBoundingClientRect().height}px`
    }
    // How far down the lead of the reserved space goes, its heading left out
    const frame = reserve?.querySelector('.frame')
    const end = reserve?.querySelector('.years')
    this._reserveLead =
      this._held && frame && end
        ? end.getBoundingClientRect().bottom - frame.getBoundingClientRect().top
        : 0
  }

  // What was drawn is counted as seen; a picture only once it has loaded
  _countStories() {
    const view = this._view
    if (!this._seen || !view) return
    const handles = [...view.stories, ...view.storiesWider].map(
      s => s.event.handle
    )
    if (handles.length) {
      addSeen(this.appState.auth, {
        stories: handles,
        all: {stories: this._seen.stories},
      })
    }
  }

  _countPicture(media) {
    if (!this._seen) return
    this._queue = [...(this._queue ?? []), media]
    clearTimeout(this._seenTimer)
    this._seenTimer = setTimeout(() => this._flushSeen(), 300)
  }

  _flushSeen() {
    clearTimeout(this._seenTimer)
    this._seenTimer = null
    if (!this._queue?.length || !this._seen) return
    const pictures = this._queue
    this._queue = []
    addSeen(this.appState.auth, {
      pictures,
      all: {pictures: this._seen.pictures},
    })
  }

  // A null link may only mean that a request failed: ask the server once
  // more, and go on only when it answers that no person is linked
  async _unlinked() {
    try {
      const result = await this.appState.apiGet('/api/users/-/', {
        background: true,
      })
      const data = result && 'data' in result ? result.data : null
      return !!data && typeof data === 'object' && !data.person_handle
    } catch {
      return false
    }
  }

  _cached(identity) {
    try {
      const data = JSON.parse(sessionStorage.getItem(CACHE_KEY))
      return data?.identity === identity && data.derived && data.tags
        ? data
        : null
    } catch {
      return null
    }
  }

  async _get(url) {
    const result = await fetchList(this.appState.apiGet, url, {
      background: true,
    })
    if (!result || !('data' in result)) throw new Error('request failed')
    return result.data
  }

  async _derive(identity) {
    const cached = this._cached(identity)
    if (cached) {
      return {derived: cached.derived, tags: cached.tags, fromCache: true}
    }
    const [people, families, tagList] = await Promise.all(
      [PEOPLE_URL, FAMILIES_URL, TAGS_URL].map(url => this._get(url))
    )
    const tags = tagHandles(tagList)
    const [stories, media] = tags.home
      ? await Promise.all([this._get(STORIES_URL), this._get(MEDIA_URL)])
      : [[], []]
    const me = this.appState.linkedPerson?.handle ?? null
    const derived = deriveHome({people, families, stories, media, me, tags})
    if (tags.home) {
      try {
        sessionStorage.setItem(
          CACHE_KEY,
          JSON.stringify({identity, derived: slim(derived), tags})
        )
      } catch {
        // storage may be full
      }
    }
    return {derived, tags, fromCache: false}
  }

  async _build(identity, live) {
    const {derived, tags, fromCache} = await this._derive(identity)
    if (!live() || !tags.home) return null
    const {auth} = this.appState
    const picked = pickVisit(derived, readSeen(auth))
    const storyList = [...picked.stories, ...picked.storiesWider]
    const handles = [
      ...picked.leads.map(p => p.person),
      ...picked.pictures.map(p => p.person),
      ...storyList.flatMap(s => faceFirst(s).slice(0, NAMES)),
    ]
    const unique = [...new Set(handles.filter(Boolean))]
    const lang = this.appState.i18n?.lang || 'en'
    const eventHandles = storyList.map(s => s.event.handle)
    const mediaHandles = [
      ...picked.leads.map(p => p.media),
      ...picked.pictures.map(p => p.media),
      ...storyList.flatMap(s => Object.values(s.faces ?? {}).map(f => f.media)),
    ]
    const [people, events, media] = await Promise.all([
      unique.length ? this._get(detailsUrl(unique, lang)) : [],
      fromCache && eventHandles.length
        ? this._get(
            `${STORIES_URL.split('?')[0]}?handles=${eventHandles.join(
              ','
            )}&extend=note_list,tag_list&profile=participants`
          )
        : null,
      fromCache && mediaHandles.length
        ? this._get(
            `/api/media/?handles=${[...new Set(mediaHandles)].join(
              ','
            )}&extend=tag_list`
          )
        : null,
    ])
    if (!live()) return null
    const byHandle = new Map(people.map(person => [person.handle, person]))
    const view = this._compose(picked, byHandle, events, media, tags)
    if (!view) return null
    return {
      view,
      seen: {
        pictures: [...derived.own.pictures, ...derived.wider.pictures].map(
          p => p.media
        ),
        stories: [...derived.own.stories, ...derived.wider.stories].map(
          s => s.event.handle
        ),
      },
    }
  }

  // What shows: only what is known for sure
  _compose(picked, people, events, mediaList, tags) {
    const eventsBy = events && new Map(events.map(e => [e.handle, e]))
    const mediaBy = mediaList && new Map(mediaList.map(m => [m.handle, m]))
    const pictureOk = picture => {
      if (!mediaBy) return true
      const record = mediaBy.get(picture.media)
      return (
        !!record &&
        String(record.mime ?? '').startsWith('image/') &&
        hasTag(record, tags.home) &&
        (!picture.lead || hasTag(record, tags.lead))
      )
    }
    const named = picture => {
      const person = people.get(picture.person)
      return person && personProfileName(person.profile, {unnamed: ''})
        ? person
        : null
    }
    // the lead of an unlinked reader or of the wider family: born by 1930
    const wider = picked.picturesWider || !this.appState.linkedPerson?.handle
    const leadPictures = picked.leads
      .filter(
        p =>
          pictureOk(p) &&
          named(p) &&
          leadAllowed(named(p), undefined, wider ? {bornBy: BORN_BY} : {})
      )
      .slice(0, LEADS)
    const used = new Set(leadPictures[0] ? [leadPictures[0].person] : [])
    const pictures = []
    picked.pictures.forEach(picture => {
      const person = named(picture)
      if (pictures.length >= SMALL_PICTURES || !person) return
      if (used.has(picture.person) || !pictureOk(picture)) return
      if (picture.descendant && hasDied(person)) return
      used.add(picture.person)
      pictures.push(picture)
    })
    const toCard = story => {
      const event = eventsBy ? eventsBy.get(story.event.handle) : story.event
      if (!event || !hasTag(event, tags.home)) return null
      const text = storyText(event)
      const excerpt = storyExcerpt(text)
      if (!excerpt) return null
      const ordered = faceFirst(story)
      const handles = ordered.slice(0, NAMES)
      const names = handles
        .map(h => people.get(h))
        .filter(Boolean)
        .map(p => personProfileName(p.profile, {unnamed: ''}))
        .filter(Boolean)
      const faceOk = face => {
        if (!mediaBy) return true
        const record = mediaBy.get(face.media)
        return (
          !!record &&
          String(record.mime ?? '').startsWith('image/') &&
          hasTag(record, tags.home)
        )
      }
      const faces = ordered
        .filter(h => story.faces?.[h] && faceOk(story.faces[h]))
        .slice(0, FACES)
        .map(h => ({...story.faces[h], person: h}))
      return {
        event,
        title: String(event.description ?? '').trim(),
        excerpt,
        repeats: !text || text === String(event.description ?? '').trim(),
        names,
        more: Math.max(0, story.people.length - handles.length),
        faces,
        handle: story.event.handle,
      }
    }
    const stories = picked.stories.map(toCard).filter(Boolean)
    const storiesWider = picked.storiesWider.map(toCard).filter(Boolean)
    const item = picture => {
      const person = people.get(picture.person)
      return {
        ...picture,
        id: person.gramps_id,
        name: personProfileName(person.profile, {unnamed: ''}),
        years: lifeYears(person),
        relation:
          picture.ancestor && picture.up
            ? relationKey(picture.up, sexOf(person))
            : '',
      }
    }
    const leads = leadPictures.map(item)
    const small = pictures.map(item)
    if (
      !leads.length &&
      !small.length &&
      !stories.length &&
      !storiesWider.length
    ) {
      return null
    }
    return {
      leads,
      pictures: small,
      picturesWider: picked.picturesWider,
      stories,
      storiesWider,
    }
  }

  // Whether something new can still find its place: nothing is on the screen yet,
  // and nobody has scrolled or touched
  get isOnItsWay() {
    return !this._delivered && !this._gaveUp && !this._busy
  }

  // What stands inside this element, such as a button, comes right below the
  // first large picture, or last if there is none.
  render() {
    if (this._view) {
      return this._held
        ? this._renderHeld(this._view)
        : this._renderView(this._view)
    }
    if (this._held) return this._renderQuiet()
    const unknown = this.appState?.linkedPerson === undefined
    return (this._waiting || unknown) && !this._gaveUp
      ? this._renderReserve()
      : html`<slot></slot>`
  }

  // The size of a finished lead, so that nothing moves when it arrives
  _renderReserve() {
    return html`<div class="reserve">
      <div class="bar"></div>
      <div class="frame"></div>
      <div class="line relation"></div>
      <div class="line name"></div>
      <div class="line years"></div>
      <slot></slot>
      <div class="line more"></div>
    </div>`
  }

  // Nothing will come: the page background only, and the height
  _renderQuiet() {
    return html`<div class="quiet" style="height: ${this._reserveHeight}px">
      <slot></slot>
    </div>`
  }

  _leadOf(view) {
    return view.leads[this._leadIndex] ?? null
  }

  _smallOf(view, lead) {
    return view.pictures.filter(
      p => !this._failed.has(p.media) && p.person !== lead?.person
    )
  }

  _renderHeld(view) {
    const lead = this._leadOf(view)
    const small = this._smallOf(view, lead)
    const hasRest =
      small.length > 0 ||
      view.stories.length > 0 ||
      view.storiesWider.length > 0
    if (!lead && !hasRest) return this._renderQuiet()
    const style = `min-height: ${this._reserveHeight}px`
    if (this._expanded && !lead) {
      return html`<div class="held full" style="${style}">
        ${this._renderView(view)}
      </div>`
    }
    const heading = html`<h2 id="pictures-title">
      ${view.picturesWider
        ? this._('From the wider family')
        : this._('Your family')}
    </h2>`
    return html`<section
      class="held"
      style="${style}"
      aria-labelledby="pictures-title"
      data-lead="${lead ? lead.media : nothing}"
    >
      ${heading} ${lead ? this._renderLead(lead, true) : nothing}
      <slot></slot>
      ${this._expanded
        ? html`<div class="rest">
            ${small.length
              ? html`<div class="album">
                  <div class="mosaic">
                    ${small.map(picture => this._renderSmall(picture))}
                  </div>
                </div>`
              : nothing}
            ${this._renderStories(view.stories, 'Stories from your family')}
            ${this._renderStories(
              view.storiesWider,
              'Stories from the wider family'
            )}
          </div>`
        : html`<button type="button" class="more" @click="${this._more}">
            ${this._('See more pictures and stories')}
          </button>`}
    </section>`
  }

  _more() {
    this._focusRest = true
    this._expanded = true
    this._countStories()
  }

  _renderView(view) {
    const {picturesWider, stories, storiesWider} = view
    const lead = this._leadOf(view)
    const pictures = this._smallOf(view, lead)
    return html`
      ${lead || pictures.length
        ? html`<section aria-labelledby="pictures-title">
            <h2 id="pictures-title">
              ${picturesWider
                ? this._('From the wider family')
                : this._('Your family')}
            </h2>
            <div class="album ${lead ? 'has-lead' : ''}">
              ${lead ? this._renderLead(lead) : nothing}
              <div class="mosaic">
                ${pictures.map(picture => this._renderSmall(picture))}
              </div>
            </div>
          </section>`
        : nothing}
      ${this._renderStories(stories, 'Stories from your family')}
      ${this._renderStories(storiesWider, 'Stories from the wider family')}
      ${lead ? nothing : html`<slot></slot>`}
    `
  }

  _yearsLine(item) {
    const family = item.others > 0 ? this._('and family') : ''
    return item.years && family
      ? `${item.years}, ${family}`
      : item.years || family
  }

  _renderLead(lead, held = false) {
    const line = this._yearsLine(lead)
    const lines = held ? 'clamp' : ''
    return keyed(
      lead.media,
      html`<figure
        class="lead"
        style=${held ? `min-height: ${this._reserveLead}px` : nothing}
      >
        <a
          class="picture"
          href="/person/${lead.id}"
          aria-label="${held
            ? [this._(lead.relation || ''), lead.name, line]
                .filter(Boolean)
                .join(', ')
            : nothing}"
        >
          <div class="frame" data-kind="${held ? 'lead-held' : 'lead'}">
            <grampsjs-img
              data-role="lead"
              data-media="${lead.media}"
              handle="${lead.media}"
              size="600"
              mime="${lead.mime}"
              checksum="${lead.checksum}"
              cover
            ></grampsjs-img>
          </div>
          ${lead.relation
            ? html`<p class="relation ${lines}">${this._(lead.relation)}</p>`
            : nothing}
          <span class="name ${lines}">${lead.name}</span>
          ${line ? html`<span class="years ${lines}">${line}</span>` : nothing}
        </a>
        ${held ? nothing : html`<slot></slot>`}
      </figure>`
    )
  }

  _renderSmall(picture) {
    const face = Array.isArray(picture.rect) && picture.rect.length === 4
    const line = this._yearsLine(picture)
    return keyed(
      picture.media,
      html`<figure class="small">
        <a class="picture" href="/person/${picture.id}">
          <div class="frame" data-kind="${face ? 'face' : 'small'}">
            <grampsjs-img
              data-role="small"
              data-media="${picture.media}"
              handle="${picture.media}"
              size="300"
              mime="${picture.mime}"
              checksum="${picture.checksum}"
              .rect="${face ? picture.rect : []}"
              cover
            ></grampsjs-img>
          </div>
          <span class="name">${picture.name}</span>
          ${line ? html`<span class="years">${line}</span>` : nothing}
        </a>
      </figure>`
    )
  }

  _renderStories(stories, title) {
    if (!stories.length) return nothing
    const id = title.replace(/\W+/g, '-')
    return html`<section aria-labelledby="${id}">
      <h2 id="${id}">${this._(title)}</h2>
      <div class="stories">
        ${stories.map(story => this._renderStory(story))}
      </div>
    </section>`
  }

  _withLine({names, more}) {
    if (!names.length) return ''
    const list = new Intl.ListFormat(this.appState.i18n?.lang || 'en', {
      type: 'conjunction',
    }).format(names)
    return more > 0
      ? this._('With %s and %s more', names.join(', '), String(more))
      : this._('With %s', list)
  }

  _renderStory(story) {
    const line = this._withLine(story)
    const faces = story.faces.filter(f => !this._failed.has(f.media))
    return html`<article class="story">
      ${faces.length
        ? html`<div class="faces">
            ${faces.map(
              face => html`<grampsjs-img
                data-role="face"
                data-media="${face.media}"
                handle="${face.media}"
                size="64"
                mime="${face.mime}"
                checksum="${face.checksum}"
                .rect="${face.rect ?? []}"
                circle
                square
                cover
              ></grampsjs-img>`
            )}
          </div>`
        : nothing}
      ${story.title && !story.repeats ? html`<h3>${story.title}</h3>` : nothing}
      <p class="excerpt">${story.excerpt}</p>
      ${line ? html`<p class="with">${line}</p>` : nothing}
      <a class="story-link" href="/event/${story.event.gramps_id}"
        >${this._('Read the story')}</a
      >
    </article>`
  }
}

window.customElements.define('grampsjs-personal-home', GrampsjsPersonalHome)
