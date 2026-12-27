import {LitElement, css, html, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'
import {
  activityDate,
  activityPeople,
  activityStyles,
  personName,
} from '../activity.js'
import {companionRequest} from '../companionApi.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'

const statuses = {
  joined: 'Joined',
  not_joined: 'Not joined yet',
  bounced: 'Bounced',
  declined: 'Closed',
}
const filters = {
  follow_up: 'Needs follow-up',
  invited: 'Everybody invited',
  ...statuses,
}

function order(a, b) {
  return (
    Number(b.status === 'bounced') - Number(a.status === 'bounced') ||
    Date.parse(a.at) - Date.parse(b.at)
  )
}

class GrampsjsInvitations extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      data: {attribute: false},
      drafts: {attribute: false},
      _filter: {state: true},
      _people: {state: true},
      _said: {state: true},
    }
  }

  static get styles() {
    return [
      ...activityStyles,
      css`
        .summary {
          font-size: 1.25rem;
          font-weight: 600;
          margin-bottom: 12px;
        }
        .filters {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 6px;
          margin-block-end: 12px;
        }
        .filters button {
          border: 1px solid var(--companion-border);
          border-radius: 6px;
          color: inherit;
          font-size: 0.9375rem;
          gap: 6px;
          justify-content: space-between;
          padding: 6px 10px;
          line-height: 1.3;
        }
        .filters button[aria-pressed='true'] {
          color: var(--md-sys-color-on-primary-container);
          border-color: currentColor;
          background: var(--md-sys-color-primary-container);
        }
        .filters strong {
          font-variant-numeric: tabular-nums;
        }
        section > .muted {
          margin-block-end: 12px;
        }
        .notes:empty {
          display: none;
        }
        article {
          display: grid;
          gap: 0 20px;
          padding-block: 6px;
          border-block-start: 1px solid var(--companion-border);
        }
        article > * {
          min-width: 0;
        }
        h3 {
          display: flex;
          align-items: center;
        }
        .status p {
          display: inline;
        }
        .status p + p {
          margin-inline-start: 8px;
        }
        .actions {
          display: flex;
          flex-wrap: wrap;
          gap: 0 8px;
          margin-inline-start: -8px;
        }
        .details,
        .actions,
        form,
        [role='alert'] {
          grid-column: 1 / -1;
        }
        .notes li {
          margin-block-end: 8px;
        }
        .notes p {
          white-space: pre-wrap;
        }
        .notes button {
          margin-inline-start: -8px;
        }
        textarea {
          display: block;
          box-sizing: border-box;
          width: 100%;
          max-width: 40rem;
          padding: 10px;
          min-height: 88px;
          resize: vertical;
          font: inherit;
          color: inherit;
          background: transparent;
          border: 1px solid var(--companion-muted);
          border-radius: 6px;
        }
        @container (min-width: 42rem) {
          .filters {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }
          article {
            grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) minmax(
                0,
                1.5fr
              );
            align-items: start;
          }
          .status p {
            display: block;
          }
          .status p + p {
            margin-inline-start: 0;
          }
          .status,
          .notes {
            padding-block-start: 8px;
          }
        }
        @container (min-width: 62rem) {
          .filters {
            grid-template-columns: repeat(6, minmax(0, 1fr));
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this.drafts = new Map()
    this._filter = 'follow_up'
    this._people = {}
    this._said = ''
  }

  willUpdate(changed) {
    if (
      !changed.has('data') ||
      !this.appState.permissions?.canEdit ||
      !this.data?.enabled
    )
      return
    const {data} = this
    this._rows = data.rows
      .map(row => ({...row, draft: this.drafts.get(row.account_key)}))
      .sort(order)
    this._people = {}
    activityPeople(this.appState, this._rows).then(people => {
      if (this.data === data) this._people = people
    })
  }

  render() {
    if (!this.appState.permissions?.canEdit || !this.data?.enabled)
      return nothing
    const {counts, unrecorded, synced_at: syncedAt} = this.data
    if (!syncedAt)
      return html`<p>${this._('Waiting for the first update from home')}</p>`
    const followUp = this._rows.filter(row => row.follow_up)
    const rows =
      this._filter === 'follow_up'
        ? followUp
        : this._filter === 'invited'
        ? this._rows
        : this._rows.filter(row => row.status === this._filter)
    const summary =
      counts.invited === 1
        ? this._(
            followUp.length
              ? '1 of 1 invited relative still needs follow-up'
              : '0 of 1 invited relative still needs follow-up'
          )
        : followUp.length === 1
        ? this._(
            '1 of %s invited relatives still needs follow-up',
            counts.invited
          )
        : this._(
            '%s of %s invited relatives still need follow-up',
            followUp.length,
            counts.invited
          )
    return html`<section aria-label=${this._('Invitations')}>
      <p class="summary">${summary}</p>
      <div class="filters" role="group" aria-label=${this._('Invitations')}>
        ${Object.entries(filters).map(
          ([key, label]) => html` <button
            type="button"
            aria-pressed=${key === this._filter}
            @click=${() => {
              this._filter = key
            }}
          >
            <span>${this._(label)}</span>
            <strong
              >${key === 'follow_up' ? followUp.length : counts[key]}</strong
            >
          </button>`
        )}
      </div>
      ${Number.isInteger(unrecorded) && unrecorded > 0
        ? html`<p class="muted">
            ${unrecorded === 1
              ? this._(
                  "1 more invitation has no record of a mail. It isn't in these numbers."
                )
              : this._(
                  "%s more invitations have no record of a mail. They aren't in these numbers.",
                  unrecorded
                )}
          </p>`
        : nothing}
      <p class="muted">
        ${this._(
          'Last update from home on %s',
          activityDate(this.appState, syncedAt, true)
        )}
      </p>
      <p role="status">${this._said}</p>
      ${rows.length
        ? repeat(
            rows,
            row => row.account_key,
            row => this._renderRow(row)
          )
        : html`<p>
            ${this._(
              this._filter === 'follow_up'
                ? 'Nobody needs follow-up.'
                : 'Nobody in this group.'
            )}
          </p>`}
    </section>`
  }

  _renderRow(row) {
    const {
      name,
      person,
      email,
      status,
      at,
      notes,
      marked,
      draft,
      busy,
      contacts,
    } = row
    return html`<article aria-label=${name}>
      <div>
        <h3>${personName(this._people, person, name)}</h3>
        ${email && ['bounced', 'not_joined'].includes(status)
          ? html`<a
              href="mailto:${encodeURIComponent(email).replace('%40', '@')}"
              >${email}</a
            >`
          : nothing}
      </div>
      <div class="status">
        <p>${this._(statuses[status])}</p>
        <p class="muted">${activityDate(this.appState, at)}</p>
        ${status === 'declined'
          ? html`<p>
              ${this._(
                row.closed
                  ? 'An admin removed the account.'
                  : 'The invitation was declined.'
              )}
            </p>`
          : nothing}
        ${row.expired ? html`<p>${this._('The link expired.')}</p>` : nothing}
        ${row.held_replacement
          ? html`<p>${this._('The new invitation is on hold.')}</p>`
          : nothing}
      </div>
      <ul class="notes">
        ${notes.map(
          note => html`<li>
            <p>${note.text}</p>
            <span class="muted"
              >${note.author},
              ${activityDate(this.appState, note.at, true)}</span
            >
            <div>
              <button
                type="button"
                aria-disabled=${!!busy}
                @click=${event => this._delete(row, note, event)}
              >
                ${this._('Delete note')}
              </button>
            </div>
          </li>`
        )}
      </ul>
      <div class="actions">
        <button
          class="add"
          type="button"
          aria-expanded=${draft !== undefined}
          @click=${event => this._edit(row, event)}
        >
          ${this._('Add a note')}
        </button>
        <button
          type="button"
          aria-disabled=${!!busy}
          @click=${event => this._mark(row, event)}
        >
          ${this._(marked ? 'Ask again' : "Don't ask again")}
        </button>
        ${person && ['bounced', 'not_joined'].includes(status)
          ? html` <button
              type="button"
              aria-expanded=${!!contacts}
              @click=${() => this._contacts(row)}
            >
              ${this._(
                contacts ? 'Hide contact details' : 'Show contact details'
              )}
            </button>`
          : nothing}
      </div>
      ${draft !== undefined ? this._renderForm(row) : nothing}
      ${row.error ? html`<p role="alert">${row.error}</p>` : nothing}
      ${contacts ? this._renderContacts(contacts) : nothing}
    </article>`
  }

  _renderForm(row) {
    return html`<form @submit=${event => this._save(row, event)}>
      <label
        >${this._('Note for %s', row.name)}
        <textarea
          maxlength="500"
          required
          .value=${row.draft}
          ?readonly=${row.busy}
          @input=${event => {
            this._draft(row, event.target.value)
          }}
        ></textarea>
      </label>
      <div class="actions">
        <button type="submit" aria-disabled=${!!row.busy}>
          ${this._('Save note')}
        </button>
        <button
          type="button"
          aria-disabled=${!!row.busy}
          @click=${event => this._cancel(row, event)}
        >
          ${this._('Cancel')}
        </button>
      </div>
    </form>`
  }

  _draft(row, value) {
    row.draft = value
    if (value === undefined) this.drafts.delete(row.account_key)
    else this.drafts.set(row.account_key, value)
  }

  async _edit(row, event) {
    const article = event.currentTarget.closest('article')
    this._draft(row, row.draft ?? '')
    this.requestUpdate()
    await this.updateComplete
    article.querySelector('textarea')?.focus()
  }

  async _cancel(row, event) {
    if (row.busy) return
    const article = event.currentTarget.closest('article')
    this._draft(row, undefined)
    row.error = ''
    this.requestUpdate()
    await this.updateComplete
    article.querySelector('.add')?.focus()
  }

  async _write(row, path, options, failure, apply) {
    if (row.busy || !this.appState.permissions?.canEdit) return
    row.busy = true
    row.error = ''
    this._said = ''
    this.requestUpdate()
    try {
      const answer = await companionRequest(
        this.appState.auth,
        `/activity/${path}`,
        options
      )
      if (this._rows.includes(row)) this._said = apply(answer)
    } catch {
      row.error = this._(failure)
    } finally {
      row.busy = false
      this.requestUpdate()
    }
  }

  async _save(row, event) {
    event.preventDefault()
    const article = event.currentTarget.closest('article')
    const text = row.draft.trim()
    if (!text) {
      row.error = this._('Write a note before saving.')
      this.requestUpdate()
      return
    }
    await this._write(
      row,
      'notes',
      {method: 'POST', body: {account_key: row.account_key, text}},
      "We couldn't save the note. Check the text and try again.",
      ({note}) => {
        row.notes = [...row.notes, note]
        this._draft(row, undefined)
        return this._('Note saved for %s.', row.name)
      }
    )
    await this.updateComplete
    if (row.draft === undefined) article.querySelector('.add')?.focus()
  }

  async _delete(row, note, event) {
    const article = event.currentTarget.closest('article')
    await this._write(
      row,
      `notes/${note.id}`,
      {method: 'DELETE'},
      "We couldn't delete the note. Try again.",
      () => {
        row.notes = row.notes.filter(item => item.id !== note.id)
        return this._('Note deleted for %s.', row.name)
      }
    )
    await this.updateComplete
    if (!row.notes.includes(note)) article.querySelector('.add')?.focus()
  }

  async _mark(row, event) {
    const button = event.currentTarget
    await this._write(
      row,
      'marks',
      {
        method: 'POST',
        body: {account_key: row.account_key, marked: !row.marked},
      },
      "We couldn't change this choice. Try again.",
      ({marked}) => {
        row.marked = marked
        row.follow_up =
          !marked && ['bounced', 'not_joined'].includes(row.status)
        return this._(
          marked ? "Don't ask %s again." : 'You can ask %s again.',
          row.name
        )
      }
    )
    await this.updateComplete
    if (!button.isConnected)
      this.renderRoot.querySelector('[aria-pressed="true"]')?.focus()
  }

  async _contacts(row) {
    if (row.contacts) {
      row.contacts = null
      this.requestUpdate()
      return
    }
    const panel = {}
    row.contacts = panel
    this.requestUpdate()
    try {
      const {contacts} = await companionRequest(
        this.appState.auth,
        `/people/${encodeURIComponent(row.person)}/contacts`
      )
      panel.items = contacts.filter(contact => !contact.removed)
    } catch {
      panel.error = true
    }
    this.requestUpdate()
  }

  _renderContacts({items, error}) {
    if (error)
      return html`<p role="alert">
        ${this._("We couldn't load contact details. Close them and try again.")}
      </p>`
    if (!items)
      return html`<p class="details" role="status">${this._('Loading…')}</p>`
    return html`<div class="details">
      ${items.length
        ? items.map(item => html`<p>${item.value}</p>`)
        : this._('No contact details on file.')}
    </div>`
  }
}

customElements.define('grampsjs-invitations', GrampsjsInvitations)
