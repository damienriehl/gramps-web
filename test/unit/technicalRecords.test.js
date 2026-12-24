import {describe, expect, it} from 'vitest'
import {
  isImportLog,
  isTechnicalObject,
  isTechnicalType,
  splitTechnical,
} from '../../src/technicalRecords.js'

const log = `Records not imported into INDI (individual) Gramps ID I0001:

Line ignored as not understood                                      Line    12: 1 _UPD 3 MAR 2019 10:11:12
Skipped subordinate line                                            Line    13: 2 TIME 10:11:12
`

describe('technical leftovers', () => {
  it.each(['_UPD', 'RIN', '_UID', 'Reference Number', {string: 'REFN'}])(
    'knows the type %j',
    type => expect(isTechnicalType(type)).toBe(true)
  )

  it.each(['Birth', 'Update', 'Military Service', '_MILT', '', undefined])(
    'keeps the type %j',
    type => expect(isTechnicalType(type)).toBe(false)
  )

  it('knows a note that is an import log from end to end', () => {
    expect(isImportLog(log)).toBe(true)
    expect(isImportLog('Line ignored as not understood')).toBe(true)
  })

  it.each([
    `${log}\nShe kept bees behind the barn.`,
    'She kept bees behind the barn.',
    'The clerk wrote "Line ignored as not understood" on the form.',
    '',
    null,
  ])('keeps a note with other words, or none: %j', text =>
    expect(isImportLog(text)).toBe(false)
  )

  it('leaves them out of a page and keeps the rest in step', () => {
    const data = {
      event_ref_list: [{ref: 'e1'}, {ref: 'e2'}, {ref: 'e3'}],
      attribute_list: [
        {type: 'RIN', value: '7'},
        {type: 'Occupation', value: 'Beekeeper'},
      ],
      note_list: ['n1', 'n2'],
      profile: {
        name_given: 'Ada',
        events: [{type: 'Birth'}, {type: '_UPD'}, {type: 'Death'}],
      },
      extended: {
        events: [
          {handle: 'e1', type: 'Birth'},
          {handle: 'e2', type: '_UPD'},
          {handle: 'e3', type: 'Death'},
        ],
        notes: [
          {handle: 'n1', text: {string: log}},
          {handle: 'n2', text: {string: 'Bees'}},
        ],
      },
    }
    const before = JSON.stringify(data)
    const {data: shown, technical} = splitTechnical(data)
    expect(shown.event_ref_list.map(({ref}) => ref)).toEqual(['e1', 'e3'])
    expect(shown.extended.events.map(({type}) => type)).toEqual([
      'Birth',
      'Death',
    ])
    expect(shown.profile.events.map(({type}) => type)).toEqual([
      'Birth',
      'Death',
    ])
    expect(shown.profile.name_given).toBe('Ada')
    expect(shown.attribute_list.map(({type}) => type)).toEqual(['Occupation'])
    expect(shown.note_list).toEqual(['n2'])
    expect(technical.events.map(({handle}) => handle)).toEqual(['e2'])
    expect(technical.profiles).toEqual([{type: '_UPD'}])
    expect(technical.attributes).toEqual([{type: 'RIN', value: '7'}])
    expect(technical.notes.map(({handle}) => handle)).toEqual(['n1'])
    expect(JSON.stringify(data)).toBe(before)
  })

  it('returns an object without any as it is', () => {
    const data = {extended: {events: [{handle: 'e', type: 'Birth'}]}}
    expect(splitTechnical(data)).toEqual({data, technical: null})
    expect(splitTechnical(data).data).toBe(data)
  })

  it('knows them in search results', () => {
    expect(isTechnicalObject('event', {type: '_UPD'})).toBe(true)
    expect(isTechnicalObject('note', {text: {string: log}})).toBe(true)
    expect(isTechnicalObject('person', {type: '_UPD'})).toBe(false)
  })
})
