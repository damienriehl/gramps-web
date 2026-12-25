/*
The top of the Home of a signed-in relative: one large photograph of a relative
who has died, a few smaller ones, and up to three stories from the family.
Whatever is unsure is left out.
*/

import {LitElement, css, html, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {sharedStyles} from '../SharedStyles.js'
import {joinAccountKey} from '../companionJoin.js'
import {personProfileName} from '../personName.js'
import {
  HOME_TAG,
  LEAD_TAG,
  FAMILIES_URL,
  MEDIA_URL,
  PEOPLE_URL,
  STORIES_URL,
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
} from '../personalHome.js'
import './GrampsjsImg.js'

const CACHE_KEY = 'grampsjs_personal_home_derived'
const TIME_LIMIT = 8000
const SMALL_PICTURES = 5
const FACES = 3
const NAMES = 3

// The choice of this page load, so that Back shows the same pictures
let visit = null

const forget = () => {
  visit = null
  try {
    sessionStorage.removeItem(CACHE_KEY)
  } catch {
    // storage may be off
  }
}

// A sign-out on another page clears what Home remembers, mounted or not
window.addEventListener('local-data:cleared', () => {
  forget()
  clearSeen()
})

const LEAD_RATIO = 3 / 4
const CLOSE = 0.06
const close = (a, b) => Math.abs(a / b - 1) <= CLOSE

// People with a face first, the others in their order
const faceFirst = story => [
  ...story.people.filter(h => story.faces?.[h]),
  ...story.people.filter(h => !story.faces?.[h]),
]

const hasTag = (record, tag) =>
  (record?.extended?.tags ?? []).some(({name}) => name === tag)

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
      _view: {state: true},
      _waiting: {state: true},
      _gaveUp: {state: true},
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
          height: 20px;
          margin-top: 8px;
        }

        .reserve .name {
          width: 60%;
          height: 34px;
        }

        .reserve .years {
          width: 40%;
          height: 22px;
        }

        @container (min-width: 700px) {
          .reserve .frame {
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
    this._view = null
    this._waiting = false
    this._token = 0
    this._started = ''
    this._timer = null
    this._gaveUp = false
    this._handleReset = () => this._restart()
    this._handleChanged = () => {
      forget()
      this._restart()
    }
    this._handleVisible = () => this._maybeStart()
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('local-data:cleared', this._handleReset)
    window.addEventListener('db:changed', this._handleChanged)
    document.addEventListener('visibilitychange', this._handleVisible)
    this._maybeStart()
  }

  disconnectedCallback() {
    window.removeEventListener('local-data:cleared', this._handleReset)
    window.removeEventListener('db:changed', this._handleChanged)
    document.removeEventListener('visibilitychange', this._handleVisible)
    clearTimeout(this._timer)
    clearTimeout(this._holdTimer)
    this._holdTimer = null
    this._token += 1
    // coming back starts again
    this._started = ''
    this._waiting = false
    super.disconnectedCallback()
  }

  get _identity() {
    const {auth, linkedPerson} = this.appState ?? {}
    if (linkedPerson === undefined) return ''
    return JSON.stringify([joinAccountKey(auth), linkedPerson?.handle ?? null])
  }

  updated() {
    if (this._identity !== this._started) this._maybeStart()
    this._holdReserve()
    this._fitPictures()
  }

  // The reserve of a reader whose link is not known waits for a while only
  _holdReserve() {
    const unknown = this.appState?.linkedPerson === undefined
    if (unknown && !this._holdTimer && !this._gaveUp) {
      this._holdTimer = setTimeout(() => {
        this._gaveUp = true
      }, TIME_LIMIT)
    } else if (!unknown && this._holdTimer) {
      clearTimeout(this._holdTimer)
      this._holdTimer = null
    }
  }

  // A new account or linked person, or changed data, begins again
  _restart() {
    this._started = ''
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

  _maybeStart() {
    const identity = this._identity
    if (!identity || identity === this._started) return
    if (document.visibilityState === 'hidden') return
    this._started = identity
    this._token += 1
    clearTimeout(this._timer)
    this._view = null
    this._waiting = true
    this._run(identity, this._token)
  }

  async _run(identity, token) {
    const live = () => token === this._token && identity === this._identity
    this._timer = setTimeout(() => {
      this._token += 1
      this._waiting = false
    }, TIME_LIMIT)
    try {
      if (visit?.identity === identity) {
        this._view = visit.view
      } else {
        await nextFrame()
        await nextFrame()
        await idle()
        if (!live()) return
        const view = await this._build(identity, live)
        if (!live()) return
        this._view = view
        if (view) {
          visit = {identity, view}
        }
      }
    } catch {
      if (live()) this._view = null
    }
    if (live()) {
      clearTimeout(this._timer)
      this._waiting = false
    }
  }

  _cached(identity) {
    try {
      const data = JSON.parse(sessionStorage.getItem(CACHE_KEY))
      return data?.identity === identity ? data.derived : null
    } catch {
      return null
    }
  }

  async _get(url) {
    const result = await this.appState.apiGet(url, {background: true})
    if (!result || !('data' in result)) throw new Error('request failed')
    return result.data
  }

  async _derive(identity) {
    const cached = this._cached(identity)
    if (cached) return {derived: cached, fromCache: true}
    const [people, families, stories, media] = await Promise.all(
      [PEOPLE_URL, FAMILIES_URL, STORIES_URL, MEDIA_URL].map(url =>
        this._get(url)
      )
    )
    const me = this.appState.linkedPerson?.handle ?? null
    const derived = deriveHome({people, families, stories, media, me})
    try {
      sessionStorage.setItem(
        CACHE_KEY,
        JSON.stringify({identity, derived: slim(derived)})
      )
    } catch {
      // storage may be full
    }
    return {derived, fromCache: false}
  }

  async _build(identity, live) {
    const {derived, fromCache} = await this._derive(identity)
    if (!live()) return null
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
    const view = this._compose(picked, byHandle, events, media)
    if (view) {
      addSeen(auth, {
        pictures: [view.lead, ...view.pictures]
          .filter(Boolean)
          .map(p => p.media),
        stories: [...view.stories, ...view.storiesWider].map(
          s => s.event.handle
        ),
        all: {
          pictures: [...derived.own.pictures, ...derived.wider.pictures].map(
            p => p.media
          ),
          stories: [...derived.own.stories, ...derived.wider.stories].map(
            s => s.event.handle
          ),
        },
      })
    }
    return view
  }

  // What shows: only what is known for sure
  _compose(picked, people, events, mediaList) {
    const eventsBy = events && new Map(events.map(e => [e.handle, e]))
    const mediaBy = mediaList && new Map(mediaList.map(m => [m.handle, m]))
    const pictureOk = picture => {
      if (!mediaBy) return true
      const record = mediaBy.get(picture.media)
      return (
        !!record &&
        String(record.mime ?? '').startsWith('image/') &&
        hasTag(record, HOME_TAG) &&
        (!picture.lead || hasTag(record, LEAD_TAG))
      )
    }
    const named = picture => {
      const person = people.get(picture.person)
      return person && personProfileName(person.profile, {unnamed: ''})
        ? person
        : null
    }
    const leadPicture = picked.leads.find(
      p => pictureOk(p) && named(p) && leadAllowed(named(p))
    )
    const used = new Set(leadPicture ? [leadPicture.person] : [])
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
      if (!event || !hasTag(event, HOME_TAG)) return null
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
      const faces = ordered
        .filter(h => story.faces?.[h])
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
    const lead = leadPicture ? item(leadPicture) : null
    const small = pictures.map(item)
    if (!lead && !small.length && !stories.length && !storiesWider.length) {
      return null
    }
    return {
      lead,
      pictures: small,
      picturesWider: picked.picturesWider,
      stories,
      storiesWider,
    }
  }

  render() {
    if (this._view) return this._renderView(this._view)
    const unknown = this.appState?.linkedPerson === undefined
    return (this._waiting || unknown) && !this._gaveUp
      ? this._renderReserve()
      : nothing
  }

  // The size of a finished lead, so that nothing moves when it arrives
  _renderReserve() {
    return html`<div class="reserve" aria-hidden="true">
      <div class="bar"></div>
      <div class="frame"></div>
      <div class="line relation"></div>
      <div class="line name"></div>
      <div class="line years"></div>
    </div>`
  }

  _renderView({lead, pictures, picturesWider, stories, storiesWider}) {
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
    `
  }

  _yearsLine(item) {
    const family = item.others > 0 ? this._('and family') : ''
    return item.years && family
      ? `${item.years}, ${family}`
      : item.years || family
  }

  _renderLead(lead) {
    const line = this._yearsLine(lead)
    return keyed(
      lead.media,
      html`<figure class="lead">
        <a class="picture" href="/person/${lead.id}">
          <div class="frame" data-kind="lead">
            <grampsjs-img
              handle="${lead.media}"
              size="600"
              mime="${lead.mime}"
              checksum="${lead.checksum}"
              cover
            ></grampsjs-img>
          </div>
          ${lead.relation
            ? html`<p class="relation">${this._(lead.relation)}</p>`
            : nothing}
          <span class="name">${lead.name}</span>
          ${line ? html`<span class="years">${line}</span>` : nothing}
        </a>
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
    return html`<article class="story">
      ${story.faces.length
        ? html`<div class="faces">
            ${story.faces.map(
              face => html`<grampsjs-img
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
