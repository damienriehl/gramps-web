import {css, html, LitElement, nothing} from 'lit'
import {keyed} from 'lit/directives/keyed.js'
import {repeat} from 'lit/directives/repeat.js'

import {companionRequest} from '../companionApi.js'
import {
  canAddAtPlacement,
  canKeepCompanionGrant,
  canShowFamilyPicture,
  companionGrant,
  companionStyles,
  focusCompanionMessage,
  isOpenCompanionState,
} from '../companionDisplay.js'
import {listAvatarStyles} from '../SharedStyles.js'
import {GrampsjsAppStateMixin} from '../mixins/GrampsjsAppStateMixin.js'
import {personProfileName} from '../personName.js'
import {namesakeYears} from '../reviewCard.js'
import {fireEvent} from '../util.js'
import {canAskGap, gapSlots, renderJustAddedBadge} from './GrampsjsJustAdded.js'
import {renderPersonAvatar} from './personListUtils.js'
import './GrampsjsCompanionOverlays.js'
import './GrampsjsSlotForm.js'
import './GrampsjsSeveralChildren.js'

const slotKinds = {
  parent: 'parent',
  partner: 'marriage',
  marriage: 'marriage',
  birth: 'birth',
  adoption: 'birth',
  sibling: 'sibling',
}
const parentRoles = ['mother', 'father']
const parentFamilyLabels = new Map([
  ['Adopted', 'Adoptive parents'],
  ['Stepchild', 'Stepparents'],
  ['Foster', 'Foster parents'],
])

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

function parentFamilyLabel(person, handle) {
  const family = person.extended?.parent_families?.find(
    family => family?.handle === handle
  )
  const child = family?.child_ref_list?.find(ref => ref.ref === person.handle)
  const labels = new Set(
    [child?.mrel, child?.frel]
      .map(relation => parentFamilyLabels.get(relation))
      .filter(Boolean)
  )
  return labels.size === 1 ? [...labels][0] : 'Other parents'
}

const parentHandles = family =>
  parentRoles.map(role => family[role]?.handle).filter(Boolean)

const hasChild = (family, handle) =>
  family.children?.some(child => child.handle === handle)

function sharedParentLabel(handle, parentFamilies, halfSiblingFamilies) {
  if (parentFamilies.some(family => hasChild(family, handle))) return ''
  const siblingParents = new Set(
    halfSiblingFamilies
      .filter(family => hasChild(family, handle))
      .flatMap(parentHandles)
  )
  const shared = new Map()
  for (const family of parentFamilies) {
    for (const role of parentRoles) {
      const parent = family[role]?.handle
      if (siblingParents.has(parent)) shared.set(parent, role)
    }
  }
  if (shared.size !== 1) return ''
  return [...shared.values()][0] === 'mother' ? 'Same mother' : 'Same father'
}

export const halfSiblingSources = person =>
  parentGroups(person?.profile)
    .map(family =>
      JSON.stringify([
        family.handle,
        family.mother?.handle,
        family.father?.handle,
      ])
    )
    .sort()
    .join()

export async function readHalfSiblingFamilies(person, {apiGet, i18n}) {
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
      return (data.profile?.families ?? []).filter(
        family =>
          !known.has(family.handle) &&
          parentHandles(family).includes(parent.handle)
      )
    })
  )
  return {
    families: reads.flatMap(read =>
      read.status === 'fulfilled' ? read.value : []
    ),
    success: reads.every(read => read.status === 'fulfilled'),
  }
}

function familyGroups(person, halfSiblingFamilies = []) {
  const profile = person.profile ?? {}
  const parentFamilies = parentGroups(profile)
  const families = (profile.families ?? []).filter(family => family.handle)
  const siblings = uniquePeople([
    ...halfSiblingFamilies.flatMap(family => family.children ?? []),
    ...parentFamilies.flatMap(family => family.children ?? []),
  ]).filter(sibling => sibling.handle !== person.handle)
  const couples = families.filter(family => partnerOf(family, person.handle))
  const alone = families.filter(family => !partnerOf(family, person.handle))
  return {parentFamilies, siblings, couples, alone}
}

function portraitSources(person, halfSiblingFamilies) {
  const {parentFamilies, couples, alone} = familyGroups(
    person,
    halfSiblingFamilies
  )
  const sources = new Map()
  const add = (family, extend, relatives) => {
    const handles = relatives
      .map(relative => relative?.handle)
      .filter(handle => handle && handle !== person.handle)
    if (!family.gramps_id || !handles.length) return
    // These are the same family extensions used by the relationships list.
    const url = `/api/families/?gramps_id=${encodeURIComponent(
      family.gramps_id
    )}&extend=${extend}`
    const source = sources.get(url) ?? new Set()
    handles.forEach(handle => source.add(handle))
    sources.set(url, source)
  }
  for (const family of [...parentFamilies, ...couples]) {
    add(family, 'father_handle,mother_handle', [family.father, family.mother])
  }
  for (const family of [
    ...parentFamilies,
    ...couples,
    ...alone,
    ...halfSiblingFamilies,
  ]) {
    add(family, 'child_ref_list', family.children ?? [])
  }
  return sources
}

const relativesIn = (
  {parentFamilies, siblings, couples, alone},
  slot,
  person
) => {
  if (slot.kind === 'parent')
    return uniquePeople(
      parentFamilies
        .filter(family => !slot.family || family.handle === slot.family)
        .map(family => family[slot.role])
    )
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
  halfSiblingFamilies,
  previousHalfSiblingFamilies
) {
  const {item, result, body, slot} = saved
  const group = {...slot, family: body.family ?? slot.family}
  const candidates = relativesIn(
    familyGroups(person, halfSiblingFamilies),
    group,
    person.handle
  )
  const old = new Set(
    relativesIn(
      familyGroups(previous, previousHalfSiblingFamilies),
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
  if (handle) return candidates.find(candidate => candidate.handle === handle)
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
      kinConfirmation: {type: String},
      halfSiblingFamilies: {attribute: false},
      saved: {attribute: false},
      _slot: {state: true},
      _parentSlot: {state: true},
      _menu: {state: true},
      _returning: {state: true},
      _gapError: {state: true},
      _gapSaved: {state: true},
      _batchSaved: {state: true},
    }
  }

  static get styles() {
    return [
      companionStyles,
      listAvatarStyles,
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
          grid-template-columns: 40px minmax(0, 1fr);
          align-items: center;
          gap: 12px;
          min-block-size: 44px;
          box-sizing: border-box;
          background: var(--companion-surface);
        }
        .card-portrait {
          inline-size: 40px;
          block-size: 40px;
          border-radius: 50%;
          background: var(--grampsjs-color-icon-background);
        }
        .card-details {
          display: grid;
          min-inline-size: 0;
        }
        a.card {
          color: var(--companion-accent);
        }
        .card small {
          color: var(--companion-muted);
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
    this.halfSiblingFamilies = []
    this._batchSaved = []
    this._portraitReads = new Map()
  }

  willUpdate(changed) {
    this._syncPortraits()
    this._portraits = this._readablePortraits()
    const features = this.appState.companionFeatures
    const former = changed.get('appState')
    if (
      features?.several !== true ||
      !canShowFamilyPicture(this.appState) ||
      (former && former.auth !== this.appState.auth) ||
      (changed.has('person') &&
        changed.get('person')?.handle !== this.person?.handle)
    ) {
      if (this._slot?.several) this._slot = null
      if (this._batchSaved.length) this._batchSaved = []
    }
    if (features?.gaps !== true) {
      if (this._slot?.gap) this._slot = null
      this._gapSaved = null
    }
    if (!this._canAddSibling && this._slot?.kind === 'sibling') {
      this._slot = null
      this._parentSlot = null
      this._returning = false
    }
    if (
      this._slot &&
      !canAddAtPlacement(this.appState, this._slot.kind, this._slot.family)
    )
      this._slot = null
    if (
      this._parentSlot &&
      !canAddAtPlacement(this.appState, 'parent', this._parentSlot.family)
    )
      this._parentSlot = null
    if (
      !this._offerGap ||
      !canAddAtPlacement(this.appState, gapSlots[this._gapError?.fact]?.kind) ||
      (changed.has('saved') &&
        changed.get('saved')?.item.id !== this.saved?.item.id) ||
      (former && former.auth !== this.appState.auth)
    ) {
      this._gapError = null
    }
    if (this._gapOpening && !this._gapOpening.isCurrent()) this._cancelGapOpen()
  }

  connectedCallback() {
    super.connectedCallback()
    this.requestUpdate()
  }

  disconnectedCallback() {
    this._clearPortraits()
    this._cancelGapOpen()
    super.disconnectedCallback()
  }

  _clearPortraits() {
    for (const {controller} of this._portraitReads.values()) controller.abort()
    this._portraitReads.clear()
  }

  _syncPortraits() {
    const {appState, person} = this
    const eligible =
      this.isConnected && person && canShowFamilyPicture(appState)
    if (
      !eligible ||
      this._portraitPerson !== person ||
      !canKeepCompanionGrant(appState, this._portraitGrant)
    ) {
      this._clearPortraits()
      this._portraitPerson = person
      this._portraitGrant = companionGrant(appState)
    }
    if (!eligible || !appState.apiGet) return

    const sources = portraitSources(person, this.halfSiblingFamilies)
    for (const [url, read] of this._portraitReads) {
      if (sources.has(url)) {
        read.handles = sources.get(url)
      } else {
        read.controller.abort()
        this._portraitReads.delete(url)
      }
    }
    for (const [url, handles] of sources) {
      if (this._portraitReads.has(url)) continue
      const read = {handles, controller: new AbortController()}
      this._portraitReads.set(url, read)
      this._readPortraits(url, read)
    }
  }

  async _readPortraits(url, read) {
    const {signal} = read.controller
    try {
      const {data} = await this.appState.apiGet(url, {background: true, signal})
      const extended = data?.[0]?.extended
      if (signal.aborted || !extended) return
      read.people = [
        extended.father,
        extended.mother,
        ...(extended.children ?? []),
      ]
      this.requestUpdate()
    } catch {
      // Keep the usual icons when the optional family read fails.
    }
  }

  _readablePortraits() {
    const portraits = new Map()
    const {photoStatus} = this.appState
    if (photoStatus === 'pending' || photoStatus === 'failed') return portraits
    for (const {handles, people} of this._portraitReads.values()) {
      for (const person of people ?? []) {
        if (handles.has(person?.handle) && person.media_list?.length)
          portraits.set(person.handle, person)
      }
    }
    return portraits
  }

  _cancelGapOpen() {
    this._gapOpening?.controller.abort()
    this._gapOpening = null
  }

  get _name() {
    return firstName(this.person.profile)
  }

  get _pending() {
    return this.items.filter(item => isFamilySlotItem(item, this.person.handle))
  }

  get _canAddSibling() {
    return this.appState.companionFeatures?.siblings === true
  }

  _open(
    kind,
    {
      family,
      childFamily,
      role,
      field,
      firstBirth,
      trigger,
      subject,
      gap,
      several,
      title,
    } = {}
  ) {
    if (
      this._refreshing ||
      !canAddAtPlacement(this.appState, kind, family) ||
      (kind === 'sibling' && !this._canAddSibling)
    )
      return
    this._gapError = null
    this._gapSaved = null
    this._menu = null
    this._returning = false
    this._trigger = trigger
    this._slot = {
      kind,
      person: subject?.handle ?? this.person.handle,
      family,
      ...(childFamily && {childFamily}),
      role,
      field,
      ...(firstBirth && {firstBirth}),
      ...(gap && {gap, subject}),
      ...(several && {several, title}),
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
    const {slot, result} = event.detail
    if (slot.person !== this.person.handle) {
      this._slot = null
      const {item} = result
      const applied =
        result.applied || ['applied', 'validated'].includes(item.state)
      this._gapSaved = {item, slot, applied}
      fireEvent(this, 'companion:item-updated', {item})
      return
    }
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

  _keepBatchReceipt({detail}) {
    if (!this._slot?.several || this._slot !== detail.slot) return
    if (this._batchSaved.some(saved => saved.item.id === detail.item.id)) return
    this._batchSaved = [...this._batchSaved, {...detail, previous: this.person}]
  }

  _updateBatchReceipt({detail: {item, undoMessage}}) {
    if (!this._batchSaved.some(saved => saved.item.id === item.id)) return
    this._batchSaved = this._batchSaved.map(saved =>
      saved.item.id === item.id
        ? {...saved, item, undoMessage, undone: item.state === 'reversed'}
        : saved
    )
  }

  _renderForm(slot, suspended) {
    if (!slot) return nothing
    if (slot.several)
      return keyed(
        slot,
        html`<grampsjs-several-children
          .appState=${this.appState}
          .person=${this.person}
          .slot=${slot}
          @companion:slot-cancelled=${this._close}
          @companion:batch-row-saved=${this._keepBatchReceipt}
          @companion:item-updated=${this._updateBatchReceipt}
          @companion:item-conflict=${this._updateBatchReceipt}
        ></grampsjs-several-children>`
      )
    const primaryFamily = parentGroups(this.person.profile)[0]?.handle
    const waitingParentRoles = this._pending
      .filter(item => {
        const family = targetFamily(item)
        return (
          item.kind === 'parent' &&
          parentRoles.includes(item.parent_role) &&
          (!family || family === primaryFamily)
        )
      })
      .map(item => item.parent_role)
    return keyed(
      slot,
      html`<grampsjs-slot-form
        .appState=${this.appState}
        .slot=${slot}
        .person=${slot.subject ?? this.person}
        .waitingParentRoles=${waitingParentRoles}
        ?suspended=${suspended}
        @companion:slot-cancelled=${this._close}
        @companion:slot-saved=${this._saved}
        @companion:parent-needed=${event => {
          if (!canAddAtPlacement(this.appState, 'parent', primaryFamily)) return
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
    if (!canAddAtPlacement(this.appState, kind, options.family)) return nothing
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
        .kinConfirmation=${this.kinConfirmation}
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

  _card(profile, kind, role, subtitle, batchRelatives) {
    const name = personProfileName(profile)
    const href = personHref(profile)
    const highlighted =
      (this.saved?.relative?.handle === profile.handle &&
        this.saved.slot.kind === kind &&
        (kind !== 'sibling' || this._canAddSibling)) ||
      batchRelatives?.has(profile.handle)
    const years = namesakeYears(
      {
        birth_year: yearOf(profile, 'birth'),
        death_year: yearOf(profile, 'death'),
      },
      this._.bind(this)
    )
    const content = html`
      <div class="card-portrait" aria-hidden="true">
        ${renderPersonAvatar(this._portraits.get(profile.handle), {
          hidden: this.appState.hiddenPhotos,
        })}
      </div>
      <div class="card-details">
        <strong>${name}</strong>
        ${subtitle ? html`<small>${this._(subtitle)}</small>` : nothing}
        ${highlighted && role
          ? html`<span>${years ? this._('%s, %s', role, years) : role}</span>`
          : years
          ? html`<span>${years}</span>`
          : nothing}
        ${highlighted ? renderJustAddedBadge(this._.bind(this)) : nothing}
      </div>
    `
    const classes = highlighted ? 'card highlight' : 'card'
    return html`
      ${href
        ? html`<a class=${classes} href=${href}>${content}</a>`
        : html`<div class=${classes}>${content}</div>`}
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

  get _refreshing() {
    if (this.saved?.slot.kind === 'sibling' && !this._canAddSibling)
      return false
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

  _renderSaved(saved = this.saved, batch = false) {
    if (!saved || (saved.slot.kind === 'sibling' && !this._canAddSibling))
      return nothing
    const {item, slot, relative, body, applied, undone} = saved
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
            family: partner?.handle ?? slot.family,
            childFamily: partner ?? slot.childFamily,
          }
        : slot
    const other = partner ? partnerOf(partner, this.person.handle) : null
    const otherName = other
      ? firstName(other)
      : body.other_parent?.name?.first_name
    const owners = otherName
      ? this._('%s and %s', this._name, otherName)
      : this._name
    const relationship = this._relationship(slot.kind, relative, slot.role)
    const message = undone
      ? this._('The change was undone.')
      : !applied
      ? this._(waitingLabel(item))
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
      .saved=${saved}
      .message=${message}
      .name=${name}
      .href=${personHref(relative)}
      .offerAnother=${!batch &&
      !this._slot &&
      canAddAtPlacement(this.appState, repeatSlot.kind, repeatSlot.family) &&
      (slot.kind !== 'sibling' || this._canAddSibling)}
      .focusStatus=${batch
        ? Boolean(undone || saved.undoMessage)
        : !this._slot || this._returning}
      .offerGap=${!batch && this._offerGap}
      @companion:add-another=${() => this._open(repeatSlot.kind, repeatSlot)}
      @companion:answer-gap=${event => this._openGap(event.detail)}
      @companion:item-updated=${batch ? this._updateBatchReceipt : nothing}
      @companion:item-conflict=${batch ? this._updateBatchReceipt : nothing}
    ></grampsjs-just-added>`
  }

  get _offerGap() {
    return (
      !this._slot &&
      canAskGap(this.appState, this.saved) &&
      !this.items.some(
        item =>
          item.person?.handle === this.person.handle &&
          ['death', 'parent'].includes(item.kind) &&
          (isOpenCompanionState(item.state) || item.awaiting_confirmation)
      )
    )
  }

  async _openGap(gap) {
    const choice = gapSlots[gap?.fact]
    if (
      !Object.hasOwn(gapSlots, gap?.fact) ||
      !canAddAtPlacement(this.appState, choice.kind) ||
      !this._offerGap ||
      this._gapOpening
    )
      return
    const {auth, apiGet, i18n} = this.appState
    const session = auth.session
    const savedId = this.saved.item.id
    const person = this.person.handle
    const path = `/people/${encodeURIComponent(this.saved.slot.person)}/gap`
    const controller = new AbortController()
    const isCurrent = () =>
      !controller.signal.aborted &&
      this.isConnected &&
      this._offerGap &&
      canAddAtPlacement(this.appState, choice.kind) &&
      this.appState.auth === auth &&
      auth.session === session &&
      this.saved?.item.id === savedId &&
      this.person.handle === person
    let subject = this.person
    const opening = {controller, isCurrent}
    this._gapOpening = opening
    this._gapError = null
    try {
      if (gap.person !== subject.handle) {
        const locale = encodeURIComponent(i18n.lang || 'en')
        const {data} = await apiGet(
          `/api/people/${encodeURIComponent(
            gap.person
          )}?locale=${locale}&profile=all&precision=1`,
          {background: true}
        )
        subject = data
        if (subject?.handle !== gap.person) throw new Error()
      }
      if (!isCurrent()) return
      const {gap: offered} = await companionRequest(auth, path, {
        signal: controller.signal,
      })
      if (
        isCurrent() &&
        offered?.person === gap.person &&
        offered.fact === gap.fact
      )
        this._open(choice.kind, {
          ...choice,
          subject,
          gap: gap.fact,
          family:
            choice.kind === 'parent'
              ? parentGroups(subject.profile)[0]?.handle
              : undefined,
        })
    } catch {
      if (isCurrent()) this._gapError = gap
    } finally {
      if (this._gapOpening === opening) this._gapOpening = null
    }
  }

  _renderParents(families) {
    const pending = this._pending.filter(item => item.kind === 'parent')
    const groups = families.length ? families : [{}]
    if (
      !pending.length &&
      !groups.some(
        family =>
          parentHandles(family).length ||
          canAddAtPlacement(this.appState, 'parent', family.handle)
      )
    )
      return nothing
    const handles = new Set(
      families.map(family => family.handle).filter(Boolean)
    )
    const parents = this._('Parents')
    return html`<section aria-label=${parents}>
      <h4>${parents}</h4>
      ${groups.map((family, index) => {
        const title = index
          ? this._(parentFamilyLabel(this.person, family.handle))
          : parents
        return html`<div class="couple" role="group" aria-label=${title}>
          ${index ? html`<h5>${title}</h5>` : nothing}
          <div class="group">
            ${parentRoles.map(role => {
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
                  !parent?.handle,
                  target =>
                    target === family.handle ||
                    (index === 0 && !handles.has(target))
                )}
              `
            })}
          </div>
          ${this._familyDetails(family, title)}
        </div>`
      })}
      ${pending
        .filter(item => !parentRoles.includes(item.parent_role))
        .map(item => this._pendingSlot(item))}
    </section>`
  }

  _renderChildren(familyList, batchRelatives) {
    return uniquePeople(
      familyList.flatMap(family => family.children ?? [])
    ).map(child =>
      this._card(
        child,
        'birth',
        this._relationship('birth', child),
        undefined,
        batchRelatives
      )
    )
  }

  get _canOpenEditors() {
    return (
      canShowFamilyPicture(this.appState) && this.appState.permissions.canEdit
    )
  }

  _familyDetails(family, title) {
    if (!this._canOpenEditors || !family.gramps_id) return nothing
    return html`<md-text-button
      href=${`/family/${encodeURIComponent(family.gramps_id)}/edit`}
      aria-label=${this._('More details for %s', title)}
      >${this._('More details')}</md-text-button
    >`
  }

  _renderCouples(couples, alone, batchRelatives) {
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
            ${this._renderChildren([family], batchRelatives)}
            ${this._slots('birth', this._('Add their child'), {
              family: family.handle,
              childFamily: family,
              spoken: this._(
                'Add a child of %s and %s',
                this._name,
                firstName(partner)
              ),
            })}
          </div>
          ${this.appState.companionFeatures?.several === true &&
          canAddAtPlacement(this.appState, 'birth', family.handle)
            ? html`<md-text-button
                aria-label=${this._('Add several children of %s', title)}
                @click=${event => {
                  this._open('birth', {
                    family: family.handle,
                    childFamily: family,
                    several: true,
                    title,
                    trigger: event.currentTarget,
                  })
                }}
                >${this._('Add several children')}</md-text-button
              >`
            : nothing}
          ${this._familyDetails(family, title)}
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
        ${this._renderChildren(alone, batchRelatives)}
        ${this._slots(
          'birth',
          this._('Add %s’s child', this._name),
          {},
          true,
          family => !knownCouples.has(family)
        )}
      </div>
      ${alone.map((family, index) =>
        this._familyDetails(
          family,
          this._('Family %s of %s', index + 1, this._name)
        )
      )}
    </section>`
  }

  _renderMenu() {
    const adding = this._menu === 'add'
    return html`
      <div class="choices">
        <md-outlined-button
          id="add-someone"
          aria-expanded=${adding}
          @click=${() => {
            this._menu = adding ? null : 'add'
          }}
        >
          ${this._('Add someone else')}
        </md-outlined-button>
        ${Object.keys(this.person.profile?.birth ?? {}).length
          ? nothing
          : this._slotButton('correction', this._('Birth date'), {
              field: 'birth.date',
              firstBirth: true,
            })}
      </div>
      ${adding
        ? html`<div class="choices">
            ${this._slotButton('marriage', this._('Add a partner'))}
            ${this._slotButton('birth', this._('Add %s’s child', this._name))}
            ${this._canAddSibling
              ? this._slotButton('sibling', this._('Add a brother or sister'))
              : nothing}
          </div>`
        : nothing}
    `
  }

  render() {
    if (!this.person) return nothing
    const {parentFamilies, couples, alone, siblings} = familyGroups(
      this.person,
      this.halfSiblingFamilies
    )
    const batchReceipts = this._batchSaved.map(saved => ({
      ...saved,
      relative: saved.undone
        ? null
        : addedRelative(this.person, saved.previous, saved),
    }))
    const batchRelatives = new Set(
      batchReceipts.map(saved => saved.relative?.handle).filter(Boolean)
    )
    return html`
      ${this._gapSaved
        ? html`<grampsjs-just-added
            .appState=${this.appState}
            .saved=${this._gapSaved}
            .message=${this._gapSaved.applied
              ? this._('Added to the tree')
              : this._('This suggestion is waiting for review.')}
            focusStatus
            @companion:item-updated=${event => {
              this._gapSaved = {
                ...this._gapSaved,
                item: event.detail.item,
                undone: event.detail.item.state === 'reversed',
                undoMessage: event.detail.undoMessage,
              }
            }}
          ></grampsjs-just-added>`
        : this._renderSaved()}
      ${!this._slot
        ? repeat(
            batchReceipts,
            saved => saved.item.id,
            saved => this._renderSaved(saved, true)
          )
        : nothing}
      ${this._gapError
        ? html`<p role="alert">${this._('Could not open the form.')}</p>
            <md-text-button @click=${() => this._openGap(this._gapError)}
              >${this._('Try again')}</md-text-button
            >`
        : nothing}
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
        ${this._renderCouples(couples, alone, batchRelatives)}
        <section aria-label=${this._('Brothers and sisters')}>
          <h4>${this._('Brothers and sisters')}</h4>
          <div class="group">
            ${siblings.map(sibling =>
              this._card(
                sibling,
                'sibling',
                this._relationship('sibling', sibling),
                sharedParentLabel(
                  sibling.handle,
                  parentFamilies,
                  this.halfSiblingFamilies
                )
              )
            )}
            ${this._canAddSibling
              ? this._slots(
                  'sibling',
                  this._('Add a brother or sister'),
                  {
                    spoken: this._(
                      'Add a brother or sister for %s',
                      this._name
                    ),
                  },
                  true,
                  () => true
                )
              : nothing}
          </div>
        </section>
        ${this._renderMenu()}
        ${this._canOpenEditors
          ? html`<md-text-button
              id="person-more-details"
              aria-label=${this._('More details about %s', this._name)}
              @click=${() => fireEvent(this, 'companion:person-editor')}
              >${this._('More details')}</md-text-button
            >`
          : nothing}
      </div>
    `
  }
}

customElements.define('grampsjs-family-picture', GrampsjsFamilyPicture)
