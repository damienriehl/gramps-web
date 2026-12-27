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

function question(item, translate) {
  const name =
    item.person?.name ||
    item.content_report?.media?.title ||
    translate('Unknown')
  const value = item.proposed_name || item.proposed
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
  if (
    item.kind === 'death' ||
    (item.kind === 'correction' && item.field === 'death.date')
  ) {
    if (!value || value === 'Nothing recorded' || value === 'Nothing yet')
      return translate('Did %s die?', name)
    return translate(
      /^(?:about |before |after )?\d{4}$/i.test(value)
        ? 'Did %s die in %s?'
        : 'Did %s die on %s?',
      name,
      value
    )
  }
  if (!value) return translate('What should change for %s?', name)
  if (item.kind === 'correction' && item.field === 'birth.date')
    return translate(
      /^(?:about |before |after )?\d{4}$/i.test(value)
        ? 'Was %s born in %s?'
        : 'Was %s born on %s?',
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
  const facts = {
    birth: 'Birth',
    death: 'Death',
    date: 'Date',
    place: 'Place',
    other_parent: 'Other parent',
    gender: 'Gender',
  }
  return (item.unmatched ?? []).map(key => translate(facts[key])).join(', ')
}

export function closeMatches(item) {
  return (item.namesakes ?? []).filter(
    person => person.can_close === true || person.can_close === undefined
  )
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
  const actions = item.actions ?? []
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
  let explanation = ''
  let heading = question(item, translate)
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
      item.proposed_name ||
        item.already.person?.name ||
        item.proposed ||
        translate('Unknown')
    )
    first = ['close']
  } else if (namesake) {
    const [match] = closeMatches(item)
    if (match && actions.includes('close')) {
      heading = translate(
        'Is this the same %s?',
        item.proposed_name || match.name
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
  return {
    question: heading,
    outcome,
    showAgreements:
      !finished &&
      !death &&
      !exact &&
      !item.namesakes?.length &&
      item.agreements?.count > 0,
    explanation,
    actions: [
      ...first.filter(
        action =>
          actions.includes(action) &&
          !(action === 'add_anyway' && item.namesakes_total > 5)
      ),
      ...extras,
    ],
    otherParents,
    secondary:
      first.includes('close') && actions.includes('reject') ? ['reject'] : [],
    death,
    exact: Boolean(exact),
    namesake: Boolean(namesake),
  }
}

export function reviewReceipt(previous, action, confirmed, translate) {
  const name = previous.person?.name ?? translate('Unknown')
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
