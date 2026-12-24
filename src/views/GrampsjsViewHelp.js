import {isGuestIdentity} from '../companionJoin.js'
import {css, html} from 'lit'

import {mdiOpenInNew} from '@mdi/js'
import {GrampsjsView} from './GrampsjsView.js'
import {fireEvent} from '../util.js'
import '@material/web/button/filled-tonal-button.js'
import {docUrl} from '../docs.js'
import {lockMeaning} from '../objectRender.js'

export class GrampsjsViewHelp extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      css`
        .button-container {
          display: flex;
          flex-wrap: wrap;
          gap: 0.5em;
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
            ['Why some records have a lock', lockMeaning],
          ]),
      ['Ask for help', 'Contact the relative who invited you.'],
    ]
    return html`<dl>
      ${answers.map(
        ([question, answer]) => html`<dt>${this._(question)}</dt>
          <dd>${this._(answer)}</dd>`
      )}
    </dl>`
  }

  renderContent() {
    if (!this.appState.permissions?.canEdit) return this._renderFamilyHelp()
    const {lang} = this.appState.i18n
    return html`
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
    `
  }
}

window.customElements.define('grampsjs-view-help', GrampsjsViewHelp)
