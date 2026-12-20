import {css, html, LitElement} from 'lit'
import {classMap} from 'lit/directives/class-map.js'

import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'

function uniquePeople(people) {
  const byHandle = new Map()
  for (const person of people) {
    const key = person.handle || person
    const existing = byHandle.get(key)
    // A record that already exists in the family is not a proposed person.
    if (!existing || (existing.proposed && !person.proposed)) {
      byHandle.set(key, person)
    }
  }
  return [...byHandle.values()]
}

class GrampsjsCompanionFamily extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {context: {attribute: false}}
  }

  static get styles() {
    return css`
      :host {
        display: block;
        min-width: 0;
      }
      h3 {
        margin: 0 0 12px;
      }
      .generation {
        text-align: center;
      }
      .generation + .generation {
        margin-top: 12px;
      }
      .generation h4 {
        margin: 0 0 4px;
        font-size: 0.875em;
        font-weight: 500;
        color: var(--companion-muted);
      }
      .people {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        justify-content: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .branch {
        display: flex;
        flex-direction: column;
        align-items: center;
        flex: 0 1 120px;
        max-width: 100%;
      }
      .generation + .generation .branch::before {
        content: '';
        height: 10px;
        border-left: 2px solid var(--companion-border);
      }
      .generation + .generation .branch.adopted::before {
        border-left-style: dotted;
      }
      .generation + .generation .people {
        border-top: 1px solid var(--companion-border);
      }
      .node {
        box-sizing: border-box;
        width: 100%;
        padding: 6px 8px;
        border: 1px solid var(--companion-border);
        border-radius: 6px;
        background: var(--companion-surface);
        overflow-wrap: anywhere;
      }
      .subject {
        border: 2px solid var(--companion-accent);
        background: var(--md-sys-color-primary-container);
        color: var(--md-sys-color-on-primary-container);
      }
      .proposed {
        border-style: dashed;
      }
      small,
      del,
      ins {
        display: block;
      }
      ins {
        text-decoration: none;
        font-weight: 600;
        background: var(--grampsjs-color-revision-added-background-green);
      }
    `
  }

  render() {
    const rows = (this.context?.rows ?? []).filter(row => row.people.length)
    return html`
      <h3>${this._('Family picture')}</h3>
      ${rows.length
        ? rows.map(
            row => html`
              <section class="generation">
                <h4>${this._(row.label || 'Person and family')}</h4>
                <ul class="people">
                  ${uniquePeople(row.people).map(person =>
                    this._renderPerson(person)
                  )}
                </ul>
              </section>
            `
          )
        : html`<p>${this._('Family context is unavailable.')}</p>`}
    `
  }

  _renderPerson(person) {
    return html`
      <li class=${classMap({branch: true, adopted: person.adopted})}>
        <div
          class=${classMap({
            node: true,
            subject: person.subject,
            proposed: person.proposed,
          })}
        >
          <strong>${person.name}</strong>
          ${person.years ? html`<small>${person.years}</small>` : ''}
          ${person.relation
            ? html`<small>${this._(person.relation)}</small>`
            : ''}
          ${person.subject ? html`<small>${this._('Subject')}</small>` : ''}
          ${person.proposed
            ? html`<small>${this._('Proposed person')}</small>`
            : ''}
          ${person.adopted ? html`<small>${this._('Adopted')}</small>` : ''}
          ${person.old ? html`<del>${person.old}</del>` : ''}
          ${person.new ? html`<ins>${person.new}</ins>` : ''}
        </div>
      </li>
    `
  }
}

customElements.define('grampsjs-companion-family', GrampsjsCompanionFamily)
