import {awaitsConfirmation, companionAuthorName} from './companionDisplay.js'

export const reviewViews = {
  relatives: 'To decide',
  parked: 'Later',
  finished: 'Done',
  candidates: 'From research',
}

export function introductionSummary({relation, relative}, translate) {
  const descriptions = {
    mother: 'Says %s is their mother',
    father: 'Says %s is their father',
    son: 'Says %s is their son',
    daughter: 'Says %s is their daughter',
    husband: 'Says %s is their husband',
    wife: 'Says %s is their wife',
    brother: 'Says %s is their brother',
    sister: 'Says %s is their sister',
    other: 'Says %s is a relative',
  }
  return translate(
    descriptions[relation] ?? descriptions.other,
    relative?.name ?? translate('Unknown')
  )
}

// “in May 1990” and “in 1990”, but “on May 3, 1990”
const WITHOUT_DAY = /^(?:about |before |after )?(?:\p{L}+ )?\d{4}$/iu

const placeQuestions = {
  'birth.place': 'Was %s born in %s?',
  'death.place': 'Did %s die in %s?',
  'burial.place': 'Was %s buried in %s?',
  'marriage.place': 'Did %s marry in %s?',
}

export function reviewPlace(item) {
  if (!Object.hasOwn(placeQuestions, item.field) || !item.proposed) return null
  const name = item.proposed.replace(/” \(not in the place list\)$/, '”')
  return {name, unlisted: name !== item.proposed}
}

export function photoLink(item) {
  return item.photo?.people?.find(link => item.id === `photo-${link.link_id}`)
}

export function photoReview(link, translate, fallbackName) {
  if (link?.outcome_reason === 'person_missing') {
    const actions = (link.actions ?? []).filter(
      action => action === 'close' || action === 'move'
    )
    const linkLost = actions.includes('close') && !actions.includes('move')
    return {
      question: translate(
        linkLost
          ? 'Does this photo still belong here?'
          : 'Where does this photo belong?'
      ),
      explanation: translate(
        linkLost
          ? "This person is back in the tree, but the photo's link to them is gone."
          : "This person's entry was merged or removed."
      ),
      actions,
    }
  }
  return {
    question: translate('Is this a photo of %s?', link?.name ?? fallbackName),
    explanation: '',
    actions: link?.actions,
  }
}

function question(item, translate) {
  if (item.type === 'photo_down')
    return translate('Should this photo stay down?')
  const name =
    item.person?.name?.trim() ||
    item.content_report?.media?.title ||
    translate('Unknown')
  const value = item.proposed_name?.trim() || item.proposed?.trim()
  const author = companionAuthorName(item.author ?? item, translate)
  if (item.guestClaim || item.kind === 'guest_claim')
    return translate('Who is %s in the tree?', item.guestClaim?.name ?? name)
  if (item.rosterReview || item.kind === 'roster_review')
    return translate('Who uses this account?')
  if (item.type === 'report' || item.kind === 'relationship_report')
    return translate('How is %s related to the family?', author)
  if (item.kind === 'identity' && author === name && item.person?.name)
    return translate('Is this really %s?', name)
  if (item.kind === 'identity')
    return translate('Is %s the same person as %s?', author, name)
  if (item.kind === 'introduction')
    return translate(
      'Who is %s in the tree?',
      item.introduction?.name ?? author
    )
  if (item.kind === 'photo_report')
    return translate('What should change in the photo of %s?', name)
  if (item.kind === 'place_report')
    return translate('Which place did %s mean by %s?', author, value || name)
  const place = reviewPlace(item)
  if (place) return translate(placeQuestions[item.field], name, place.name)
  if (
    item.kind === 'death' ||
    (item.kind === 'correction' && item.field === 'death.date')
  ) {
    if (!value || value === 'Nothing recorded' || value === 'Nothing yet')
      return translate('Did %s die?', name)
    return translate(
      WITHOUT_DAY.test(value) ? 'Did %s die in %s?' : 'Did %s die on %s?',
      name,
      value
    )
  }
  if (!value) return translate('What should change for %s?', name)
  if (item.kind === 'correction' && item.field === 'birth.date')
    return translate(
      WITHOUT_DAY.test(value) ? 'Was %s born in %s?' : 'Was %s born on %s?',
      name,
      value
    )
  const labels = {
    birth: 'Is %s a child of %s?',
    adoption: 'Did %s adopt %s?',
    marriage: 'Did %s marry %s?',
    partner: 'Is %s the partner of %s?',
    parent: 'Is %s a parent of %s?',
  }
  if (item.kind === 'adoption' || item.kind === 'marriage')
    return translate(labels[item.kind], name, value)
  if (Object.hasOwn(labels, item.kind))
    return translate(labels[item.kind], value, name)
  return translate('Should the tree say %s for %s?', value, name)
}

export function omittedFacts(item, translate) {
  // The journal sends a display line with the name, date, place and other parent.
  let details = item.proposed ?? ''
  if (item.proposed_name && details.startsWith(item.proposed_name))
    details = details.slice(item.proposed_name.length).replace(/^ · /, '')
  const [first, ...rest] = details.split(' · Other parent: ')[0].split(' · ')
  const hasDate = /\d{3,4}/.test(first) && !first.startsWith('“')
  const date = hasDate ? first : ''
  const place = (hasDate ? rest : [first, ...rest]).join(' · ')
  const facts = {
    birth: date ? translate('birth in %s', date) : translate('birth'),
    death: date ? translate('death in %s', date) : translate('death'),
    date: date ? translate('date %s', date) : translate('date'),
    place: place ? translate('place %s', place) : translate('place'),
    other_parent: item.other_parent_name?.trim()
      ? translate('other parent %s', item.other_parent_name)
      : translate('other parent'),
    gender: translate('gender'),
    family: translate(
      'the link to %s',
      knownName(item.person?.name, translate)
    ),
  }
  return (item.unmatched ?? []).map(key => facts[key]).join(', ')
}

export function closeMatches(item) {
  return (item.namesakes ?? []).filter(
    person => person.can_close === true || person.can_close === undefined
  )
}

export function namesakeYears(person, translate) {
  const {birth_year: birth, death_year: death} = person
  if (birth == null && death != null) return translate('died %s', death)
  if (birth != null && death == null) return translate('born %s', birth)
  return [birth, death].filter(year => year != null).join('–')
}

export function knownName(name, translate) {
  return name?.trim() || translate('Unknown')
}

export function namesakeName(person, translate) {
  const name = knownName(person.name, translate)
  const years = namesakeYears(person, translate)
  return years ? translate('%s, %s', name, years) : name
}

export const namedRelative = {
  child: '%s already has a child named',
  parent: '%s already has a parent named',
  spouse: '%s already has a spouse named',
  sibling: '%s already has a sibling named',
}

export const namedRelatives = {
  child: '%s already has %s children named %s.',
  parent: '%s already has %s parents named %s.',
  spouse: '%s already has %s spouses named %s.',
  sibling: '%s already has %s siblings named %s.',
}

export function reviewResult(selected, detail, index, translate) {
  const {action, item, message} = detail ?? {}
  const compact =
    ['accept', 'reject', 'close', 'reverse', 'undo'].includes(action) &&
    !item?.open_disagreements
  return {
    finished: !action,
    item,
    compact,
    index,
    message:
      message ||
      translate(
        'You finished the review for %s.',
        selected.person?.name ??
          selected.introduction?.name ??
          translate('A relative')
      ),
  }
}

function reviewOutcome(item, translate) {
  if (awaitsConfirmation(item)) return ''
  if (item.closed_reason === 'already_in_tree')
    return translate('Already in the tree')
  const labels = {
    applied: 'Added to the tree',
    validated: 'Accepted',
    reversed: 'Undone',
    done: 'Done',
    rejected: 'Rejected',
    withdrawn: 'Withdrawn',
  }
  return Object.hasOwn(labels, item.state) ? translate(labels[item.state]) : ''
}

export function reviewCard(item, translate) {
  const photo =
    item.type === 'photo'
      ? photoReview(photoLink(item), translate, item.person?.name)
      : null
  const actions = photo?.actions ?? item.actions ?? []
  const disputed = item.open_disagreements > 0
  const death = awaitsConfirmation(item)
  const outcome = reviewOutcome(item, translate)
  const finished = Boolean(outcome)
  const exact = !finished && !death && !disputed && item.already
  const namesake =
    !finished && !death && !disputed && !exact && item.namesakes?.length
  const otherParents =
    namesake && actions.includes('accept')
      ? item.namesakes.filter(
          person => person.role === 'other_parent' && person.can_use === true
        )
      : []
  let explanation = photo?.explanation ?? ''
  let heading = photo?.question ?? question(item, translate)
  let first = ['accept', 'reject', 'reverse']
  if (death) {
    explanation = translate(
      'The tree shows this death. Visitors cannot see it yet.'
    )
    first = disputed ? ['reverse'] : ['accept', 'reverse']
  } else if (exact) {
    explanation = translate(
      item.already.reason === 'same_person'
        ? 'The tree already has %s.'
        : 'The tree already says %s.',
      item.proposed_name?.trim() ||
        item.already.person?.name?.trim() ||
        item.proposed ||
        translate('Unknown')
    )
    first = ['close']
  } else if (namesake) {
    const [match] = closeMatches(item)
    if (match && actions.includes('close')) {
      heading = translate(
        'Is this the same %s?',
        knownName(item.proposed_name?.trim() || match.name, translate)
      )
      first = ['close', 'add_anyway']
    } else {
      first = ['add_anyway', 'reject']
    }
  }
  const extras = actions.filter(
    action =>
      !['accept', 'reject', 'reverse', 'close', 'add_anyway'].includes(action)
  )
  const decisions = first.filter(
    action =>
      actions.includes(action) &&
      !(action === 'add_anyway' && item.namesakes_total > 5)
  )
  if (
    !finished &&
    decisions.includes('reject') &&
    decisions.length === 1 &&
    !otherParents.length
  ) {
    if (namesake)
      explanation = translate(
        'The tree already has a possible match, but this person cannot be used here.'
      )
    else if (
      item.kind === 'correction' &&
      item.field?.includes('.') &&
      item.state !== 'unapplicable'
    )
      explanation = translate(
        'This event is no longer linked to %s.',
        knownName(item.person?.name, translate)
      )
    else
      explanation = translate(
        'The tree cannot apply this suggestion as it stands.'
      )
  }
  return {
    question: heading,
    outcome,
    saidDifferent: (item.said_different?.people ?? []).map(person =>
      translate(
        '%s said this is somebody else than %s.',
        knownName(item.said_different.by, translate),
        namesakeName(person, translate)
      )
    ),
    showAgreements:
      !finished &&
      !death &&
      !exact &&
      !item.namesakes?.length &&
      item.agreements?.count > 0,
    explanation,
    actions: [...decisions, ...extras],
    otherParents,
    secondary:
      first.includes('close') && actions.includes('reject') ? ['reject'] : [],
    death,
    exact: Boolean(exact),
    namesake: Boolean(namesake),
  }
}

export function reviewReceipt(previous, action, confirmed, translate) {
  const name = knownName(previous.person?.name, translate)
  const messages = {
    accept: confirmed
      ? 'You confirmed the death of %s.'
      : 'You accepted the change for %s.',
    reject: 'You rejected the change for %s.',
    reverse: 'You undid the change for %s.',
    undo: 'You undid the change for %s.',
    park: 'You set this aside for %s.',
    unpark: 'You brought back the case for %s.',
    note: 'You added a note for %s.',
    close: 'You closed the case for %s. The tree already has this information.',
  }
  return action === 'close' && previous.unmatched?.length
    ? translate(
        'You closed the case for %s. These details were left out: %s.',
        name,
        omittedFacts(previous, translate)
      )
    : translate(messages[action] ?? 'You saved the change for %s.', name)
}
