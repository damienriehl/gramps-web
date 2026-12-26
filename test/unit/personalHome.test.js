import {beforeEach, describe, expect, it, vi} from 'vitest'
import {
  HOME_TAG,
  LEAD_TAG,
  MEDIA_URL,
  PEOPLE_URL,
  STORIES_URL,
  addSeen,
  clearSeen,
  deriveHome,
  tagHandles,
  detailsUrl,
  hasDied,
  isPainful,
  leadAllowed,
  lostStories,
  pickVisit,
  readSeen,
  relationKey,
  storyExcerpt,
  storyText,
} from '../../src/personalHome.js'

// ---- an invented tree --------------------------------------------------
// gf+gm: Oscar and Ida. Their children: Frank (father) and Aunt Ada.
// Frank+Mona: me (Robin) and Sam. Ada: cousin Cy. Robin+Wen: Kit. Kit+Lou.
// Wen's parents: Per and Pia. Frank also married Nell (first family stays).

const person = (handle, parentFamily, families = [], media = []) => ({
  handle,
  gramps_id: handle,
  family_list: families,
  parent_family_list: parentFamily ? [parentFamily] : [],
  media_list: media.map(m => (typeof m === 'string' ? {ref: m} : m)),
  death_ref_index: 0,
})
const living = p => ({...p, death_ref_index: -1})
const family = (handle, father, mother, children = []) => ({
  handle,
  father_handle: father,
  mother_handle: mother,
  child_ref_list: children.map(ref => ({ref})),
})
const tagRef = name => ({name, handle: `tag-${name}`})
const TAGS = {home: `tag-${HOME_TAG}`, lead: `tag-${LEAD_TAG}`}
const home = args => deriveHome({tags: TAGS, ...args})
const photo = (handle, tags = [HOME_TAG], mime = 'image/jpeg') => ({
  handle,
  mime,
  checksum: `sum-${handle}`,
  extended: {tags: tags.map(tagRef)},
})
const story = (
  handle,
  people,
  description = 'The kite field',
  tags = [HOME_TAG]
) => ({
  handle,
  description,
  extended: {tags: tags.map(tagRef), notes: []},
  profile: {participants: {people: people.map(h => ({person: {handle: h}}))}},
})

function tree(extra = {}) {
  const people = [
    person('oscar', null, ['f1'], extra.oscar),
    person('ida', null, ['f1'], extra.ida),
    person('frank', 'f1', ['f2', 'f3'], extra.frank),
    person('ada', 'f1', ['f4'], extra.ada),
    person('mona', null, ['f2'], extra.mona),
    person('nell', null, ['f3'], extra.nell),
    person('robin', 'f2', ['f5'], extra.robin),
    person('sam', 'f2', [], extra.sam),
    person('cy', 'f4', [], extra.cy),
    person('wen', 'f6', ['f5'], extra.wen),
    person('per', null, ['f6'], extra.per),
    person('pia', null, ['f6'], extra.pia),
    person('kit', 'f5', ['f7'], extra.kit),
    person('lou', null, ['f7'], extra.lou),
    person('zed', null, ['f8'], extra.zed),
    person('stranger', 'f8', [], extra.stranger),
  ]
  const families = [
    family('f1', 'oscar', 'ida', ['frank', 'ada']),
    family('f2', 'frank', 'mona', ['robin', 'sam']),
    family('f3', 'frank', 'nell'),
    family('f4', null, 'ada', ['cy']),
    family('f5', 'robin', 'wen', ['kit']),
    family('f6', 'per', 'pia', ['wen']),
    family('f7', 'kit', 'lou'),
    family('f8', 'zed', null, ['stranger']),
  ]
  return {people, families}
}

const derive = (extra, more = {}) => {
  const {people, families} = tree(extra)
  const all = ['m1', 'm2', 'm3', 'm4']
  return home({
    people,
    families,
    stories: [],
    media: all.map(h => photo(h)),
    me: 'robin',
    ...more,
  })
}
const who = list => list.map(p => p.person)

describe('addresses', () => {
  it('asks for the tagged items only', () => {
    expect(PEOPLE_URL).toContain('media_list')
    expect(decodeURIComponent(STORIES_URL)).toContain(HOME_TAG)
    expect(STORIES_URL).toContain('tag_list')
    expect(STORIES_URL).toContain('profile=participants')
    expect(decodeURIComponent(MEDIA_URL)).toContain('HasTag')
    expect(detailsUrl(['a', 'b'], 'de')).toBe(
      '/api/people/?handles=a,b&profile=self&extend=event_ref_list&locale=de'
    )
  })
})

describe('deriveHome: nearness', () => {
  it('orders by distance, then the smaller up, then handle', () => {
    const {own} = derive({
      frank: ['m1'],
      sam: ['m2'],
      cy: ['m3'],
      oscar: ['m4'],
    })
    // sam: 1 up + 1 down = 2 (up 1); frank 1; oscar 2 (up 2); cy 3 + 1 = 4
    expect(who(own.pictures)).toEqual(['frank', 'sam', 'oscar', 'cy'])
  })

  it('breaks a tie of distance by the smaller up', () => {
    const {own} = derive({sam: ['m2'], oscar: ['m3']})
    // sam 2 (up 1); oscar 2 (up 2)
    expect(who(own.pictures)).toEqual(['sam', 'oscar'])
  })

  it('puts spouses of relatives half a step behind', () => {
    const {own} = derive({
      mona: ['m1'],
      frank: ['m2'],
      ida: ['m3'],
      oscar: ['m4'],
    })
    expect(who(own.pictures)).toEqual(['frank', 'mona', 'ida', 'oscar'])
  })

  it('follows the first parent family only, and a remarriage adds a spouse', () => {
    const {own} = derive({nell: ['m1']})
    expect(who(own.pictures)).toEqual(['nell'])
    expect(own.pictures[0].spouseSide).toBe(false)
  })

  it('puts the reader’s spouse and their family after all of the reader’s own', () => {
    const {own} = derive({wen: ['m1'], per: ['m2'], cy: ['m3'], kit: ['m4']})
    expect(who(own.pictures)).toEqual(['cy', 'wen', 'per'])
    expect(own.pictures.filter(p => p.spouseSide).map(p => p.person)).toEqual([
      'wen',
      'per',
    ])
  })

  it('ends on loops in the data', () => {
    const {people, families} = tree({per: ['m1']})
    // Oscar becomes a child of Kit's family: a loop up and down
    people.find(p => p.handle === 'oscar').parent_family_list = ['f7']
    families.find(f => f.handle === 'f7').child_ref_list.push({ref: 'oscar'})
    const {own} = home({
      people,
      families,
      stories: [],
      media: [photo('m1')],
      me: 'robin',
    })
    expect(who(own.pictures)).toEqual(['per'])
  })

  it('limits the way up to six and down to four', () => {
    const people = []
    const families = []
    // a line of 9 people: p0 is the reader; p1..p8 are ancestors
    for (let i = 0; i <= 8; i += 1) {
      people.push(
        person(`p${i}`, i < 8 ? `g${i + 1}` : null, i > 0 ? [`g${i}`] : [], [
          `m${i}`,
        ])
      )
      if (i > 0) families.push(family(`g${i}`, `p${i}`, null, [`p${i - 1}`]))
    }
    const {own} = home({
      people,
      families,
      stories: [],
      media: people.map((_, i) => photo(`m${i}`)),
      me: 'p0',
    })
    expect(who(own.pictures)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])
    expect(own.pictures.at(-1).ancestor).toBe(true)
  })

  it('shows the wider family to an unlinked reader, nothing to an unknown one', () => {
    const {own, wider} = derive({frank: ['m1']}, {me: null})
    expect(own.pictures).toEqual([])
    expect(wider.pictures.map(p => p.person)).toEqual(['frank'])
    const gone = derive({frank: ['m1']}, {me: 'nobody'})
    expect(gone.own.pictures).toEqual([])
    expect(gone.wider.pictures).toEqual([])
  })
})

describe('deriveHome: pictures', () => {
  it('never lists the reader, and takes the next person of a shared photograph', () => {
    const {own, wider} = derive({robin: ['m1'], frank: ['m1', 'm2']})
    expect(who(own.pictures)).toEqual(['frank', 'frank'])
    expect(own.pictures.map(p => p.media)).toEqual(['m1', 'm2'])
    expect(own.pictures[0].others).toBe(1)
    expect(wider.pictures).toEqual([])
  })

  it('does not list a photograph of the reader alone anywhere', () => {
    const {own, wider} = derive({robin: ['m1']})
    expect(own.pictures).toEqual([])
    expect(wider.pictures).toEqual([])
  })

  it('gives one entry per media for the closest person, and counts the others', () => {
    const {own} = derive({frank: ['m1'], sam: ['m1'], cy: ['m1']})
    expect(own.pictures).toHaveLength(1)
    expect(own.pictures[0]).toMatchObject({
      media: 'm1',
      person: 'frank',
      others: 2,
      checksum: 'sum-m1',
      mime: 'image/jpeg',
    })
  })

  it('keeps the rectangle of the closest person', () => {
    const {own} = derive({frank: [{ref: 'm1', rect: [1, 2, 30, 40]}]})
    expect(own.pictures[0].rect).toEqual([1, 2, 30, 40])
    expect(derive({frank: ['m1']}).own.pictures[0].rect).toBeNull()
  })

  it('counts only media tagged for the Home and of an image type', () => {
    const {people, families} = tree({
      frank: ['m1', 'm2', 'm3', 'm4'],
    })
    const {own} = home({
      people,
      families,
      stories: [],
      media: [
        photo('m1', []),
        photo('m2', [HOME_TAG], 'application/pdf'),
        photo('m3', [LEAD_TAG]),
        photo('m4', [HOME_TAG, LEAD_TAG]),
      ],
      me: 'robin',
    })
    expect(own.pictures.map(p => [p.media, p.lead])).toEqual([['m4', true]])
  })

  it('flags the leads and the ancestors', () => {
    const {people, families} = tree({
      frank: ['m1'],
      sam: ['m2'],
      wen: ['m3'],
      per: ['m4'],
    })
    const media = [
      {...photo('m1'), extended: {tags: [tagRef(HOME_TAG), tagRef(LEAD_TAG)]}},
      photo('m2'),
      photo('m3'),
      photo('m4'),
    ]
    const {own} = home({
      people,
      families,
      stories: [],
      media,
      me: 'robin',
    })
    const by = Object.fromEntries(own.pictures.map(p => [p.person, p]))
    expect(by.frank).toMatchObject({lead: true, ancestor: true, up: 1})
    expect(by.sam.ancestor).toBeUndefined()
    expect(by.wen.ancestor).toBeUndefined()
    expect(by.per.ancestor).toBeUndefined()
    expect(by.per.spouseSide).toBe(true)
  })

  it('leaves out descendants, even dead ones', () => {
    const {people, families} = tree({kit: ['m1'], lou: ['m2'], frank: ['m3']})
    const media = ['m1', 'm2', 'm3'].map(h => ({
      ...photo(h),
      extended: {tags: [tagRef(HOME_TAG), tagRef(LEAD_TAG)]},
    }))
    const {own} = home({
      people,
      families,
      stories: [],
      media,
      me: 'robin',
    })
    const by = Object.fromEntries(own.pictures.map(p => [p.person, p]))
    expect(by.kit).toBeUndefined()
    expect(by.lou).toBeUndefined()
    expect(by.frank.lead).toBe(true)
    expect(by.frank.descendant).toBeUndefined()
  })

  it('leaves out a descendant beyond the reach of own', () => {
    const people = [person('r', null, ['a']), person('c1', 'a', ['b'])]
    const names = ['c2', 'c3', 'c4', 'c5', 'c6']
    let parent = 'c1'
    const families = [
      family('a', 'r', null, ['c1']),
      family('b', 'c1', null, ['c2']),
    ]
    names.forEach((name, i) => {
      people.push(person(name, `fam${i}`, [`next${i}`], ['m1']))
      families.push(family(`fam${i}`, parent, null, [name]))
      parent = name
    })
    // c6 is five steps below r; give c1 a family linking to c2 only once
    people[1].family_list = ['fam0']
    const {own, wider} = home({
      people,
      families,
      stories: [],
      media: [
        {
          ...photo('m1'),
          extended: {tags: [tagRef(HOME_TAG), tagRef(LEAD_TAG)]},
        },
      ],
      me: 'r',
    })
    expect([...own.pictures, ...wider.pictures]).toEqual([])
  })

  it('leaves the rest to wider, sorted by descendants, then handle', () => {
    const {own, wider} = derive({
      stranger: ['m1'],
      oscar: ['m2'],
      zed: ['m3'],
      ida: ['m4'],
    })
    // oscar and ida are in own: zed has one descendant, the stranger none
    expect(who(own.pictures)).toEqual(['ida', 'oscar'])
    expect(who(wider.pictures)).toEqual(['zed', 'stranger'])
  })

  it('counts a shared ancestor first, each descendant once', () => {
    const people = [
      person('me', null, []),
      person('big', null, ['b'], ['m1']),
      person('k1', 'b', ['x']),
      person('k2', 'b', []),
      person('g1', 'x', []),
      person('small', null, ['s'], ['m2']),
      person('k3', 's', []),
      person('lone', null, [], ['m3']),
    ]
    const families = [
      family('b', 'big', null, ['k1', 'k2']),
      family('x', 'k1', null, ['g1']),
      family('s', 'small', null, ['k3']),
    ]
    const {wider} = home({
      people,
      families,
      stories: [],
      media: ['m1', 'm2', 'm3'].map(h => photo(h)),
      me: 'me',
    })
    expect(who(wider.pictures)).toEqual(['big', 'small', 'lone'])
    expect(wider.pictures[0].up).toBeNull()
  })

  it('counts a descendant once when two of their parents descend from one person', () => {
    const people = [
      person('me', null, []),
      person('top', null, ['t'], ['m1']),
      person('x', 't', ['u'], []),
      person('y', 't', ['u'], []),
      person('z', 'u', [], []),
      person('rival', null, ['v'], ['m2']),
      person('w1', 'v', [], []),
      person('w2', 'v', [], []),
      person('w3', 'v', [], []),
    ]
    const families = [
      family('t', 'top', null, ['x', 'y']),
      family('u', 'x', 'y', ['z']),
      family('v', 'rival', null, ['w1', 'w2', 'w3']),
    ]
    const {wider} = home({
      people,
      families,
      stories: [],
      media: [photo('m1'), photo('m2')],
      me: 'me',
    })
    // top has x, y and z once each: three. The rival has three children.
    expect(who(wider.pictures)).toEqual(['rival', 'top'])
  })
})

describe('deriveHome: stories', () => {
  it('splits own and wider and drops untagged and painful ones', () => {
    const {people, families} = tree()
    const stories = [
      story('s1', ['sam']),
      story('s2', ['stranger']),
      story('s3', ['sam'], 'A day', []),
      story('s4', ['sam'], 'The murder at the mill'),
      story('s5', ['nobody']),
      story('s6', []),
      story('s7', ['pia', 'stranger']),
      story('s9', ['zed']),
      story('s8', ['ada'], ''),
    ]
    const {own, wider} = home({
      people,
      families,
      stories,
      media: [],
      me: 'robin',
    })
    expect(own.stories.map(s => s.event.handle)).toEqual(['s1', 's7'])
    expect(wider.stories.map(s => s.event.handle)).toEqual(['s9', 's2'])
    expect(own.stories[0].people).toEqual(['sam'])
  })

  it('orders own stories by the nearest person and gives their faces', () => {
    const rect = [10, 10, 40, 60]
    const {people, families} = tree({
      frank: [{ref: 'm1', rect}],
      robin: ['m1'],
      cy: ['m2'],
    })
    const stories = [story('a', ['cy']), story('b', ['frank', 'robin', 'cy'])]
    const {own} = home({
      people,
      families,
      stories,
      media: [photo('m1'), photo('m2')],
      me: 'robin',
    })
    expect(own.stories.map(s => s.event.handle)).toEqual(['b', 'a'])
    expect(own.stories[0].faces).toEqual({
      frank: {media: 'm1', checksum: 'sum-m1', mime: 'image/jpeg', rect},
      cy: {media: 'm2', checksum: 'sum-m2', mime: 'image/jpeg', rect: null},
    })
  })

  it('cuts a face from a group photograph only with a rect', () => {
    const rect = [5, 5, 30, 50]
    const {people, families} = tree({
      frank: ['group'],
      ada: [{ref: 'group', rect}],
      sam: ['group'],
      cy: ['alone', 'tagged-lead'],
      mona: ['alone2'],
    })
    const faceOf = (handle, media) =>
      home({
        people,
        families,
        stories: [story('a', [handle])],
        media,
        me: 'robin',
      }).own.stories[0].faces[handle]
    const group = photo('group')
    // a group photograph without a rect gives no face
    expect(faceOf('frank', [group])).toBeUndefined()
    expect(faceOf('ada', [group]).rect).toEqual(rect)
    // a picture of one person: the lead tagged one first
    const lead = photo('tagged-lead', [HOME_TAG, LEAD_TAG])
    expect(faceOf('cy', [photo('alone'), lead]).media).toBe('tagged-lead')
    expect(faceOf('cy', [photo('alone')]).media).toBe('alone')
    expect(faceOf('cy', [photo('alone')]).rect).toBeNull()
    // a rect beats a lone picture
    const both = tree({cy: ['alone', {ref: 'group', rect}], sam: ['group']})
    const out = home({
      people: both.people,
      families: both.families,
      stories: [story('a', ['cy'])],
      media: [photo('alone'), group],
      me: 'robin',
    })
    expect(out.own.stories[0].faces.cy.media).toBe('group')
  })

  it('shows no face of the reader or of a descendant', () => {
    const {people, families} = tree({robin: ['m1'], kit: ['m2']})
    people.find(p => p.handle === 'kit').death_ref_index = -1
    const {own} = home({
      people,
      families,
      stories: [story('a', ['robin', 'kit'])],
      media: [photo('m1'), photo('m2')],
      me: 'robin',
    })
    expect(own.stories[0].faces).toEqual({})
  })

  it('reads the notes, else the description', () => {
    const event = {
      description: 'Kites',
      extended: {
        notes: [{text: {string: 'First paragraph.\n\nSecond one.'}}],
      },
    }
    expect(storyText(event)).toBe('First paragraph.\n\nSecond one.')
    expect(storyText({description: ' Kites '})).toBe('Kites')
    expect(storyText({})).toBe('')
  })
})

describe('isPainful', () => {
  const painful = text => isPainful({description: text})
  it('knows violence and abuse in their forms', () => {
    for (const word of [
      'murdered',
      'Suicide',
      'raped',
      'molested',
      'abused',
      'abusive',
      'lynching',
      'massacre',
      'execution',
      'hanged',
      'stillborn',
      'miscarriage',
    ]) {
      expect(painful(`He ${word} there`), word).toBe(true)
    }
  })
  it('reads whole words, and leaves death, war and wrecks alone', () => {
    for (const text of [
      'died at sea',
      'The war ended',
      'The wreck of the Rose',
      'Her death in spring',
      'a rapeseed field',
      'Grape harvest',
      'executor of the estate',
    ]) {
      expect(painful(text), text).toBe(false)
    }
  })
  it('looks at the notes as well', () => {
    expect(
      isPainful({
        description: 'Fine',
        extended: {notes: [{text: {string: 'The mob lynched him.'}}]},
      })
    ).toBe(true)
  })
})

describe('storyExcerpt', () => {
  const long = 'word '.repeat(100)
  it('keeps a short text and collapses white space', () => {
    expect(storyExcerpt('  A\n\n b \t c ')).toBe('A b c')
    expect(storyExcerpt('')).toBe('')
  })
  it('cuts at a sentence that ends after 80 characters', () => {
    const text = `${'a'.repeat(90)}. Short end. ${'b'.repeat(200)}`
    expect(storyExcerpt(text)).toBe(`${'a'.repeat(90)}. Short end.`)
  })
  it('ignores sentences that end before 80 characters', () => {
    const out = storyExcerpt(`Early end. ${long}`)
    expect(out.endsWith('…')).toBe(true)
    expect(out.length).toBeLessThanOrEqual(220)
  })
  it('cuts at a word with an ellipsis, within the limit', () => {
    const out = storyExcerpt(long, 50)
    expect(out.endsWith('word…')).toBe(true)
    expect([...out].length).toBeLessThanOrEqual(50)
  })
  it('does not end a sentence at St., Mr., Mrs., Dr. or an initial', () => {
    for (const abbr of ['St.', 'Mr.', 'Mrs.', 'Dr.', 'J.']) {
      const text = `${'a'.repeat(85)} ${abbr} ${'b '.repeat(100)}`
      const out = storyExcerpt(text)
      expect(out.endsWith(abbr), abbr).toBe(false)
      expect(out.endsWith('…'), abbr).toBe(true)
    }
  })
  it('includes closing quotes of a sentence', () => {
    const text = `${'a'.repeat(90)}." ${'b '.repeat(100)}`
    expect(storyExcerpt(text)).toBe(`${'a'.repeat(90)}."`)
  })
  it('never splits a surrogate pair', () => {
    const text = '😀'.repeat(300)
    const out = storyExcerpt(text, 51)
    expect([...out]).toHaveLength(51)
    expect(out.endsWith('😀…')).toBe(true)
    expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    expect(out).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  })
  it('counts characters, not code units', () => {
    expect([...storyExcerpt('😀'.repeat(220))]).toHaveLength(220)
  })
})

describe('relationKey', () => {
  it('names the ancestors up to the great-great-grandparents', () => {
    expect(relationKey(1, 'M')).toBe('Your father')
    expect(relationKey(1, 'F')).toBe('Your mother')
    expect(relationKey(2, 'M')).toBe('Your grandfather')
    expect(relationKey(2, 'F')).toBe('Your grandmother')
    expect(relationKey(3, 'M')).toBe('Your great-grandfather')
    expect(relationKey(4, 'F')).toBe('Your great-great-grandmother')
  })
  it('gives nothing otherwise', () => {
    expect(relationKey(5, 'M')).toBe('')
    expect(relationKey(0, 'M')).toBe('')
    expect(relationKey(1, 'U')).toBe('')
    expect(relationKey(1, undefined)).toBe('')
  })
})

// ---- who may lead ----------------------------------------------------------

const when = (year, month = 0, day = 0, extra = {}) => ({
  year,
  dateval: [day, month, year, false],
  modifier: 0,
  quality: 0,
  ...extra,
})
const range = (a, b, modifier = 4) => ({
  year: a[2],
  dateval: [...a, false, ...b, false],
  modifier,
})
const withDates = (born, died) => ({
  birth_ref_index: 0,
  death_ref_index: 1,
  extended: {
    events: [
      {type: 'Birth', date: born},
      {type: 'Death', date: died},
    ],
  },
})
const today = new Date(2026, 5, 15)

describe('leadAllowed', () => {
  it('allows a long-dead adult', () => {
    expect(leadAllowed(withDates(when(1900), when(1980)), today)).toBe(true)
    expect(leadAllowed(withDates(when(1900), when(1980)))).toBe(true)
  })
  it('needs birth and death events with years', () => {
    expect(leadAllowed({}, today)).toBe(false)
    expect(leadAllowed(withDates(null, when(1980)), today)).toBe(false)
    expect(leadAllowed(withDates(when(1900), {}), today)).toBe(false)
    expect(leadAllowed(withDates(when(0), when(1980)), today)).toBe(false)
    expect(
      leadAllowed(
        {...withDates(when(1900), when(1980)), death_ref_index: -1},
        today
      )
    ).toBe(false)
    expect(
      leadAllowed(
        {...withDates(when(1900), when(1980)), death_ref_index: 0},
        today
      )
    ).toBe(false)
  })
  it('falls back to the year of a date without parts', () => {
    expect(leadAllowed(withDates({year: 1900}, {year: 1980}), today)).toBe(true)
  })
  it('judges age 18 by year only when the years leave no doubt', () => {
    expect(leadAllowed(withDates(when(1950), when(1969)), today)).toBe(true)
    expect(leadAllowed(withDates(when(1950), when(1968)), today)).toBe(false)
    // year only: 1950 may be December, 1968 may be January
    expect(leadAllowed(withDates(when(1950), when(1968)), today)).toBe(false)
  })
  it('compares month and day at the age edge', () => {
    expect(
      leadAllowed(withDates(when(1950, 6, 10), when(1968, 6, 10)), today)
    ).toBe(true)
    expect(
      leadAllowed(withDates(when(1950, 6, 10), when(1968, 6, 9)), today)
    ).toBe(false)
    expect(
      leadAllowed(withDates(when(1950, 6, 10), when(1968, 7, 1)), today)
    ).toBe(true)
    // known death day, birth month only: fails closed at the edge
    expect(
      leadAllowed(withDates(when(1950, 6), when(1968, 6, 29)), today)
    ).toBe(false)
    expect(leadAllowed(withDates(when(1950, 6), when(1968, 7, 1)), today)).toBe(
      true
    )
  })
  it('wants the death at least six calendar months ago', () => {
    const ok = leadAllowed(withDates(when(1900), when(2025, 12, 15)), today)
    const late = leadAllowed(withDates(when(1900), when(2025, 12, 16)), today)
    expect(ok).toBe(true)
    expect(late).toBe(false)
    expect(leadAllowed(withDates(when(1900), when(2026, 3, 1)), today)).toBe(
      false
    )
  })
  it('clamps the day of the six months edge', () => {
    const end = new Date(2026, 7, 31)
    expect(leadAllowed(withDates(when(1900), when(2026, 2, 28)), end)).toBe(
      true
    )
    expect(leadAllowed(withDates(when(1900), when(2026, 3, 1)), end)).toBe(
      false
    )
  })
  it('uses the last day of the year when only the year of death is known', () => {
    expect(leadAllowed(withDates(when(1900), when(2024)), today)).toBe(true)
    expect(leadAllowed(withDates(when(1900), when(2026)), today)).toBe(false)
    expect(
      leadAllowed(withDates(when(1900), when(2025)), new Date(2026, 5, 30))
    ).toBe(true)
    expect(
      leadAllowed(withDates(when(1900), when(2025)), new Date(2026, 5, 29))
    ).toBe(false)
  })
  it('counts an after date by an open end: never', () => {
    expect(
      leadAllowed(withDates(when(1900), when(1950, 0, 0, {modifier: 2})), today)
    ).toBe(false)
  })
  it('counts a before death date as too unsure for the age', () => {
    expect(
      leadAllowed(withDates(when(1900), when(1950, 0, 0, {modifier: 1})), today)
    ).toBe(false)
  })
  it('counts about dates with a year of doubt', () => {
    expect(
      leadAllowed(withDates(when(1900), when(2025, 0, 0, {modifier: 3})), today)
    ).toBe(false)
    expect(
      leadAllowed(withDates(when(1900), when(2023, 0, 0, {modifier: 3})), today)
    ).toBe(true)
    expect(
      leadAllowed(withDates(when(1950, 0, 0, {modifier: 3}), when(1968)), today)
    ).toBe(false)
    expect(
      leadAllowed(withDates(when(1900, 0, 0, {quality: 1}), when(1980)), today)
    ).toBe(true)
    expect(
      leadAllowed(withDates(when(1950), when(1969, 0, 0, {quality: 1})), today)
    ).toBe(false)
  })
  it('counts a range or span by its latest end, and string modifiers', () => {
    const r = range([1, 1, 2025], [1, 7, 2026])
    expect(leadAllowed(withDates(when(1900), r), today)).toBe(false)
    const ok = range([1, 1, 2000], [1, 7, 2010], 7)
    expect(leadAllowed(withDates(when(1900), ok), today)).toBe(true)
    expect(
      leadAllowed(withDates(when(1900), {...ok, modifier: 'span'}), today)
    ).toBe(true)
    expect(
      leadAllowed(
        withDates(when(1900), {...when(1980), modifier: 'after'}),
        today
      )
    ).toBe(false)
    // a birth range counts by its latest end
    const born = range([1, 1, 1950], [1, 1, 1960])
    expect(leadAllowed(withDates(born, when(1970)), today)).toBe(false)
    expect(leadAllowed(withDates(born, when(1978)), today)).toBe(true)
    expect(
      leadAllowed(withDates({...when(1900), modifier: 2}, when(1990)), today)
    ).toBe(false)
    expect(
      leadAllowed(withDates({...when(1900), modifier: 8}, when(1990)), today)
    ).toBe(false)
  })
  it('refuses events of another type', () => {
    const p = withDates(when(1900), when(1980))
    p.extended.events[1].type = 'Burial'
    expect(leadAllowed(p, today)).toBe(false)
  })
})

describe('hasDied', () => {
  it('knows a death or a burial', () => {
    expect(hasDied(withDates(when(1900), {}))).toBe(true)
    expect(
      hasDied({
        extended: {events: [{type: 'Burial', date: {}}]},
      })
    ).toBe(true)
    expect(hasDied({extended: {events: [{type: {string: 'Cremation'}}]}})).toBe(
      true
    )
    expect(hasDied({profile: {death: {date: '1980'}}})).toBe(true)
  })
  it('does not guess', () => {
    expect(hasDied({})).toBe(false)
    expect(hasDied(null)).toBe(false)
    expect(
      hasDied({
        birth_ref_index: 0,
        extended: {events: [{type: 'Birth', date: when(1990)}]},
      })
    ).toBe(false)
  })
})

// ---- a visit -------------------------------------------------------------------

const pic = (media, person, lead = false) => ({media, person, lead})
const tale = handle => ({event: {handle}, people: [], faces: {}})
const derived = (over = {}) => ({
  own: {pictures: [], stories: []},
  wider: {pictures: [], stories: []},
  ...over,
})

describe('pickVisit', () => {
  it('puts unseen first in order, then fills from the beginning', () => {
    const pictures = ['a', 'b', 'c', 'd'].map(h => pic(h, `p${h}`))
    const out = pickVisit(derived({own: {pictures, stories: []}}), {
      pictures: ['a', 'c'],
      stories: [],
    })
    expect(out.pictures.map(p => p.media)).toEqual(['b', 'd', 'a', 'c'])
    expect(out.picturesWider).toBe(false)
  })
  it('accepts sets and nothing at all', () => {
    const pictures = [pic('a', 'x'), pic('b', 'y')]
    expect(
      pickVisit(derived({own: {pictures, stories: []}}), {
        pictures: new Set(['a']),
      }).pictures.map(p => p.media)
    ).toEqual(['b', 'a'])
    expect(
      pickVisit(derived({own: {pictures, stories: []}}), undefined).pictures
    ).toHaveLength(2)
  })
  it('shows a person once, with an unseen picture first', () => {
    const pictures = [pic('a', 'x'), pic('b', 'x'), pic('c', 'y')]
    const out = pickVisit(derived({own: {pictures, stories: []}}), {
      pictures: ['a'],
    })
    expect(out.pictures.map(p => p.media)).toEqual(['b', 'c'])
  })
  it('takes at most twelve pictures and twelve leads', () => {
    const pictures = Array.from({length: 30}, (_, i) =>
      pic(`m${i}`, `p${i}`, true)
    )
    const out = pickVisit(derived({own: {pictures, stories: []}}), {})
    expect(out.pictures).toHaveLength(12)
    expect(out.leads).toHaveLength(12)
  })
  it('lets own leads stand alone when own has one', () => {
    const out = pickVisit(
      derived({
        own: {pictures: [pic('a', 'x', true), pic('b', 'y')], stories: []},
        wider: {pictures: [pic('w', 'z', true)], stories: []},
      }),
      {}
    )
    expect(out.leads.map(p => p.media)).toEqual(['a'])
  })
  it('never puts a wider lead under Your family', () => {
    const out = pickVisit(
      derived({
        own: {pictures: [pic('b', 'y')], stories: []},
        wider: {pictures: [pic('w', 'z', true), pic('v', 'u')], stories: []},
      }),
      {}
    )
    expect(out.leads).toEqual([])
    expect(out.pictures.map(p => p.media)).toEqual(['b'])
    expect(out.picturesWider).toBe(false)
  })
  it('takes leads and pictures from wider when own has no pictures', () => {
    const out = pickVisit(
      derived({
        wider: {pictures: [pic('w', 'z', true), pic('v', 'u')], stories: []},
      }),
      {}
    )
    expect(out.leads.map(p => p.media)).toEqual(['w'])
    expect(out.pictures.map(p => p.media)).toEqual(['w', 'v'])
    expect(out.picturesWider).toBe(true)
  })
  it('takes wider pictures only when own has none at all', () => {
    const out = pickVisit(
      derived({wider: {pictures: [pic('w', 'z')], stories: []}}),
      {}
    )
    expect(out.pictures.map(p => p.media)).toEqual(['w'])
    expect(out.picturesWider).toBe(true)
    expect(pickVisit(derived(), {})).toMatchObject({
      leads: [],
      pictures: [],
      stories: [],
      storiesWider: [],
      picturesWider: true,
    })
  })
  it('lists up to three own stories and fills with wider ones', () => {
    const own = ['s1', 's2'].map(tale)
    const wider = ['w1', 'w2', 'w3', 's1'].map(tale)
    const out = pickVisit(
      derived({
        own: {pictures: [], stories: own},
        wider: {pictures: [], stories: wider},
      }),
      {stories: ['w1']}
    )
    expect(out.stories.map(s => s.event.handle)).toEqual(['s1', 's2'])
    // s1 is listed once; w1 was seen
    expect(out.storiesWider.map(s => s.event.handle)).toEqual(['w2'])
  })
  it('lists no wider story when own has three', () => {
    const own = ['a', 'b', 'c', 'd'].map(tale)
    const out = pickVisit(
      derived({
        own: {pictures: [], stories: own},
        wider: {pictures: [], stories: [tale('w')]},
      }),
      {stories: ['a']}
    )
    expect(out.stories.map(s => s.event.handle)).toEqual(['b', 'c', 'd'])
    expect(out.storiesWider).toEqual([])
  })
  it('starts over when every story was seen', () => {
    const own = ['a', 'b'].map(tale)
    const out = pickVisit(derived({own: {pictures: [], stories: own}}), {
      stories: ['a', 'b'],
    })
    expect(out.stories.map(s => s.event.handle)).toEqual(['a', 'b'])
  })
})

// ---- the memory ----------------------------------------------------------------

const auth = {claims: {sub: 'user-1', tree: 'tree-1'}}
const other = {claims: {sub: 'user-2', tree: 'tree-1'}}
const KEY = 'grampsjs_personal_home_seen'

describe('seen memory', () => {
  beforeEach(() => localStorage.clear())

  it('starts empty', () => {
    expect(readSeen(auth)).toEqual({pictures: [], stories: []})
  })
  it('remembers handles by account, only opaque handles', () => {
    addSeen(auth, {pictures: [pic('m1', 'p1'), 'm2'], stories: [tale('e1')]})
    expect(readSeen(auth)).toEqual({pictures: ['m1', 'm2'], stories: ['e1']})
    expect(readSeen(other)).toEqual({pictures: [], stories: []})
    const stored = localStorage.getItem(KEY)
    expect(stored).not.toContain('p1')
    expect(stored).not.toContain('Kite')
  })
  it('keeps each account’s memory apart on writing', () => {
    addSeen(auth, {pictures: ['a']})
    addSeen(other, {pictures: ['b']})
    expect(readSeen(auth).pictures).toEqual(['a'])
    expect(readSeen(other).pictures).toEqual(['b'])
  })
  it('keeps the newest 200 of each kind', () => {
    const many = Array.from({length: 250}, (_, i) => `m${i}`)
    addSeen(auth, {pictures: many})
    const {pictures} = readSeen(auth)
    expect(pictures).toHaveLength(200)
    expect(pictures[0]).toBe('m50')
    expect(pictures.at(-1)).toBe('m249')
  })
  it('moves a handle seen again to the newest place', () => {
    addSeen(auth, {pictures: ['a', 'b']})
    addSeen(auth, {pictures: ['a']})
    expect(readSeen(auth).pictures).toEqual(['b', 'a'])
  })
  it('starts over once all candidates were seen', () => {
    addSeen(auth, {pictures: ['a', 'b'], stories: ['x']})
    addSeen(auth, {
      pictures: ['c'],
      stories: ['y'],
      all: {pictures: ['a', 'b', 'c'], stories: ['x', 'y', 'z']},
    })
    expect(readSeen(auth)).toEqual({pictures: ['c'], stories: ['x', 'y']})
    addSeen(auth, {stories: ['z'], all: {stories: ['x', 'y', 'z']}})
    expect(readSeen(auth).stories).toEqual(['z'])
  })
  it('treats broken data as empty', () => {
    for (const bad of [
      '{',
      'null',
      '[1]',
      '"x"',
      '{"[\\"user-1\\",\\"tree-1\\"]":5}',
    ]) {
      localStorage.setItem(KEY, bad)
      expect(readSeen(auth)).toEqual({pictures: [], stories: []})
    }
    localStorage.setItem(
      KEY,
      JSON.stringify({
        [JSON.stringify(['user-1', 'tree-1'])]: {
          pictures: ['a', 3, null, ''],
          stories: 'x',
        },
      })
    )
    expect(readSeen(auth)).toEqual({pictures: ['a'], stories: []})
    addSeen(auth, {pictures: ['b']})
    expect(readSeen(auth).pictures).toEqual(['a', 'b'])
  })
  it('ignores storage errors', () => {
    const fail = () => {
      throw new Error('denied')
    }
    const spies = ['getItem', 'setItem', 'removeItem'].map(name =>
      vi.spyOn(Storage.prototype, name).mockImplementation(fail)
    )
    try {
      expect(readSeen(auth)).toEqual({pictures: [], stories: []})
      expect(() => addSeen(auth, {pictures: ['a']})).not.toThrow()
      expect(() => clearSeen()).not.toThrow()
    } finally {
      spies.forEach(spy => spy.mockRestore())
    }
  })
  it('clears the memory', () => {
    addSeen(auth, {pictures: ['a']})
    clearSeen()
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})

// ---- speed -----------------------------------------------------------------------

describe('deriveHome speed', () => {
  it('handles 3,000 people and 1,000 families quickly', () => {
    const people = []
    const families = []
    // a tree of couples: couple i has the couples 2i + 1 and 2i + 2 as children
    for (let i = 0; i < 1000; i += 1) {
      const kids = [2 * i + 1, 2 * i + 2].filter(k => k < 1000)
      families.push(
        family(`f${i}`, `a${i}`, `b${i}`, [`c${i}`, ...kids.map(k => `a${k}`)])
      )
      people.push(
        person(
          `a${i}`,
          i > 0 ? `f${Math.floor((i - 1) / 2)}` : null,
          [`f${i}`],
          [`m${i}`]
        ),
        person(`b${i}`, null, [`f${i}`]),
        person(`c${i}`, `f${i}`, [], i % 5 === 0 ? [`n${i}`] : [])
      )
    }
    const media = [
      ...people.slice(0, 600).map((_, i) => photo(`m${i}`)),
      ...Array.from({length: 200}, (_, i) => photo(`n${i * 5}`)),
    ]
    const run = () => home({people, families, stories: [], media, me: 'c500'})
    run()
    const start = performance.now()
    const out = run()
    const took = performance.now() - start
    expect(out.own.pictures.length + out.wider.pictures.length).toBeGreaterThan(
      0
    )
    // it catches quadratic growth, not a slow machine
    expect(took).toBeLessThan(1000)
  })
})

describe('privacy: only people with a death on record', () => {
  const setup = ({alive = [], extra = {}, stories = [], noKey = []} = {}) => {
    const {people, families} = tree(extra)
    const out = people.map(p => {
      if (alive.includes(p.handle)) return living(p)
      if (noKey.includes(p.handle)) {
        const {death_ref_index: _, ...rest} = p
        return rest
      }
      return p
    })
    return home({
      people: out,
      families,
      stories,
      media: ['m1', 'm2', 'm3'].map(h => photo(h)),
      me: 'robin',
    })
  }
  const all = out => [...out.own.pictures, ...out.wider.pictures]

  it('asks for death_ref_index', () => {
    expect(PEOPLE_URL).toContain('death_ref_index')
  })

  it('gives a group picture to the dead grandfather, not the living aunt', () => {
    // ada is nearer than oscar, but she is living
    const out = setup({
      alive: ['ada'],
      extra: {ada: ['m1'], oscar: ['m1']},
    })
    expect(out.own.pictures.map(p => p.person)).toEqual(['oscar'])
    expect(out.wider.pictures).toEqual([])
  })

  it('leaves out a picture of living people only, wider too', () => {
    const out = setup({
      alive: ['ada', 'oscar', 'stranger'],
      extra: {ada: ['m1'], oscar: ['m1'], stranger: ['m2'], zed: ['m2']},
      noKey: ['zed'],
    })
    expect(all(out)).toEqual([])
  })

  it('counts a missing death_ref_index as living', () => {
    const out = setup({noKey: ['oscar'], extra: {oscar: ['m1']}})
    expect(all(out)).toEqual([])
  })

  it('gives no face to a living person', () => {
    const out = setup({
      alive: ['frank'],
      extra: {frank: ['m1'], oscar: ['m2']},
      stories: [story('a', ['frank', 'oscar'])],
    })
    expect(out.own.stories[0].people).toEqual(['frank', 'oscar'])
    expect(Object.keys(out.own.stories[0].faces)).toEqual(['oscar'])
  })

  it('drops a picture of the dead grandparent that also holds the dead child', () => {
    const out = setup({extra: {kit: ['m1'], oscar: ['m1']}})
    expect(all(out)).toEqual([])
    const alive = setup({extra: {kit: ['m1'], oscar: ['m1']}, alive: ['kit']})
    expect(all(alive).map(p => p.person)).toEqual(['oscar'])
  })

  it('shows a dead person of the wider tree', () => {
    const out = setup({extra: {zed: ['m1'], stranger: ['m1']}, alive: ['zed']})
    expect(out.wider.pictures.map(p => p.person)).toEqual(['stranger'])
  })
})

describe('privacy: descendants, the reader, tags', () => {
  const leadPhoto = h => ({
    ...photo(h),
    extended: {tags: [tagRef(HOME_TAG), tagRef(LEAD_TAG)]},
  })
  const run = (people, families, media, me = 'robin', more = {}) =>
    home({people, families, stories: [], media, me, ...more})
  const everyone = out => [...out.own.pictures, ...out.wider.pictures]

  it('finds children from the family of either parent and every parent family', () => {
    const {people, families} = tree()
    const robin = people.find(p => p.handle === 'robin')
    // a family that robin's family_list lacks
    families.push(family('f9', 'robin', null, ['late']))
    // a child listed only by its own parent_family_list
    families.push(family('f10', 'wen', 'per'))
    people.push({
      ...person('late', 'f9', [], ['m1']),
    })
    people.push({
      ...person('second', 'f6', [], ['m2']),
      parent_family_list: ['f6', 'f10'],
    })
    people.push(person('stepkid', 'f10', ['f11'], ['m3']))
    people.push(person('stepwed', null, ['f11'], ['m4']))
    families.push(family('f11', 'stepkid', 'stepwed'))
    expect(robin.family_list).not.toContain('f9')
    const out = run(people, families, ['m1', 'm2', 'm3', 'm4'].map(leadPhoto))
    const by = Object.fromEntries(everyone(out).map(p => [p.person, p]))
    ;['late', 'stepkid', 'stepwed'].forEach(h => {
      expect(by[h], h).toBeUndefined()
    })
  })

  it('marks a deep descendant of the reader, wider part included', () => {
    const people = [person('me', null, ['a0'], [])]
    const families = []
    let prev = 'me'
    for (let i = 1; i <= 7; i += 1) {
      families.push(family(`a${i - 1}`, prev, null, [`d${i}`]))
      people.push(person(`d${i}`, `a${i - 1}`, [`a${i}`], [`m${i}`]))
      prev = `d${i}`
    }
    people.find(p => p.handle === 'me').family_list = ['a0']
    const out = run(
      people,
      families,
      Array.from({length: 7}, (_, i) => leadPhoto(`m${i + 1}`)),
      'me'
    )
    expect(everyone(out)).toEqual([])
  })

  it('gives no story face to a descendant', () => {
    const {people, families} = tree()
    families.push(family('f9', 'robin', null, ['late']))
    people.push(person('late', 'f9', [], ['m1']))
    const out = run(people, families, [photo('m1')], 'robin', {
      stories: [story('e1', ['late'])],
    })
    expect(out.own.stories[0]?.faces ?? {}).toEqual({})
  })

  it('shows nothing when the reader is not in the list', () => {
    const {people, families} = tree()
    const out = run(people, families, [photo('m1')], 'ghost', {
      stories: [story('e1', ['frank'])],
    })
    expect(out.own).toEqual({pictures: [], stories: []})
    expect(out.wider).toEqual({pictures: [], stories: []})
  })

  it('keeps showing the wider family to a reader that is null', () => {
    const {people, families} = tree({frank: ['m1']})
    const out = run(people, families, [photo('m1')], null)
    expect(out.wider.pictures.length).toBe(1)
  })

  it('checks items by the handle of the tag, not by its name', () => {
    const {people, families} = tree({frank: ['m1', 'm2']})
    const fake = {
      ...photo('m2'),
      extended: {tags: [{name: HOME_TAG, handle: 'other'}]},
    }
    const out = run(people, families, [photo('m1'), fake], 'robin')
    expect(everyone(out).map(p => p.media)).toEqual(['m1'])
  })

  it('shows nothing without exactly one Home tag, and no lead without one lead tag', () => {
    const {people, families} = tree({frank: ['m1']})
    const media = [leadPhoto('m1')]
    const none = run(people, families, media, 'robin', {tags: {}})
    expect(everyone(none)).toEqual([])
    const noLead = run(people, families, media, 'robin', {
      tags: {home: TAGS.home, lead: null},
    })
    expect(everyone(noLead).length).toBe(1)
    expect(everyone(noLead)[0].lead).toBe(false)
  })
})

describe('tagHandles', () => {
  it('needs exactly one tag of each name', () => {
    const t = (name, handle) => ({name, handle})
    expect(
      tagHandles([t(HOME_TAG, 'h'), t(LEAD_TAG, 'l'), t('x', 'x')])
    ).toEqual({home: 'h', lead: 'l'})
    expect(
      tagHandles([t(HOME_TAG, 'h'), t(HOME_TAG, 'h2'), t(LEAD_TAG, 'l')])
    ).toEqual({home: null, lead: 'l'})
    expect(
      tagHandles([t(HOME_TAG, 'h'), t(LEAD_TAG, 'l'), t(LEAD_TAG, 'm')])
    ).toEqual({home: 'h', lead: null})
    expect(tagHandles(null)).toEqual({home: null, lead: null})
  })
})

describe('leadAllowed: born by, calendars', () => {
  const day = (y, m = 1, d = 1, extra = {}) => ({
    dateval: [d, m, y, false],
    year: y,
    ...extra,
  })
  it('wants a birth certainly in 1930 or earlier', () => {
    const old = withDates(day(1930, 12, 31), day(1980))
    expect(leadAllowed(old, today, {bornBy: 1930})).toBe(true)
    expect(
      leadAllowed(withDates(day(1931), day(1990)), today, {bornBy: 1930})
    ).toBe(false)
    expect(leadAllowed(withDates(day(1931), day(1990)), today)).toBe(true)
    // about 1930 may be 1931
    expect(
      leadAllowed(withDates(day(1930, 1, 1, {modifier: 3}), day(1990)), today, {
        bornBy: 1930,
      })
    ).toBe(false)
    // open on the late end
    expect(
      leadAllowed(withDates(day(1900, 1, 1, {modifier: 2}), day(1990)), today, {
        bornBy: 1930,
      })
    ).toBe(false)
  })
  it('counts a date in another calendar as unknown', () => {
    const ok = day(1900)
    expect(leadAllowed(withDates({...ok, calendar: 1}, day(1980)), today)).toBe(
      false
    )
    expect(leadAllowed(withDates(ok, {...day(1980), calendar: 2}), today)).toBe(
      false
    )
    expect(
      leadAllowed(withDates({...ok, calendar: 'Hebrew'}, day(1980)), today)
    ).toBe(false)
    expect(
      leadAllowed(withDates({...ok, calendar: 'Gregorian'}, day(1980)), today)
    ).toBe(true)
    expect(leadAllowed(withDates({...ok, calendar: 0}, day(1980)), today)).toBe(
      true
    )
  })
  it('counts a dual-dated or new-year-shifted date as unknown', () => {
    const ok = day(1900)
    expect(
      leadAllowed(
        withDates({...ok, dateval: [1, 1, 1900, true]}, day(1980)),
        today
      )
    ).toBe(false)
    expect(leadAllowed(withDates({...ok, newyear: 3}, day(1980)), today)).toBe(
      false
    )
    expect(leadAllowed(withDates(ok, {...day(1980), newyear: 3}), today)).toBe(
      false
    )
    expect(leadAllowed(withDates({...ok, newyear: 0}, day(1980)), today)).toBe(
      true
    )
  })
})

describe('privacy: nothing that includes a descendant who died', () => {
  const leadPhoto = h => ({
    ...photo(h),
    extended: {tags: [tagRef(HOME_TAG), tagRef(LEAD_TAG)]},
  })
  const build = (extra, add = () => {}) => {
    const {people, families} = tree(extra)
    add(people, families)
    return {people, families}
  }
  const run = ({people, families}, more = {}) =>
    home({
      people,
      families,
      stories: [],
      media: [leadPhoto('m1')],
      me: 'robin',
      ...more,
    })
  const everyone = out => [...out.own.pictures, ...out.wider.pictures]
  const none = out => {
    expect(everyone(out).map(p => p.media)).not.toContain('m1')
  }
  const cases = {
    'a dead child': {kit: ['m1'], frank: ['m1']},
    'a dead grandchild': {gk: ['m1'], frank: ['m1']},
    'a dead stepchild': {step: ['m1'], frank: ['m1']},
    'a dead child of a former spouse': {exkid: ['m1'], frank: ['m1']},
  }
  const grow = (people, families) => {
    const has = h => people.find(p => p.handle === h)
    families.find(f => f.handle === 'f7').child_ref_list = [{ref: 'gk'}]
    people.push(person('gk', 'f7', [], has('gk')?.media_list))
    families.push(family('f12', 'wen', 'wex', ['step']))
    people.push(person('wex', null, ['f12']))
    people.push(person('step', 'f12'))
    families.push(family('f13', 'robin', 'ex', ['exkid']))
    people.push(person('ex', null, ['f13']))
    people.push(person('exkid', 'f13'))
  }
  const withMedia = (people, owners) =>
    owners.forEach(([h, m]) => {
      people.find(p => p.handle === h).media_list.push({ref: m})
    })

  Object.entries(cases).forEach(([name, extra]) => {
    it(`drops a lead picture of ${name} and a dead parent, everywhere`, () => {
      const t = build({}, (people, families) => {
        grow(people, families)
        Object.entries(extra).forEach(([h, ms]) =>
          withMedia(
            people,
            ms.map(m => [h, m])
          )
        )
      })
      none(run(t))
    })
  })

  it('drops it in the wider tree too', () => {
    const t = build({}, people =>
      withMedia(people, [
        ['kit', 'm1'],
        ['per', 'm1'],
      ])
    )
    const out = run(t)
    none(out)
    expect(out.wider.pictures).toHaveLength(0)
  })

  it('keeps a picture of a living child and a dead parent, named for the parent', () => {
    const t = build({}, people => {
      const kit = people.find(p => p.handle === 'kit')
      kit.death_ref_index = -1
      withMedia(people, [
        ['kit', 'm1'],
        ['frank', 'm1'],
      ])
    })
    const out = run(t)
    const pic = everyone(out).find(p => p.media === 'm1')
    expect(pic.person).toBe('frank')
  })

  it('drops a story that names a dead child among many, keeps one with a living child', () => {
    const t = build({}, people => {
      people.find(p => p.handle === 'lou').death_ref_index = -1
    })
    const out = run(t, {
      stories: [
        story('s1', ['frank', 'ida', 'oscar', 'kit']),
        story('s2', ['frank', 'ida', 'lou']),
      ],
    })
    const ids = [...out.own.stories, ...out.wider.stories].map(
      s => s.event.handle
    )
    expect(ids).not.toContain('s1')
    expect(ids).toContain('s2')
  })

  it('drops a story of a family with a child who died, or of an unknown one', () => {
    const t = build({}, (people, families) => {
      families.push(family('own', 'kit', 'elsewho', []))
      families.push(family('far', 'ida', 'elsewho', []))
    })
    const home7 = t.families.find(f =>
      f.child_ref_list.some(c => c.ref === 'kit')
    ).handle
    const of = (id, ...handles) => {
      const event = story(id, ['frank'])
      event.profile.participants.families = handles.map(handle => ({
        role: 'Family',
        family: {handle},
      }))
      return event
    }
    const stories = [
      of('s1', home7),
      of('s2', 'own'),
      of('s3', 'far'),
      of('s4', 'far', 'gone'),
    ]
    const ids = out =>
      [...out.own.stories, ...out.wider.stories].map(s => s.event.handle)
    expect(ids(run(t, {stories}))).toEqual(['s3'])
    t.people.forEach(p => {
      p.death_ref_index = p.handle === 'frank' ? 1 : -1
    })
    expect(ids(run(t, {stories})).sort()).toEqual(['s1', 's2', 's3', 's4'])
  })

  it('takes a story without anybody for one of theirs', () => {
    const {people, families} = build({})
    const none = {profile: {participants: {people: [], families: []}}}
    const isLost = lostStories({people, families, me: 'robin'})
    expect([{}, none, story('s1', ['frank'])].map(isLost)).toEqual([
      true,
      true,
      false,
    ])
    people.forEach(p => {
      p.death_ref_index = -1
    })
    const isNone = lostStories({people, families, me: 'robin'})
    expect([{}, none].map(isNone)).toEqual([false, false])
    expect(() => lostStories({people, families, me: 'nobody'})).toThrow()
  })

  it('leaves an unlinked reader unaffected', () => {
    const t = build({}, people =>
      withMedia(people, [
        ['kit', 'm1'],
        ['frank', 'm1'],
      ])
    )
    const out = run(t, {me: null})
    expect(out.wider.pictures.map(p => p.media)).toContain('m1')
  })

  it('uses no face from a dropped picture', () => {
    const t = build({}, people =>
      withMedia(people, [
        ['kit', 'm1'],
        ['frank', 'm1'],
      ])
    )
    const out = run(t, {stories: [story('s3', ['frank', 'ida'])]})
    const faces = [...out.own.stories, ...out.wider.stories].flatMap(s =>
      Object.values(s.faces)
    )
    expect(faces.map(f => f.media)).not.toContain('m1')
  })
})
