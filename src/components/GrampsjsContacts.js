import {LitElement, css, html, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import {mdiChevronRight, mdiLock} from '@mdi/js'
import '@material/web/button/filled-button.js'
import '@material/web/button/outlined-button.js'
import '@material/web/button/text-button.js'

import {CompanionError, companionRequest} from '../companionApi.js'
import {
  companionErrorMessage,
  companionStyles,
  focusCompanionMessage,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import './GrampsjsIcon.js'

const kindOf = value => (value.includes('@') ? 'email' : 'phone')

const contactLink = ({kind, value}) =>
  kind === 'email'
    ? `mailto:${encodeURIComponent(value).replace('%40', '@')}`
    : `tel:${value.replace(/(?:x|ext).*$/i, '').replace(/[^\d+]/g, '')}`

// E-mail addresses and phone numbers of one person. For admins only. The server
// keeps them outside the tree, checks the role on every call, and records who
// looked, so nothing loads until an admin opens the panel.
class GrampsjsContacts extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      handle: {attribute: false},
      _open: {state: true},
      _contacts: {state: true},
      _editing: {state: true},
      _busy: {state: true},
      _error: {state: true},
      _stale: {state: true},
      _said: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host {
          display: block;
          margin-block: 16px;
          max-width: 40rem;
          overflow-wrap: anywhere;
        }

        .toggle {
          display: flex;
          align-items: center;
          gap: 8px;
          min-height: 44px;
          padding: 0 8px 0 0;
          border: 0;
          background: none;
          color: var(--companion-muted);
          font: inherit;
          cursor: pointer;
        }

        .toggle:hover {
          color: var(--md-sys-color-on-surface);
        }

        .toggle[aria-expanded='true'] .chevron {
          transform: rotate(90deg);
        }

        :is(.toggle, a, input):focus-visible {
          outline: 2px solid var(--md-sys-color-primary);
          outline-offset: 2px;
        }

        .panel {
          padding: 12px 16px 16px;
          border: 1px solid var(--companion-border);
          border-radius: 6px;
        }

        p {
          margin: 0;
          line-height: 1.5;
        }

        .muted {
          color: var(--companion-muted);
          font-size: 0.875rem;
        }

        ul {
          display: grid;
          margin: 8px 0 0;
          padding: 0;
          list-style: none;
        }

        li {
          padding-block: 10px 4px;
          border-block-start: 1px solid var(--companion-border);
        }

        li:first-child {
          border-block-start: 0;
        }

        .value {
          color: var(--grampsjs-color-link-font);
          font-size: 1.0625rem;
        }

        .removed .value {
          color: var(--companion-muted);
          text-decoration: line-through;
        }

        .actions {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px;
          margin-inline-start: -12px;
        }

        form {
          display: grid;
          gap: 8px;
          margin-block-start: 12px;
        }

        form .actions {
          gap: 8px;
          margin-inline-start: 0;
        }

        input {
          box-sizing: border-box;
          width: 100%;
          min-height: 44px;
          padding: 8px 12px;
          border: 1px solid var(--md-sys-color-outline);
          border-radius: 4px;
          background: var(--md-sys-color-surface);
          color: var(--md-sys-color-on-surface);
          font: inherit;
          font-size: 16px;
        }

        #add {
          max-width: 100%;
          height: auto;
          min-height: 40px;
          margin-block-start: 12px;
          text-wrap: wrap;
        }

        #contact-said {
          margin-block-start: 12px;
        }

        [role='alert'] {
          margin-block-start: 12px;
          color: var(--md-sys-color-error);
        }
      `,
    ]
  }

  constructor() {
    super()
    this._reset()
  }

  _reset() {
    this._open = false
    this._contacts = null
    // The contact being corrected, 'new', or null
    this._editing = null
    this._busy = false
    this._error = ''
    // Whether loading the list again can help
    this._stale = false
    this._said = ''
  }

  get _allowed() {
    return Boolean(this.appState?.permissions?.canEdit)
  }

  willUpdate() {
    const auth = this._allowed ? this.appState.auth : null
    if (auth !== this._auth || this.handle !== this._person) {
      this._auth = auth
      this._person = this.handle
      this._reset()
    }
  }

  // Every answer is the whole list
  async _send(path, body) {
    const {_auth: auth, _person: person} = this
    const current = () => auth === this._auth && person === this._person
    this._busy = true
    this._error = ''
    this._said = ''
    try {
      const {contacts} = await companionRequest(
        auth,
        path ?? `/people/${encodeURIComponent(person)}/contacts`,
        body ? {method: 'POST', body} : {}
      )
      if (!current()) return false
      if (!Array.isArray(contacts)) throw new CompanionError(503)
      this._contacts = contacts
      return true
    } catch (error) {
      if (!current()) return false
      this._error = this._message(error)
      this._stale = error.status !== 422 && error.code !== 'contact_exists'
      focusCompanionMessage(this, '#contact-error')
      return false
    } finally {
      if (current()) this._busy = false
    }
  }

  _message(error) {
    if (error.code === 'contact_exists') {
      return this._('This person has this contact already.')
    }
    if (error.status === 409) {
      return this._('This changed in the meantime. Refresh and look again.')
    }
    if (error.status === 422) {
      return this._('Type an email address or a phone number.')
    }
    if (!error.status || error.status >= 500) {
      return this._('Could not reach the site. Try again.')
    }
    return companionErrorMessage(error, this._.bind(this))
  }

  _toggle() {
    this._open = !this._open
    if (this._open) {
      this._send()
    } else {
      // A closed panel keeps nothing
      this._contacts = null
      this._editing = null
      this._error = ''
      this._said = ''
    }
  }

  async _edit(target) {
    this._editing = target
    this._error = ''
    this._said = ''
    await this.updateComplete
    this.renderRoot.querySelector('input')?.select()
  }

  async _save(event) {
    event.preventDefault()
    const value = this.renderRoot.querySelector('input').value.trim()
    if (this._busy) return
    const target = this._editing
    const saved = await (target === 'new'
      ? this._send(undefined, {kind: kindOf(value), value})
      : this._send(`/contacts/${target.id}/edit`, {
          version: target.version,
          kind: kindOf(value),
          value,
        }))
    if (saved) {
      this._editing = null
      this._done('Saved')
    }
  }

  async _act({id, version}, action, said) {
    if (await this._send(`/contacts/${id}/${action}`, {version}))
      this._done(said)
  }

  // A half-typed contact stays when another one is removed or comes back.
  _done(said) {
    this._said = this._(said)
    focusCompanionMessage(this, '#contact-said')
  }

  async _copy({value}) {
    this._error = ''
    try {
      await navigator.clipboard.writeText(value)
      this._said = this._('Copied')
    } catch {
      this._said = this._('Could not copy. Select the text instead.')
    }
  }

  render() {
    if (!this._allowed || !this.handle) return nothing
    return html`
      <button
        type="button"
        class="toggle"
        aria-expanded=${this._open}
        aria-controls="contacts"
        @click=${this._toggle}
      >
        <grampsjs-icon
          class="chevron"
          path=${mdiChevronRight}
          color="currentColor"
          height="20"
          width="20"
        ></grampsjs-icon>
        ${this._('Contact details')}
        <grampsjs-icon
          path=${mdiLock}
          color="currentColor"
          height="16"
          width="16"
        ></grampsjs-icon>
      </button>
      ${this._open ? this._renderPanel() : nothing}
    `
  }

  _renderPanel() {
    const contacts = this._contacts
    return html`<section
      id="contacts"
      class="panel"
      aria-label=${this._('Contact details')}
      aria-busy=${this._busy}
    >
      <p class="muted">
        ${this._(
          'Only admins can see this. We keep a record of who looks. What you remove or correct is erased after 30 days.'
        )}
      </p>
      ${contacts
        ? html`${contacts.length
            ? html`<ul>
                ${repeat(
                  contacts,
                  ({id}) => id,
                  contact => this._renderContact(contact)
                )}
              </ul>`
            : nothing}
          ${this._editing === 'new'
            ? this._renderForm('')
            : html`<md-outlined-button
                id="add"
                ?disabled=${this._busy}
                @click=${() => this._edit('new')}
                >${this._('Add email or phone')}</md-outlined-button
              >`}`
        : nothing}
      ${this._busy && !contacts
        ? html`<p role="status">${this._('Loading…')}</p>`
        : nothing}
      ${this._said
        ? html`<p id="contact-said" class="muted" role="status" tabindex="-1">
            ${this._said}
          </p>`
        : nothing}
      ${this._error
        ? html`<p id="contact-error" role="alert" tabindex="-1">
              ${this._error}
            </p>
            ${this._stale
              ? html`<md-text-button
                  id="refresh"
                  ?disabled=${this._busy}
                  @click=${() => {
                    if (this._editing !== 'new') this._editing = null
                    this._send()
                  }}
                  >${this._('Refresh')}</md-text-button
                >`
              : nothing}`
        : nothing}
    </section>`
  }

  _renderContact(contact) {
    const {id, value, removed, earlier, erased_at: erasedAt} = contact
    if (this._editing?.id === id) {
      return html`<li>${this._renderForm(value)}</li>`
    }
    const button = (name, label, act) => html`<md-text-button
      data-action=${name}
      aria-label=${`${this._(label)}: ${value}`}
      ?disabled=${this._busy}
      @click=${act}
      >${this._(label)}</md-text-button
    >`
    if (removed) {
      return html`<li class="removed">
        <span class="value">${value}</span>
        <p class="muted">${this._renderErasure(erasedAt)}</p>
        <div class="actions">
          ${button('undo', 'Undo remove', () =>
            this._act(contact, 'undo', 'Contact is back')
          )}
        </div>
      </li>`
    }
    return html`<li>
      <a class="value" href=${contactLink(contact)}>${value}</a>
      ${earlier
        ? html`<p class="muted">
            ${this._('Before: %s', earlier)}<br />${this._renderErasure(
              contact.earlier_erased_at
            )}
          </p>`
        : nothing}
      <div class="actions">
        ${button('copy', 'Copy', () => this._copy(contact))}
        ${button('edit', 'Edit', () => this._edit(contact))}
        ${button('remove', 'Remove', () =>
          this._act(contact, 'remove', 'Contact removed')
        )}
        ${earlier
          ? button('undo', 'Undo edit', () =>
              this._act(contact, 'undo', 'Contact is back')
            )
          : nothing}
      </div>
    </li>`
  }

  // After that day not even an admin can bring it back.
  _renderErasure(erasedAt) {
    const date = new Date(erasedAt)
    return Number.isNaN(date.getTime())
      ? this._('We erase it 30 days after you remove it.')
      : this._(
          'We erase it on %s.',
          date.toLocaleDateString(this.appState.i18n?.lang || 'en', {
            day: 'numeric',
            month: 'long',
          })
        )
  }

  _renderForm(value) {
    return html`<form novalidate @submit=${this._save}>
      <label for="contact">${this._('Email or phone')}</label>
      <input
        id="contact"
        type="text"
        maxlength="254"
        autocomplete="off"
        autocapitalize="none"
        spellcheck="false"
        .value=${value}
        ?disabled=${this._busy}
      />
      <div class="actions">
        <md-filled-button id="save" type="submit" ?disabled=${this._busy}
          >${this._('Save')}</md-filled-button
        >
        <md-text-button
          id="cancel"
          type="button"
          ?disabled=${this._busy}
          @click=${() => {
            this._editing = null
            this._error = ''
          }}
          >${this._('Cancel')}</md-text-button
        >
      </div>
    </form>`
  }
}

customElements.define('grampsjs-contacts', GrampsjsContacts)
