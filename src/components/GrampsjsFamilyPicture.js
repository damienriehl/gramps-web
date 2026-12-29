import {css, html, LitElement, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import {repeat} from 'lit/directives/repeat.js'

import {
  companionStyles,
  focusCompanionMessage,
  isOpenCompanionState,
} from '../companionDisplay.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {personProfileName} from '../personName.js'
import {namesakeYears} from '../reviewCard.js'
import {fireEvent} from '../util.js'
import {renderJustAddedBadge} from './GrampsjsJustAdded.js'
import './GrampsjsCompanionOverlays.js'
import './GrampsjsSlotForm.js'

const slotKinds = {
  parent: 'parent',
  partner: 'marriage',
  marriage: 'marriage',
  birth: 'birth',
  adoption: 'birth',
  sibling: 'sibling',
}

const targetFamily = item => {
  const family =
    item.family ?? (item.kind !== 'birth' ? item.targets?.family : undefined)
  return family?.handle ?? family
}

export const isFamilySlotItem = (item, handle) =>
  Object.hasOwn(slotKinds, item.kind) &&
  item.person?.handle === handle &&
  isOpenCompanionState(item.state)

const partnerOf = (family, handle) =>
  [family.father, family.mother].find(
    person => person?.handle && person.handle !== handle
  )

const uniquePeople = people => [
  ...new Map(
    people
      .filter(person => person?.handle)
      .map(person => [person.handle, person])
  ).values(),
]

const parentGroups = (profile = {}) =>
  [
    profile.primary_parent_family,
    ...(profile.other_parent_families ?? []),
  ].filter(family => family && Object.keys(family).length)

export async function readHalfSiblings(person, {apiGet, i18n}) {
  const families = parentGroups(person.profile ?? {})
  const known = new Set(families.map(family => family.handle))
  const parents = uniquePeople(
    families.flatMap(family => [family.mother, family.father])
  )
  const locale = encodeURIComponent(i18n.lang || 'en')
  const reads = await Promise.allSettled(
    parents.map(async parent => {
      const {data, error} = await apiGet(
        `/api/people/${encodeURIComponent(
          parent.handle
        )}?locale=${locale}&profile=all&precision=1`,
        {background: true}
      )
      if (error || !data) throw new Error(error || 'Missing parent profile')
      return (data?.profile?.families ?? [])
        .filter(
          family =>
            !known.has(family.handle) &&
            [family.mother?.handle, family.father?.handle].includes(
              parent.handle
            )
        )
        .flatMap(family => family.children ?? [])
    })
  )
  return {
    siblings: reads.flatMap(read =>
      read.status === 'fulfilled' ? read.value : []
    ),
    success: reads.every(read => read.status === 'fulfilled'),
  }
}

function familyGroups(person, halfSiblings = []) {
  const profile = person.profile ?? {}
  const parentFamilies = parentGroups(profile)
  const families = (profile.families ?? []).filter(family => family.handle)
  const siblings = uniquePeople([
    ...halfSiblings,
    ...parentFamilies.flatMap(family => family.children ?? []),
  ]).filter(sibling => sibling.handle !== person.handle)
  const couples = families.filter(family => partnerOf(family, person.handle))
  const alone = families.filter(family => !partnerOf(family, person.handle))
  return {parentFamilies, siblings, couples, alone}
}

const relativesIn = (
  {parentFamilies, siblings, couples, alone},
  slot,
  person
) => {
  if (slot.kind === 'parent')
    return uniquePeople(parentFamilies.map(family => family[slot.role]))
  if (slot.kind === 'sibling') return siblings
  if (slot.kind === 'marriage')
    return uniquePeople(couples.map(family => partnerOf(family, person)))
  if (slot.kind !== 'birth') return []
  const families = slot.family
    ? [...couples, ...alone].filter(family => family.handle === slot.family)
    : [...couples, ...alone]
  return uniquePeople(families.flatMap(family => family.children ?? []))
}

export function addedRelative(
  person,
  previous,
  saved,
  halfSiblings,
  previousHalfSiblings
) {
  const {item, result, body, slot} = saved
  const family = body.family ?? slot.family
  const group = {...slot, family: body.parent_alone ? undefined : family}
  const candidates = relativesIn(
    familyGroups(person, halfSiblings),
    group,
    person.handle
  )
  const old = new Set(
    relativesIn(
      familyGroups(previous, previousHalfSiblings),
      group,
      person.handle
    ).map(relative => relative.handle)
  )
  const created =
    typeof result.created === 'string' ? result.created : result.created?.handle
  const handle =
    created ??
    result.person?.handle ??
    item.new_person?.handle ??
    item.already?.person?.handle ??
    (slot.kind === 'marriage' && typeof body.value === 'string'
      ? body.value
      : undefined)
  if (handle) {
    const exact = candidates.find(candidate => candidate.handle === handle)
    if (exact) return exact
  }
  const name = (body.proposed?.sibling ?? body.new_person)?.name
  const matches = candidates.filter(
    candidate =>
      !old.has(candidate.handle) &&
      name &&
      candidate.name_given?.trim() === name.first_name &&
      [candidate.name_surname, candidate.name_suffix]
        .filter(Boolean)
        .join(' ')
        .trim() === name.surname
  )
  if (matches.length === 1) return matches[0]
  return undefined
}

const waitingLabel = ({state, admin_review: adminReview}) =>
  adminReview || state === 'validated-needs-review'
    ? 'Waiting for an admin'
    : 'Waiting for one more relative'

const firstName = profile => profile?.name_given || personProfileName(profile)
const yearOf = (profile, fact) =>
  String(profile?.[fact]?.date ?? '').match(/\b\d{4}\b/)?.[0]
const personHref = profile =>
  profile?.gramps_id ? `/person/${encodeURIComponent(profile.gramps_id)}` : ''

export class GrampsjsFamilyPicture extends GrampsjsAppStateMixin(LitElement) {
  static get properties() {
    return {
      person: {attribute: false},
      items: {attribute: false},
      halfSiblings: {attribute: false},
      saved: {attribute: false},
      _slot: {state: true},
      _parentSlot: {state: true},
      _menu: {state: true},
      _returning: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      css`
        :host,
        section,
        .group {
          display: grid;
          gap: 12px;
          grid-template-columns: minmax(0, 1fr);
        }
        section {
          margin-block-end: 12px;
        }
        h4,
        h5,
        p {
          margin: 0;
        }
        h5 {
          font-size: 1em;
        }
        .group {
          grid-template-columns: repeat(
            auto-fit,
            minmax(min(100%, 13rem), 1fr)
          );
          align-items: start;
          gap: 8px;
        }
        .couple,
        .card,
        .pending {
          min-inline-size: 0;
          padding: 8px 12px;
          border: 1px solid var(--companion-border);
          border-radius: 8px;
        }
        .couple {
          display: grid;
          gap: 8px;
        }
        .card {
          display: grid;
          align-content: center;
          min-block-size: 44px;
          box-sizing: border-box;
          background: var(--companion-surface);
        }
        a.card {
          color: var(--companion-accent);
        }
        .highlight {
          outline: 2px solid var(--companion-accent);
          outline-offset: -2px;
        }
        .just-added {
          display: flex;
          align-items: center;
          gap: 4px;
          color: var(--companion-accent);
        }
        .pending {
          background: var(--companion-surface);
          color: var(--companion-muted);
          border-style: dashed;
        }
        .slot {
          border: 1px dashed var(--companion-muted);
          border-radius: 8px;
          --md-outlined-button-outline-width: 0px;
          --md-outlined-button-container-height: auto;
        }
        .choices {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
        }
        @media (max-width: 480px) {
          .group {
            grid-template-columns: minmax(0, 1fr);
          }
        }
      `,
    ]
  }

  constructor() {
    super()
    this.items = []
  }

  get _name() {
    return firstName(this.person.profile)
  }

  get _pending() {
    return this.items.filter(item => isFamilySlotItem(item, this.person.handle))
  }

  updated(changed) {
    if (changed.has('saved') && this.saved?.relative && !this._slot) {
      this.renderRoot
        .querySelector('.highlight')
        ?.scrollIntoView({block: 'nearest', behavior: 'auto'})
    }
  }

  _open(kind, {family, role, field, parentAlone, trigger} = {}) {
    if (this._refreshing) return
    this._menu = null
    this._returning = false
    this._trigger = trigger
    this._slot = {
      kind,
      person: this.person.handle,
      family,
      role,
      field,
      parentAlone,
    }
    this._parentSlot = null
  }

  async _close() {
    if (this._parentSlot) {
      this._parentSlot = null
      this._returning = false
      return
    }
    this._slot = null
    await this.updateComplete
    if (this._trigger?.isConnected) this._trigger.focus()
    else focusCompanionMessage(this, '#add-someone')
  }

  _saved(event) {
    if (this._parentSlot) {
      this._parentSlot = null
      this._returning = true
      focusCompanionMessage(this, '#resume-sibling')
    } else this._slot = null
    fireEvent(this, 'companion:picture-saved', event.detail)
  }

  _resumeSibling() {
    this._returning = false
  }

  _renderForm(slot, suspended) {
    if (!slot) return nothing
    const primaryFamily = parentGroups(this.person.profile)[0]?.handle
    const waitingParentRoles = this._pending
      .filter(item => {
        const family = targetFamily(item)
        return (
          item.kind === 'parent' &&
          ['mother', 'father'].includes(item.parent_role) &&
          (!family || family === primaryFamily)
        )
      })
      .map(item => item.parent_role)
    return keyed(
      slot,
      html`<grampsjs-slot-form
        .appState=${this.appState}
        .slot=${slot}
        .person=${this.person}
        .waitingParentRoles=${waitingParentRoles}
        ?suspended=${suspended}
        @companion:slot-cancelled=${this._close}
        @companion:slot-saved=${this._saved}
        @companion:parent-needed=${event => {
          this._parentSlot = {
            kind: 'parent',
            person: this.person.handle,
            role: event.detail.role,
            family: primaryFamily,
          }
        }}
      ></grampsjs-slot-form>`
    )
  }

  _slotButton(kind, label, options = {}) {
    return html`<md-outlined-button
      class="slot"
      aria-label=${options.spoken ?? label}
      @click=${event =>
        this._open(kind, {...options, trigger: event.currentTarget})}
      >+ ${label}</md-outlined-button
    >`
  }

  _pendingSlot(item) {
    return html`<div class="pending">
      <strong
        >${item.proposed_name || item.proposed || this._('Unknown')}</strong
      >
      <p>${this._(waitingLabel(item))}</p>
      <grampsjs-companion-overlays
        .appState=${this.appState}
        .items=${[item]}
        slot-summary
      ></grampsjs-companion-overlays>
    </div>`
  }

  _slots(kind, label, options = {}, showEmpty = true, matchesFamily) {
    const pending = this._pending.filter(
      item =>
        slotKinds[item.kind] === kind &&
        (!options.role || item.parent_role === options.role) &&
        (matchesFamily
          ? matchesFamily(targetFamily(item))
          : targetFamily(item) === options.family)
    )
    return pending.length
      ? html`${repeat(
          pending,
          item => item.id,
          item => this._pendingSlot(item)
        )}
        ${kind !== 'parent' && showEmpty
          ? this._slotButton(kind, label, options)
          : nothing}`
      : showEmpty
      ? this._slotButton(kind, label, options)
      : nothing
  }

  _card(profile, kind, role) {
    const name = personProfileName(profile)
    const href = personHref(profile)
    const highlighted =
      this.saved?.relative?.handle === profile.handle &&
      this.saved.slot.kind === kind
    const years = namesakeYears(
      {
        birth_year: yearOf(profile, 'birth'),
        death_year: yearOf(profile, 'death'),
      },
      this._.bind(this)
    )
    const content = html`
      <strong>${name}</strong>
      ${highlighted && role
        ? html`<span>${years ? this._('%s, %s', role, years) : role}</span>`
        : years
        ? html`<span>${years}</span>`
        : nothing}
      ${highlighted ? renderJustAddedBadge(this._.bind(this)) : nothing}
    `
    const classes = highlighted ? 'card highlight' : 'card'
    return html`
      ${href
        ? html`<a class=${classes} href=${href}>${content}</a>`
        : html`<div class=${classes}>${content}</div>`}
      ${highlighted && !this._receiptOutsidePicture
        ? this._renderSaved()
        : nothing}
    `
  }

  _relationship(kind, profile, role) {
    const gender = profile?.gender
    const label = {
      birth: gender === 1 ? 'Son' : gender === 0 ? 'Daughter' : 'Child',
      sibling:
        gender === 1
          ? 'Brother'
          : gender === 0
          ? 'Sister'
          : 'Brother or sister',
      parent: role === 'mother' ? 'Mother' : 'Father',
      marriage: 'Partner',
    }[kind]
    return label ? this._(label) : ''
  }

  get _receiptOutsidePicture() {
    return this.saved && (!this.saved.relative || this._slot)
  }

  get _refreshing() {
    return this.saved?.profileRefresh || this.saved?.relationshipRefresh
  }

  _savedFact(slot) {
    const labels = {
      death: 'Saved %s’s death.',
      name: 'Saved %s’s name.',
      'birth.date': 'Saved %s’s birthday.',
      'birth.place': 'Saved where %s was born.',
    }
    const label = labels[slot.field ?? slot.kind]
    return label
      ? this._(label, this._name)
      : this._('Thank you. The tree has been updated.')
  }

  _renderSaved() {
    if (!this.saved) return nothing
    const {
      item,
      slot,
      relative,
      body,
      applied,
      undone,
      message: feedback,
      result,
    } = this.saved
    const proposed = (body.proposed?.sibling ?? body.new_person)?.name
    const linkedPartner =
      slot.kind === 'marriage' && typeof body.value === 'string'
        ? item.proposed
        : undefined
    const name = relative
      ? firstName(relative)
      : item.proposed_name ||
        linkedPartner ||
        [proposed?.first_name, proposed?.surname].filter(Boolean).join(' ')
    const families = this.person.profile?.families ?? []
    const target = targetFamily(item) ?? body.family
    const partner =
      families.find(family => target && family.handle === target) ??
      (body.other_parent &&
        relative &&
        families.find(family =>
          family.children?.some(child => child.handle === relative.handle)
        ))
    const repeatSlot =
      slot.kind === 'birth'
        ? {
            ...slot,
            family: body.parent_alone
              ? undefined
              : partner?.handle ?? slot.family,
            parentAlone: body.parent_alone,
          }
        : slot
    const other = partner ? partnerOf(partner, this.person.handle) : null
    const otherName = other
      ? firstName(other)
      : body.other_parent?.name?.first_name
    const owners =
      otherName && !body.parent_alone
        ? this._('%s and %s', this._name, otherName)
        : this._name
    const relationship = this._relationship(slot.kind, relative, slot.role)
    const message = undone
      ? feedback || this._('The change was undone.')
      : !applied
      ? this._(
          waitingLabel({
            ...item,
            admin_review: result.admin_review ?? item.admin_review,
          })
        )
      : name && relationship
      ? this._(
          '%s is now %s’s %s.',
          name,
          owners,
          relationship.toLocaleLowerCase()
        )
      : this._savedFact(slot)
    return html`<grampsjs-just-added
      .appState=${this.appState}
      .saved=${this.saved}
      .message=${message}
      .name=${name}
      .href=${personHref(relative)}
      .offerAnother=${!this._slot}
      .focusStatus=${!this._slot || this._returning}
      @companion:add-another=${() => this._open(repeatSlot.kind, repeatSlot)}
    ></grampsjs-just-added>`
  }

  _renderParents(families) {
    const handles = new Set(
      families.map(family => family.handle).filter(Boolean)
    )
    const groups = families.length ? families : [{}]
    return html`<section aria-label=${this._('Parents')}>
      <h4>${this._('Parents')}</h4>
      ${groups.map(
        (family, index) => html`<div class="group">
          ${['mother', 'father'].map(role => {
            const parent = family[role]
            return html`
              ${parent?.handle
                ? this._card(
                    parent,
                    'parent',
                    this._relationship('parent', parent, role)
                  )
                : nothing}
              ${this._slots(
                'parent',
                this._(
                  role === 'mother' ? 'Add %s’s mother' : 'Add %s’s father',
                  this._name
                ),
                {role, family: family.handle},
                index === 0 && !parent?.handle,
                target =>
                  target === family.handle ||
                  (index === 0 && !handles.has(target))
              )}
            `
          })}
        </div>`
      )}
      ${this._pending
        .filter(
          item =>
            item.kind === 'parent' &&
            !['mother', 'father'].includes(item.parent_role)
        )
        .map(item => this._pendingSlot(item))}
    </section>`
  }

  _renderChildren(familyList) {
    return uniquePeople(
      familyList.flatMap(family => family.children ?? [])
    ).map(child =>
      this._card(child, 'birth', this._relationship('birth', child))
    )
  }

  _renderCouples(couples, alone) {
    const knownCouples = new Set(couples.map(family => family.handle))
    return html`<section aria-label=${this._('Partners and children')}>
      <h4>${this._('Partners and children')}</h4>
      ${couples.map(family => {
        const partner = partnerOf(family, this.person.handle)
        const title = this._('%s and %s', this._name, firstName(partner))
        return html`<div class="couple" role="group" aria-label=${title}>
          <h5>${title}</h5>
          <div class="group">
            ${this._card(
              partner,
              'marriage',
              this._relationship('marriage', partner)
            )}
            ${this._renderChildren([family])}
            ${this._slots('birth', this._('Add their child'), {
              family: family.handle,
              spoken: this._(
                'Add a child of %s and %s',
                this._name,
                firstName(partner)
              ),
            })}
          </div>
        </div>`
      })}
      <div class="group">
        ${this._slots(
          'marriage',
          this._('Add a partner'),
          {
            spoken: this._('Add a partner for %s', this._name),
          },
          true,
          () => true
        )}
        ${this._renderChildren(alone)}
        ${this._slots(
          'birth',
          this._('Add %s’s child', this._name),
          {},
          true,
          family => !knownCouples.has(family)
        )}
      </div>
    </section>`
  }

  _renderMenu() {
    const fixing = this._menu === 'fix'
    const choices = fixing
      ? [
          ['correction', this._('Name'), 'name'],
          ['correction', this._('Birthday'), 'birth.date'],
          ['correction', this._('Where they were born'), 'birth.place'],
          ['death', this._('Report a death')],
        ]
      : [
          ['marriage', this._('Add a partner')],
          ['birth', this._('Add %s’s child', this._name)],
          ['sibling', this._('Add a brother or sister')],
        ]
    return html`
      <div class="choices">
        <md-outlined-button
          id="add-someone"
          aria-expanded=${this._menu === 'add'}
          @click=${() => {
            this._menu = this._menu === 'add' ? null : 'add'
          }}
        >
          ${this._('Add someone else')}
        </md-outlined-button>
        <md-outlined-button
          aria-expanded=${fixing}
          @click=${() => {
            this._menu = fixing ? null : 'fix'
          }}
        >
          ${this._('Fix something')}
        </md-outlined-button>
      </div>
      ${this._menu
        ? html`<div class="choices">
            ${choices.map(([kind, label, field]) =>
              this._slotButton(kind, label, {field})
            )}
          </div>`
        : nothing}
    `
  }

  render() {
    if (!this.person) return nothing
    const {parentFamilies, couples, alone, siblings} = familyGroups(
      this.person,
      this.halfSiblings
    )
    return html`
      ${this._receiptOutsidePicture ? this._renderSaved() : nothing}
      ${this._renderForm(
        this._slot,
        Boolean(this._parentSlot || this._returning)
      )}
      ${this._renderForm(this._parentSlot, false)}
      ${this._returning
        ? html`<md-outlined-button
            id="resume-sibling"
            @click=${this._resumeSibling}
          >
            ${this._('Back to adding a brother or sister')}
          </md-outlined-button>`
        : nothing}
      <div class="picture" ?inert=${!!(this._slot || this._refreshing)}>
        ${this._renderParents(parentFamilies)}
        ${this._renderCouples(couples, alone)}
        <section aria-label=${this._('Brothers and sisters')}>
          <h4>${this._('Brothers and sisters')}</h4>
          <div class="group">
            ${siblings.map(sibling =>
              this._card(
                sibling,
                'sibling',
                this._relationship('sibling', sibling)
              )
            )}
            ${this._slots(
              'sibling',
              this._('Add a brother or sister'),
              {
                spoken: this._('Add a brother or sister for %s', this._name),
              },
              true,
              () => true
            )}
          </div>
        </section>
        ${this._renderMenu()}
      </div>
    `
  }
}

customElements.define('grampsjs-family-picture', GrampsjsFamilyPicture)
