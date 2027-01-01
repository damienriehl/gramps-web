// Read the dates that relatives type, in the same way as the companion.
// companion/dates.py follows the same rules. Both run the shared table in
// test/unit/familyDates.json, so change the two readers and the table together.

const monthNames = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const months = new Map([['sept', 9]])
monthNames.forEach((name, index) => {
  months.set(name.toLowerCase(), index + 1)
  months.set(name.slice(0, 3).toLowerCase(), index + 1)
})

const qualifiers = new Map(
  Object.entries({
    about: ['about', 'abt', 'around', 'approximately', 'circa', 'ca', 'c'],
    before: ['before', 'bef'],
    after: ['after', 'aft'],
    from: ['from'],
    to: ['to', 'until'],
  }).flatMap(([meaning, words]) => words.map(word => [word, meaning]))
)

const qualities = new Map([
  ['estimated', 'estimated'],
  ['est', 'estimated'],
  ['calculated', 'calculated'],
  ['calc', 'calculated'],
])

const ranges = [
  [/^(?:between|bet) (.+?) (?:and|&) (.+)$/, 'between'],
  [/^from (.+?) (?:to|until) (.+)$/, 'from'],
  [/^(\d{4}) ?[-–] ?(\d{4})$/, 'between'],
]

const refused = status => ({status, shown: '', ambiguous: false})

function calendarDay(year, month = 0, day = 0, ambiguous = false) {
  const last =
    month >= 1 && month <= 12
      ? // Day 0 of the next month. setFullYear keeps years below 100 as typed.
        new Date(new Date(0).setFullYear(year, month, 0)).getDate()
      : 31
  if (!year || month > 12 || day > last) return 'impossible'
  const name = monthNames[month - 1]
  return {
    start: [year, month || 1, day || 1],
    end: [year, month || 12, day || (month ? last : 31)],
    dateval: [day, month, year, false],
    ambiguous,
    shown: !month
      ? String(year)
      : day
      ? `${name} ${day}, ${year}`
      : `${name} ${year}`,
  }
}

// Return one day, month or year, or the reason why there is none.
function single(text) {
  // Three or four digits make a year. Two digits could mean either century.
  let match = text.match(/^(\d{3,4})$/)
  if (match) return calendarDay(Number(match[1]))
  match = text.match(/^(\d{3,4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/)
  if (match) {
    const [year, month, day] = match.slice(1).map(Number)
    return !month || day === 0
      ? 'impossible'
      : calendarDay(year, month, day || 0)
  }
  match = text.match(/^(\d{1,2})[-/.](\d{4})$/)
  if (match) {
    const [month, year] = match.slice(1).map(Number)
    return month ? calendarDay(year, month) : 'impossible'
  }
  match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (match) {
    const [first, second, year] = match.slice(1).map(Number)
    if (!first || !second) return 'impossible'
    // Month first, as Americans write it, unless that number is no month.
    const [month, day] = first > 12 ? [second, first] : [first, second]
    return calendarDay(
      year,
      month,
      day,
      first <= 12 && second <= 12 && first !== second
    )
  }
  for (const [pattern, monthAt, dayAt] of [
    [/^([a-z]+)\.? (?:(\d{1,2})(?:st|nd|rd|th)? )?(\d{3,4})$/, 1, 2],
    [/^(\d{1,2})(?:st|nd|rd|th)?(?: of)?[ -]([a-z]+)\.?[ -](\d{3,4})$/, 2, 1],
  ]) {
    match = text.match(pattern)
    const month = match && months.get(match[monthAt])
    if (month) {
      const day = match[dayAt]
      return day && !Number(day)
        ? 'impossible'
        : calendarDay(Number(match[3]), month, Number(day || 0))
    }
  }
  return 'unreadable'
}

const isAfter = (a, b) => {
  const index = a.findIndex((part, i) => part !== b[i])
  return index >= 0 && a[index] > b[index]
}

function splitWord(text, words) {
  const [first, ...rest] = text.split(' ')
  const meaning = rest.length && words.get(first.replace(/\.$/, ''))
  return meaning ? [meaning, rest.join(' ')] : ['', text]
}

// Say what a typed date means. The status is ok, empty, unreadable,
// impossible, or future; `shown` spells out the meaning in words.
export function readFamilyDate(typed, now = new Date()) {
  const normal = (typed ?? '')
    .replaceAll(',', ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
  if (!normal) return refused('empty')
  const [quality, text] = splitWord(normal, qualities)
  let modifier = ''
  let days
  let shown
  const range = ranges
    .map(([pattern, kind]) => ({kind, match: text.match(pattern)}))
    .find(({match}) => match)
  if (range) {
    modifier = range.kind
    days = range.match.slice(1).map(single)
  } else {
    const [found, rest] = splitWord(text, qualifiers)
    modifier = found
    days = [single(rest)]
  }
  const reason = days.find(day => typeof day === 'string')
  if (reason) return refused(reason)
  const [first, last] = days
  if (last) {
    if (isAfter(first.start, last.end)) return refused('impossible')
    shown = `${modifier} ${first.shown} ${
      modifier === 'between' ? 'and' : 'to'
    } ${last.shown}`
  } else {
    shown = `${modifier} ${first.shown}`.trim()
  }
  // One day of slack covers a companion in another time zone.
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const limit = [
    tomorrow.getFullYear(),
    tomorrow.getMonth() + 1,
    tomorrow.getDate(),
  ]
  if (
    !['before', 'to'].includes(modifier) &&
    isAfter((last ?? first).start, limit)
  )
    return refused('future')
  return {
    status: 'ok',
    shown: `${quality} ${shown}`.trim(),
    ambiguous: days.some(day => day.ambiguous),
    dateval: days.flatMap(day => day.dateval),
    modifier,
    quality,
  }
}
