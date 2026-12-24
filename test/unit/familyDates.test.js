import {describe, expect, it} from 'vitest'

import {readFamilyDate} from '../../src/familyDates.js'
import table from './familyDates.json'

// The companion runs the same table in tests/test_family_dates.py.
describe('dates that relatives type', () => {
  const today = new Date(`${table.today}T12:00:00`)

  it.each(table.dates)('reads "$text"', row => {
    const {status, shown, dateval, ambiguous} = readFamilyDate(row.text, today)
    expect(status).toBe(row.status ?? 'ok')
    expect(shown).toBe(row.shown ?? '')
    expect(dateval).toEqual(row.dateval)
    expect(ambiguous).toBe(row.ambiguous ?? false)
  })

  it('reads an empty field as no date', () => {
    expect(readFamilyDate('  ', today).status).toBe('empty')
    expect(readFamilyDate(undefined, today).status).toBe('empty')
  })
})
