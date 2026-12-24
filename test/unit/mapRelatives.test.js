import {afterEach, describe, expect, it} from 'vitest'

import {
  buildFamilyLinks,
  countMembersWithEvent,
  eventsByMember,
  findRelatives,
  findSideTags,
  findTagged,
} from '../../src/mapRelatives.js'
import {styleFont} from '../../src/components/GrampsjsMapPlacesLayer.js'

// me is a child of dad and mom; aunt is mom's sister. Dad has a second wife,
// stepmom, with another marriage of her own. My spouse and I have a kid, whose
// spouse is inlaw.
const FAMILIES = {
  grandparents: ['grandpa', 'grandma', ['mom', 'aunt']],
  parents: ['dad', 'mom', ['me', 'brother']],
  second: ['dad', 'stepmom', ['halfsister']],
  other: ['stranger', 'stepmom', []],
  mine: ['me', 'spouse', ['kid']],
  kids: ['kid', 'inlaw', ['grandkid']],
}
const names = [
  ...new Set(Object.values(FAMILIES).flatMap(([f, m, c]) => [f, m, ...c])),
]
const familiesOf = test =>
  Object.entries(FAMILIES)
    .filter(([, family]) => test(family))
    .map(([handle]) => handle)

const links = buildFamilyLinks(
  names.map(handle => ({
    handle,
    event_ref_list: [{ref: `birth-${handle}`}],
    family_list: familiesOf(([f, m]) => f === handle || m === handle),
    parent_family_list: familiesOf(([, , c]) => c.includes(handle)),
    tag_list: ['dad', 'me'].includes(handle) ? ['T1'] : [],
  })),
  Object.entries(FAMILIES).map(([handle, [f, m, c]]) => ({
    handle,
    father_handle: f,
    mother_handle: m,
    child_ref_list: c.map(ref => ({ref})),
    event_ref_list: [{ref: `wedding-${handle}`}],
  }))
)
const sorted = set => [...set].sort()

afterEach(() => {
  delete window.grampsjsConfig?.mapSideTagPattern
})

describe('relatives of a person', () => {
  it('finds ancestors, without their brothers and sisters', () => {
    const {line, spouses} = findRelatives(links, 'me', 'ancestors')
    expect(sorted(line)).toEqual(['dad', 'grandma', 'grandpa', 'me', 'mom'])
    expect(spouses.size).toBe(0)
  })

  it('finds descendants with their spouses', () => {
    const {line, spouses} = findRelatives(links, 'me', 'descendants')
    expect(sorted(line)).toEqual(['grandkid', 'kid', 'me'])
    expect(sorted(spouses)).toEqual(['inlaw', 'spouse'])
  })

  it('joins both, with the spouses of all', () => {
    const {line, spouses} = findRelatives(links, 'me')
    expect(line.size).toBe(7)
    expect(sorted(spouses)).toEqual(['inlaw', 'spouse', 'stepmom'])
  })

  it('takes only own events from a spouse, not another marriage', () => {
    const events = eventsByMember(links, findRelatives(links, 'me'))
    expect(events.get('stepmom')).toEqual(['birth-stepmom'])
    expect(events.get('dad')).toEqual([
      'birth-dad',
      'wedding-parents',
      'wedding-second',
    ])
    const all = new Set([...events.values()].flat())
    expect(all.has('wedding-other')).toBe(false)
    expect(all.has('birth-aunt')).toBe(false)
    expect(countMembersWithEvent(events, new Set(['wedding-parents']))).toBe(2)
  })

  it('ends when the records loop, and skips people it cannot see', () => {
    const loop = buildFamilyLinks(
      [{handle: 'a', family_list: ['f'], parent_family_list: ['f', 'gone']}],
      [
        {
          handle: 'f',
          father_handle: 'a',
          mother_handle: 'hidden',
          child_ref_list: [{ref: 'a'}],
        },
      ]
    )
    const {line, spouses} = findRelatives(loop, 'a')
    expect([...line]).toEqual(['a'])
    expect(spouses.size).toBe(0)
  })
})

describe('sides of the family', () => {
  const tags = [
    {handle: 'T1', name: 'Birch side'},
    {handle: 'T2', name: 'Alder side'},
    {handle: 'T3', name: 'Birch in-laws'},
  ]

  it('offers the tags that name a side and that someone carries', () => {
    expect(findSideTags(tags, links)).toEqual([
      {handle: 'T1', name: 'Birch side'},
    ])
    expect(sorted(findTagged(links, 'T1').line)).toEqual(['dad', 'me'])
  })

  it('uses the configured pattern, unless it is broken', () => {
    window.grampsjsConfig = {mapSideTagPattern: '^nothing$'}
    expect(findSideTags(tags, links)).toEqual([])
    window.grampsjsConfig = {mapSideTagPattern: '('}
    expect(findSideTags(tags, links)).toHaveLength(1)
  })
})

describe('numbers on grouped places', () => {
  it('uses a font of the style, bold if there is one', () => {
    const layer = font => ({layout: {'text-font': font}})
    expect(
      styleFont([layer(['Noto Sans Regular']), layer(['Noto Sans Bold'])])
    ).toEqual(['Noto Sans Bold'])
    expect(styleFont([layer(['get', 'font'])])).toEqual(['Noto Sans Regular'])
  })
})
