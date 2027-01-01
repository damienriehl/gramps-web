import {isGuestIdentity} from '../companionJoin.js'
import {css, html} from 'lit'

import {mdiOpenInNew} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {fireEvent} from '../util.js'
import '@material/web/button/filled-tonal-button.js'
import {docUrl} from '../docs.js'
import {lockMeaning} from '../objectRender.js'
import {canOpenPage} from '../routing.js'
import {companionRequest} from '../companionApi.js'
import {photoCropAction} from '../photoCrop.js'

const photoHelp =
  'Open the person’s page and tap “Add a photo.” On your own page, tap “Add my picture.” Photos of you and your close family appear right away. For relatives who have died, one other relative confirms the photo first. You can take back your own photos at any time.'
const cropHelp =
  'If the crop window opens, frame the face for the main picture or choose “Use whole photo.”'

export class GrampsjsViewHelp extends GrampsjsView {
  static get properties() {
    return {
      ...super.properties,
      _photoHelpEnabled: {state: true},
      _cropHelpEnabled: {state: true},
    }
  }

  willUpdate(changed) {
    const {auth, dbInfo, linkedPerson, permissions} = this.appState
    const session = permissions?.canViewPrivate && (auth?.session ?? auth)
    const person = linkedPerson?.handle || dbInfo?.default_person
    const picture = linkedPerson?.media_list?.[0]?.ref
    if (
      changed.has('active') ||
      session !== this._photoHelpRequest?.session ||
      person !== this._photoHelpRequest?.person ||
      picture !== this._photoHelpRequest?.picture
    ) {
      this._photoHelpRequest = {session, person, picture}
      this._photoHelpEnabled = false
      this._cropHelpEnabled = false
      if (session && person) this._loadPhotoHelp(auth, this._photoHelpRequest)
    }
  }

  async _loadPhotoHelp(auth, request) {
    const options = await companionRequest(
      auth,
      `/photos/options?person=${encodeURIComponent(request.person)}`,
      {signal: AbortSignal.timeout(10000)}
    ).catch(() => null)
    if (request !== this._photoHelpRequest || !this.active) return
    this._photoHelpEnabled = options?.enabled === true
    if (!this._photoHelpEnabled || !request.picture) return
    const result = await companionRequest(
      auth,
      `/photos/media/${encodeURIComponent(request.picture)}`,
      {signal: AbortSignal.timeout(10000)}
    ).catch(() => null)
    if (request === this._photoHelpRequest && this.active)
      this._cropHelpEnabled = Boolean(
        result?.photo?.people?.some(
          link => link.handle === request.person && photoCropAction(link)
        )
      )
  }

  static get styles() {
    return [
      super.styles,
      css`
        .button-container {
          display: flex;
          flex-wrap: wrap;
          gap: 0.5em;
        }

        /* large text on a phone */
        md-filled-tonal-button {
          max-width: 100%;
          box-sizing: border-box;
        }

        dl {
          max-width: 40rem;
          line-height: 1.5;
          overflow-wrap: anywhere;
        }

        dt {
          font-weight: var(--grampsjs-font-weight-heading);
        }

        dd {
          margin: 4px 0 24px;
        }

        .credits {
          max-width: 40rem;
          line-height: 1.5;
        }

        .credits a {
          text-decoration: underline;
        }
      `,
    ]
  }

  // The manuals are for people who run the software. Relatives get short
  // answers to what they ask.
  _renderFamilyHelp() {
    const answers = [
      [
        'Find someone',
        'Open Search and type a name. Parts of a name and married names work too.',
      ],
      [
        'Move around the tree',
        'Open Family tree to see parents and children. Tap a person to read more.',
      ],
      ...(isGuestIdentity(this.appState)
        ? []
        : [
            [
              'Add or correct something',
              "Open the person's page and press the button to suggest a change. Relatives and admins check it before the tree changes.",
            ],
            ...(this._photoHelpEnabled ? [['Add a photo', photoHelp]] : []),
            ['Why some records have a lock', lockMeaning],
          ]),
      ['Ask for help', 'Contact the relative who invited you.'],
    ]
    return html`<dl>
      ${answers.map(
        ([question, answer]) => html`<dt>${this._(question)}</dt>
          <dd>
            ${this._(answer)}
            ${answer === photoHelp && this._cropHelpEnabled
              ? this._(cropHelp)
              : ''}
          </dd>`
      )}
      ${canOpenPage(this.appState, 'map')
        ? html`<dt>${this._('About the maps')}</dt>
            <dd class="credits">${this._renderMapCredits()}</dd>`
        : ''}
    </dl>`
  }

  _renderMapCredits() {
    const link = (href, name) =>
      html`<a href="${href}" target="_blank" rel="noopener">${name}</a>`
    return html`${this._('Place locations:')}
    ${link('https://www.geonames.org/', 'GeoNames')} ${this._('and')}
    ${link('https://www.kartverket.no/', 'Kartverket')}
    (${link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0')}).
    ${this._('Maps:')} ${link('https://openfreemap.org/', 'OpenFreeMap')},
    ${link('https://openmaptiles.org/', 'OpenMapTiles')},
    ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}.`
  }

  renderContent() {
    return html`${this._renderHelp()}
      <p><a href="/privacy">${this._('Privacy policy')}</a></p>`
  }

  _renderHelp() {
    if (!this.appState.permissions?.canEdit) return this._renderFamilyHelp()
    const {lang} = this.appState.i18n
    return html`
      ${this._photoHelpEnabled
        ? html`<h3>${this._('Add a photo')}</h3>
            <p>
              ${this._(photoHelp)}
              ${this._cropHelpEnabled ? this._(cropHelp) : ''}
            </p>`
        : ''}
      <div>
        <h3>${this._('Documentation')}</h3>
        <div class="button-container">
          <md-filled-tonal-button
            href="${docUrl('user-guide', lang)}"
            target="_blank"
          >
            ${this._('User Documentation')}
            <grampsjs-icon
              .path="${mdiOpenInNew}"
              slot="icon"
              color="currentColor"
            ></grampsjs-icon>
          </md-filled-tonal-button>
          <md-filled-tonal-button
            href="${docUrl('administration/admin', lang)}"
            target="_blank"
          >
            ${this._('Administrator Documentation')}
            <grampsjs-icon
              .path="${mdiOpenInNew}"
              slot="icon"
              color="currentColor"
            ></grampsjs-icon>
          </md-filled-tonal-button>
        </div>
      </div>

      <div>
        <h3>${this._('Community')}</h3>
        <md-filled-tonal-button
          href="https://gramps.discourse.group/c/gramps-web"
          target="_blank"
        >
          ${this._('Forum')}
          <grampsjs-icon
            .path="${mdiOpenInNew}"
            slot="icon"
            color="currentColor"
          ></grampsjs-icon>
        </md-filled-tonal-button>
      </div>

      <div>
        <h3>${this._('Quick Access')}</h3>
        <md-filled-tonal-button
          @click="${() => fireEvent(this, 'shortcuts:show')}"
        >
          ${this._('Keyboard Shortcuts')}
        </md-filled-tonal-button>
      </div>

      <div>
        <h3>${this._('About the maps')}</h3>
        <p class="credits">${this._renderMapCredits()}</p>
      </div>
    `
  }
}

window.customElements.define('grampsjs-view-help', GrampsjsViewHelp)
