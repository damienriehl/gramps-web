import {expect, it} from 'vitest'
import {displayDate, shortDate} from '../../src/displayDate.js'

it.each([
  ['1950-08-04', 'August 4, 1950'],
  ['1950-08', 'August 1950'],
  ['about 1950-12-31', 'about December 31, 1950'],
  ['between 1950-08-04 and 1951-01', 'between August 4, 1950 and January 1951'],
  ['1950', '1950'],
  ['1950-13-04', '1950-13-04'],
  ['11950-08-04', '11950-08-04'],
  ['', ''],
  [undefined, undefined],
])('writes %j the American way', (date, shown) => {
  expect(displayDate(date, 'en')).toBe(shown)
})

it('leaves dates alone in other languages', () => {
  for (const lang of ['de', 'en-GB', '']) {
    expect(displayDate('1950-08-04', lang)).toBe('1950-08-04')
  }
})

it('shortens the months for the cards of a chart', () => {
  document.documentElement.lang = 'en'
  expect(shortDate('2012-11-06')).toBe('Nov 6, 2012')
  expect(shortDate('about 1905-05')).toBe('about May 1905')
  expect(shortDate(undefined)).toBeUndefined()
})
