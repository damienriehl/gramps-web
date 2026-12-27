import {css, html, LitElement} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/textfield/outlined-text-field.js'

import {companionRequest} from '../companionApi.js'
import {
  companionAuthorName,
  companionErrorMessage,
  companionStyles,
  focusCompanionMessage,
  photoProblems,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent} from '../util.js'
import './GrampsjsImg.js'

// Show a reviewer what a relative said about a photo or an unlisted place.
// The reviewer edits the tree on the linked pages and then closes the report.
class GrampsjsCompanionContentReport extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      item: {attribute: false},
      _busy: {state: true},
      _error: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
          overflow-wrap: anywhere;
        }
        article {
          display: grid;
          gap: 12px;
          max-width: 42rem;
        }
        p,
        dl,
        dd {
          margin: 0;
        }
        dt {
          color: var(--companion-muted);
          font-size: 0.875em;
        }
        dl {
          display: grid;
          gap: 8px;
        }
        .words {
          white-space: pre-wrap;
        }
        .photo {
          display: block;
          max-width: 24rem;
        }
        a {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
          color: var(--md-sys-color-primary);
        }
        form {
          display: grid;
          gap: 8px;
          justify-items: start;
        }
        md-outlined-text-field {
          width: 100%;
        }
        [role='alert'] {
          color: var(--md-sys-color-error);
        }
      `,
    ]
  }

  constructor() {
    super()
    this._busy = false
    this._error = ''
  }

  willUpdate(changed) {
    if (changed.has('item') && changed.get('item')?.id !== this.item?.id)
      this._error = ''
  }

  render() {
    if (!this.item) return ''
    const {person, author, content_report: report, notes, actions} = this.item
    const {media, note, problem} = report
    const translate = this._.bind(this)
    return html`<article>
      <p>${this._('Reported by %s', companionAuthorName(author, translate))}</p>
      ${media
        ? html`<grampsjs-img
            class="photo"
            handle=${media.handle}
            size="400"
            mime=${media.mime}
            checksum=${media.checksum}
          ></grampsjs-img>`
        : ''}
      <dl>
        ${media
          ? html`<div>
              <dt>${this._('What is wrong?')}</dt>
              <dd>${this._(photoProblems[problem] ?? 'Unknown')}</dd>
            </div>`
          : html`<div>
              <dt>${this._('Place as written')}</dt>
              <dd>${note}</dd>
            </div>`}
        ${media && note
          ? html`<div>
              <dt>${this._('Their words')}</dt>
              <dd class="words">${note}</dd>
            </div>`
          : ''}
        ${media
          ? html`<div>
              <dt>${this._('Photo')}</dt>
              <dd>
                <a href="/media/${media.gramps_id}"
                  >${media.title || media.gramps_id}</a
                >
              </dd>
            </div>`
          : ''}
        ${person
          ? html`<div>
              <dt>${this._('Person')}</dt>
              <dd>
                <a href="/person/${person.gramps_id}"
                  >${person.name || this._('Unknown')}${person.years
                    ? html` · ${person.years}`
                    : ''}</a
                >
              </dd>
            </div>`
          : ''}
        ${notes?.map(
          answer => html`<div>
            <dt>${answer.by}</dt>
            <dd class="words">${answer.text}</dd>
          </div>`
        )}
      </dl>
      ${actions.includes('done') ? this._renderDone(media) : ''}
      ${this._error
        ? html`<p id="content-error" role="alert" tabindex="-1">
            ${this._error}
          </p>`
        : ''}
    </article>`
  }

  _renderDone(media) {
    return html`
      <p>
        ${this._(
          media
            ? 'Correct the photo or its links first if the relative is right. Then mark this as done.'
            : 'The words are in the event’s description. Choose or add the place there first. Then mark this as done.'
        )}
      </p>
      <form @submit=${this._done}>
        ${media
          ? html`<md-outlined-text-field
              name="answer"
              maxlength="500"
              label=${this._('Answer (optional)')}
              ?disabled=${this._busy}
            ></md-outlined-text-field>`
          : ''}
        <md-filled-button type="submit" ?disabled=${this._busy}
          >${this._('Mark as done')}</md-filled-button
        >
      </form>
    `
  }

  async _done(event) {
    event.preventDefault()
    if (this._busy) return
    const {id} = this.item
    const answer = event.currentTarget
      .querySelector('[name="answer"]')
      ?.value.trim()
    this._busy = true
    this._error = ''
    try {
      const {item} = await companionRequest(
        this.appState.auth,
        `/content-reports/${encodeURIComponent(id)}/done`,
        {method: 'POST', body: answer ? {answer} : {}}
      )
      fireEvent(this, 'companion:content-report-done', {
        item,
        message: this._(
          'You finished the review for %s.',
          this.item.person?.name ??
            this.item.content_report?.media?.title ??
            this._('Photo')
        ),
      })
    } catch (error) {
      if (this.item?.id === id) {
        this._error = companionErrorMessage(error, this._.bind(this))
        focusCompanionMessage(this, '#content-error')
      }
    } finally {
      this._busy = false
    }
  }
}

customElements.define(
  'grampsjs-companion-content-report',
  GrampsjsCompanionContentReport
)
