import {expect, test} from 'vitest'
import {reviewCard} from '../../src/reviewCard.js'
import {companionStateLabel} from '../../src/companionDisplay.js'
import {item} from './companionFixtures.js'

const translate = (key, ...values) =>
  values.reduce((s, v) => s.replace('%s', v), key)
const card = fields =>
  reviewCard(
    item({
      person: {name: 'Theodore Reed'},
      actions: ['reject', 'note', 'accept', 'reverse', 'close', 'add_anyway'],
      ...fields,
    }),
    translate
  )

test.each([
  ['birth', 'Was Theodore Reed born in'],
  ['death', 'Did Theodore Reed die in'],
  ['burial', 'Was Theodore Reed buried in'],
  ['marriage', 'Did Theodore Reed marry in'],
])(
  'asks about the %s place without the list notice in the question',
  (event, start) => {
    const fields = {
      field: event + '.place',
      proposed: '“Unlisted Corner” (not in the place list)',
    }
    expect(card(fields).question).toBe(start + ' “Unlisted Corner”?')
    expect(card({...fields, proposed: 'Pine Harbor'}).question).toBe(
      start + ' Pine Harbor?'
    )
  }
)

test.each([
  ['May 1990', 'in'],
  ['about May 1990', 'in'],
  ['1990', 'in'],
  ['May 3, 1990', 'on'],
  ['3 May 1990', 'on'],
])('asks about %s with “%s”', (proposed, word) => {
  expect(
    card({kind: 'correction', field: 'birth.date', proposed}).question
  ).toBe(`Was Theodore Reed born ${word} ${proposed}?`)
  expect(card({kind: 'death', proposed}).question).toBe(
    `Did Theodore Reed die ${word} ${proposed}?`
  )
})

test('a death still hidden from visitors takes priority over an exact match', () => {
  const death = {
    kind: 'death',
    proposed: '3 May 2024',
    awaiting_confirmation: true,
    state: 'applied',
    already: {reason: 'same_value'},
  }
  expect(card(death)).toMatchObject({
    question: 'Did Theodore Reed die on 3 May 2024?',
    explanation: 'The tree shows this death. Visitors cannot see it yet.',
    actions: ['accept', 'reverse', 'note'],
  })
  expect(card({...death, open_disagreements: 1}).actions).toEqual([
    'reverse',
    'note',
  ])
})

test('a disagreement precedes a close, and an exact match precedes namesakes', () => {
  const fields = {
    proposed: '1900',
    already: {reason: 'same_value'},
    namesakes: [{name: 'Perrin Reed'}],
  }
  expect(card(fields).explanation).toBe('The tree already says 1900.')
  expect(card(fields).actions).toEqual(['close', 'note'])
  expect(card({...fields, open_disagreements: 2}).actions).toEqual([
    'accept',
    'reject',
    'reverse',
    'note',
  ])
  expect(
    card({...fields, already: null, actions: ['close', 'note']}).actions
  ).toEqual(['close', 'note'])
  expect(card({...fields, already: null}).question).toBe(
    'Is this the same Perrin Reed?'
  )
  expect(card({actions: ['note', 'reject', 'accept']}).actions).toEqual([
    'accept',
    'reject',
    'note',
  ])
})

test.each([
  'birth',
  'death',
  'adoption',
  'marriage',
  'partner',
  'parent',
  'correction',
  'identity',
  'relationship_report',
  'photo_report',
  'place_report',
  'introduction',
  'guest_claim',
  'roster_review',
  'future',
])('%s asks a question in every state', kind => {
  for (const state of [
    'open',
    'pending',
    'tentative',
    'validated-needs-review',
    'applied',
    'validated',
    'done',
    'rejected',
    'withdrawn',
    'reversed',
    'unapplicable',
    'claimed',
  ]) {
    const {question} = card({
      kind,
      state,
      introduction: {name: 'Perrin Reed'},
      display_name: 'Perrin',
    })
    expect(question).toMatch(/\?$/)
    expect(question).not.toMatch(
      /tentative|validated|revision|candidates|parked|agreements|waiting for an admin/i
    )
  }
})

test('unknown kinds retain the name and suggestion, and relatives keep their status', () => {
  expect(
    card({kind: 'future', field: 'future', proposed: '1900'}).question
  ).toBe('Should the tree say 1900 for Theodore Reed?')
  expect(companionStateLabel({state: 'open'})).toBe('Waiting for an admin')
  expect(companionStateLabel({state: 'validated'})).toBe('Validated')
})

test('questions separate names from dates and handle an undated death', () => {
  expect(
    card({
      kind: 'birth',
      proposed: 'Perrin Reed · 1900',
      proposed_name: 'Perrin Reed',
    }).question
  ).toBe('Is Perrin Reed a child of Theodore Reed?')
  expect(
    card({kind: 'death', proposed: 'Nothing recorded', value: {}}).question
  ).toBe('Did Theodore Reed die?')
  expect(card({kind: 'death', proposed: 'about 1931'}).question).toBe(
    'Did Theodore Reed die in about 1931?'
  )
})
