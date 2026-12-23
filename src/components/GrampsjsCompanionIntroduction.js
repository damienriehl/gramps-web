import {css, html, LitElement, nothing} from 'lit'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {companionRequest} from '../companionApi.js'
import {
  companionErrorMessage,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {
  introductionRelationships,
  isIntroduction,
} from '../companionIntroduction.js'
import {companionOnboardingStyles} from '../companionOnboardingStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {fireEvent, objectDescription} from '../util.js'
import './GrampsjsFormSelectObject.js'

class GrampsjsCompanionIntroduction extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      entry: {attribute: false},
      _relativeHref: {state: true},
      _linking: {state: true},
      _confirmingDone: {state: true},
      _person: {state: true},
      _busy: {state: true},
      _error: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      companionOnboardingStyles,
      css`
        article {
          max-width: 40rem;
          overflow-wrap: anywhere;
        }

        .note {
          white-space: pre-wrap;
        }

        .pick-person {
          margin-top: 16px;
        }

        a {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
          min-width: 44px;
          color: var(--md-sys-color-on-surface);
        }
      `,
    ]
  }

  willUpdate(changed) {
    const previous = changed.get('appState')
    if (
      changed.has('entry') ||
      (changed.has('appState') && previous?.auth !== this.appState.auth)
    ) {
      this._linking = false
      this._confirmingDone = false
      this._person = null
      this._error = ''
      this._relativeHref = ''
      if (this.entry && isIntroduction(this.entry)) this._loadRelative()
    }
  }

  async _loadRelative() {
    const {entry} = this
    const {auth, apiGet} = this.appState
    const handle = entry.relative?.handle
    if (!handle) return
    try {
      const result = await apiGet(
        `/api/people/${encodeURIComponent(handle)}?keys=gramps_id`,
        {background: true}
      )
      const id = result.data?.gramps_id
      if (id && this.entry === entry && this.appState.auth === auth) {
        this._relativeHref = `/person/${encodeURIComponent(id)}`
      }
    } catch {
      // A relative whose record is no longer readable has no page link.
    }
  }

  _renderMessage({name, relative, relation, birth_year: year, note}) {
    const relativeName = relative?.name ?? this._('Unknown')
    const sentence = introductionRelationships[relation]?.sentence
    return html`
      <p>${this._('%s says:', name)} ${this._(sentence, relativeName)}</p>
      ${this._relativeHref
        ? html`<a href=${this._relativeHref}
            >${this._('View %s', relativeName)}</a
          >`
        : nothing}
      ${year == null ? nothing : html`<p>${this._('Born %s.', year)}</p>`}
      ${note ? html`<p class="note">${this._('Note: %s', note)}</p>` : nothing}
    `
  }

  render() {
    const {entry} = this
    if (!entry) return nothing
    return html`
      <article aria-busy=${Boolean(this._busy)}>
        ${isIntroduction(entry) ? this._renderMessage(entry) : nothing}
        ${this._error
          ? html`<p id="introduction-error" role="alert" tabindex="-1">
              ${this._error}
            </p>`
          : nothing}
        ${entry.state !== 'done' && this.appState.permissions?.canEdit
          ? this._renderActions()
          : nothing}
      </article>
    `
  }

  _renderActions() {
    if (this._confirmingDone) {
      const name =
        this.entry.name || this.entry.display_name || this._('Unknown')
      return html`
        <p id="finish-without-link" tabindex="-1">
          ${this._(
            'Finish without linking %s? They will be asked to search again.',
            name
          )}
        </p>
        <div class="actions">
          <md-outlined-button
            id="confirm-done"
            aria-describedby="finish-without-link"
            ?disabled=${this._busy}
            @click=${() => this._done(null)}
            >${this._('Mark done')}</md-outlined-button
          >
          <md-text-button
            id="cancel-done"
            ?disabled=${this._busy}
            @click=${() => {
              this._confirmingDone = false
              this._error = ''
              focusCompanionMessage(this, '#mark-done')
            }}
            >${this._('Cancel')}</md-text-button
          >
        </div>
      `
    }
    if (this._linking) {
      return html`
        <div class="pick-person">
          <h3 id="link-heading" tabindex="-1">${this._('Link to a person')}</h3>
          <grampsjs-form-select-object
            .appState=${this.appState}
            objectType="person"
            label=${this._('Choose a person')}
            ?disabled=${this._busy}
            @select-object:changed=${({detail}) => {
              this._person = detail.objects[0]?.object
              this._error = ''
            }}
          ></grampsjs-form-select-object>
          ${this._person
            ? html`<p id="link-person-name">
                ${this._(
                  'Link this account to %s?',
                  objectDescription(
                    'person',
                    this._person,
                    this.appState.i18n.strings
                  )
                )}
              </p>`
            : nothing}
          <div class="actions">
            <md-filled-button
              id="confirm-link"
              aria-describedby=${this._person ? 'link-person-name' : nothing}
              ?disabled=${this._busy || !this._person?.handle}
              @click=${() => this._done(this._person?.handle)}
              >${this._('Confirm')}</md-filled-button
            >
            <md-text-button
              ?disabled=${this._busy}
              @click=${() => {
                this._linking = false
                this._person = null
                this._error = ''
                focusCompanionMessage(this, '#link-person')
              }}
              >${this._('Cancel')}</md-text-button
            >
          </div>
        </div>
      `
    }
    return html`
      <div class="actions">
        <md-filled-button
          id="link-person"
          ?disabled=${this._busy}
          @click=${() => {
            this._linking = true
            this._error = ''
            focusCompanionMessage(this, '#link-heading')
          }}
          >${this._('Link to a person')}</md-filled-button
        >
        <md-outlined-button
          id="mark-done"
          ?disabled=${this._busy}
          @click=${() => {
            if (!isIntroduction(this.entry)) {
              this._done(null)
              return
            }
            this._confirmingDone = true
            this._error = ''
            focusCompanionMessage(this, '#finish-without-link')
          }}
          >${this._('Mark done')}</md-outlined-button
        >
      </div>
    `
  }

  async _done(person) {
    const {entry} = this
    const {auth, permissions} = this.appState
    if (
      !permissions?.canEdit ||
      this._busy ||
      !entry ||
      entry.state === 'done' ||
      person === undefined
    )
      return
    const session = auth?.session
    const isCurrent = () =>
      this.isConnected &&
      this.entry === entry &&
      this.appState.auth === auth &&
      auth?.session === session
    this._busy = true
    this._error = ''
    try {
      await companionRequest(
        auth,
        `/introductions/${encodeURIComponent(entry.id)}/done`,
        {
          method: 'POST',
          body: {person},
        }
      )
      if (isCurrent()) fireEvent(this, 'companion:introduction-done')
    } catch (error) {
      if (!isCurrent()) return
      this._error =
        error.status === 409 && person
          ? this._(
              'Could not link this account to that person. Check for an existing link or choose a different person.'
            )
          : companionErrorMessage(error, this._.bind(this))
      focusCompanionMessage(this, '#introduction-error')
    } finally {
      this._busy = false
    }
  }
}

customElements.define(
  'grampsjs-companion-introduction',
  GrampsjsCompanionIntroduction
)
