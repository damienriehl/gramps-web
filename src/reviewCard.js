import {awaitsConfirmation, companionAuthorName} from './companionDisplay.js'

export const reviewViews = {
  relatives: 'To decide',
  parked: 'Later',
  finished: 'Done',
  candidates: 'From research',
}

function question(item, translate) {
  const name =
    item.person?.name ||
    item.content_report?.media?.title ||
    translate('Unknown')
  const value = item.proposed
  const author = companionAuthorName(item.author ?? item, translate)
  if (item.guestClaim || item.kind === 'guest_claim')
    return translate('Who is %s in the tree?', item.guestClaim?.name ?? name)
  if (item.rosterReview || item.kind === 'roster_review')
    return translate('Who uses this account?')
  if (item.type === 'report' || item.kind === 'relationship_report')
    return translate('How is %s related to the family?', author)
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
  if (!value) return translate('What should change for %s?', name)
  if (
    item.kind === 'death' ||
    (item.kind === 'correction' && item.field === 'death.date')
  )
    return translate(
      /^\d{4}$/.test(value) ? 'Did %s die in %s?' : 'Did %s die on %s?',
      name,
      value
    )
  if (item.kind === 'correction' && item.field === 'birth.date')
    return translate(
      /^\d{4}$/.test(value) ? 'Was %s born in %s?' : 'Was %s born on %s?',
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

export function reviewCard(item, translate) {
  const actions = item.actions ?? []
  const disputed = item.open_disagreements > 0
  const death = awaitsConfirmation(item)
  const exact = !death && !disputed && item.already
  const namesake = !death && !disputed && !exact && item.namesakes?.length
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
      item.already.person?.name || item.proposed || translate('Unknown')
    )
    first = ['close']
  } else if (namesake) {
    heading = translate('Is this the same %s?', item.namesakes[0].name)
    first = ['close', 'add_anyway']
  }
  const extras = actions.filter(
    action =>
      !['accept', 'reject', 'reverse', 'close', 'add_anyway'].includes(action)
  )
  return {
    question: heading,
    explanation,
    actions: [...first.filter(action => actions.includes(action)), ...extras],
    death,
    exact: Boolean(exact),
    namesake: Boolean(namesake),
  }
}
