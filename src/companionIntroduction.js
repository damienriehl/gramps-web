export const introductionRelationships = {
  mother: {
    label: 'Mother',
    sentence: '%s is my mother.',
    own: 'You told us: %s is your mother.',
  },
  father: {
    label: 'Father',
    sentence: '%s is my father.',
    own: 'You told us: %s is your father.',
  },
  son: {
    label: 'Son',
    sentence: '%s is my son.',
    own: 'You told us: %s is your son.',
  },
  daughter: {
    label: 'Daughter',
    sentence: '%s is my daughter.',
    own: 'You told us: %s is your daughter.',
  },
  husband: {
    label: 'Husband',
    sentence: '%s is my husband.',
    own: 'You told us: %s is your husband.',
  },
  wife: {
    label: 'Wife',
    sentence: '%s is my wife.',
    own: 'You told us: %s is your wife.',
  },
  brother: {
    label: 'Brother',
    sentence: '%s is my brother.',
    own: 'You told us: %s is your brother.',
  },
  sister: {
    label: 'Sister',
    sentence: '%s is my sister.',
    own: 'You told us: %s is your sister.',
  },
  other: {
    label: 'Other relative',
    sentence: '%s is a relative of mine.',
    own: 'You told us: %s is your relative.',
  },
}

// The site stores these as "other", with the word itself in the note.
export const wideRelationships = [
  'Grandparent',
  'Grandchild',
  'Aunt or uncle',
  'Cousin',
  'Niece or nephew',
  'In-law',
  'Step relative',
  'Half brother or sister',
]

const byGender = {
  female: ['mother', 'sister', 'wife', 'daughter', 'other'],
  male: ['father', 'brother', 'husband', 'son', 'other'],
}

// The tree knows most relatives' gender, so it asks only what can be true.
export const relationshipsFor = gender =>
  byGender[gender] ?? Object.keys(introductionRelationships)

export function isIntroduction(item) {
  return item.id.startsWith('intro-')
}
