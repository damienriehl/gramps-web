import {css, html} from 'lit'
import {mdiStar} from '@mdi/js'

import {sharedStyles} from '../SharedStyles.js'
import {displayDate} from '../displayDate.js'
import {countPage} from '../pageCounts.js'
import {isStory, storyClip, storyParagraphs} from '../stories.js'
import {GrampsjsConnectedComponent} from './GrampsjsConnectedComponent.js'
import {participantRefRows} from './GrampsjsParticipants.js'
import './GrampsjsIcon.js'
import './GrampsjsVoiceClip.js'

// One story in the details of a place: its title, its text and its people.
export class GrampsjsMapStory extends GrampsjsConnectedComponent {
  static get styles() {
    return [
      sharedStyles,
      css`
        :host {
          display: block;
          margin-block: 16px;
          padding-inline-start: 14px;
          border-inline-start: 3px solid var(--md-sys-color-primary);
          font-size: 16px;
          line-height: 1.5;
          overflow-wrap: anywhere;
        }

        h3 {
          display: flex;
          gap: 6px;
          margin: 0;
          font-family: var(--grampsjs-body-font-family);
          font-size: 18px;
          font-weight: 600;
          line-height: 1.3;
        }

        grampsjs-icon {
          flex: none;
        }

        .date {
          margin: 2px 0 0;
          font-size: 14px;
          color: var(--md-sys-color-on-surface-variant);
        }

        p {
          margin: 8px 0;
        }

        a {
          display: inline-block;
          padding-block: 4px;
        }
      `,
    ]
  }

  static get properties() {
    return {
      handle: {type: String},
      title: {type: String},
    }
  }

  constructor() {
    super()
    this.handle = ''
    this.title = ''
    // The shared observer sets active when the card enters the viewport.
    // Its initial value is true even for cards below the fold.
    this.active = false
  }

  updated(changed) {
    super.updated(changed)
    const event = this._data?.data
    if (
      this.isConnected &&
      this.active &&
      !this.loading &&
      !this.error &&
      this.appState.path?.page === 'map' &&
      event?.handle === this.handle &&
      isStory(event)
    ) {
      countPage(this.appState, 'story', this.handle)
    }
  }

  getUrl() {
    if (!this.handle) return ''
    const lang = this.appState?.i18n?.lang || 'en'
    return `/api/events/${this.handle}?extend=note_list,media_list&profile=all&locale=${lang}`
  }

  renderContent() {
    const event = this._data?.data
    if (!event) return ''
    const people = participantRefRows(event.profile?.participants, [], '')
    const date = displayDate(event.profile?.date ?? '')
    const clip = storyClip(event.extended?.media)
    return html`
      ${this._renderTitle(event.description)}
      ${date ? html`<p class="date">${date}</p>` : ''}
      ${storyParagraphs(event.extended?.notes).map(
        text => html`<p>${text}</p>`
      )}
      ${clip
        ? html`<grampsjs-voice-clip
            handle="${clip.handle}"
            speaker="${clip.speaker}"
            seconds="${clip.seconds}"
            .appState="${this.appState}"
          ></grampsjs-voice-clip>`
        : ''}
      ${people.length
        ? html`<p id="people">
            ${this._('People in this story:')}
            ${people.map(
              ({title, path}, index) =>
                html`${index ? ', ' : ''}<a href="/${path}"
                    >${title || this._('Unknown')}</a
                  >`
            )}
          </p>`
        : ''}
    `
  }

  _renderTitle(title) {
    return html`<h3>
      <grampsjs-icon
        path=${mdiStar}
        color="var(--md-sys-color-primary)"
        height="22"
        width="22"
        aria-hidden="true"
      ></grampsjs-icon>
      ${title || this._('Story')}
    </h3>`
  }

  renderLoading() {
    return this._renderTitle(this.title)
  }
}

window.customElements.define('grampsjs-map-story', GrampsjsMapStory)
