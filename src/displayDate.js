// Dates as the reader writes them. The server sends 1950-08-04 in every
// language; Americans read August 4, 1950.

const ISO_DATE =
  /(?<![\d-])(\d{4})-(0[1-9]|1[0-2])(?:-(0[0-9]|[12]\d|3[01]))?(?![\d-])/g
const MONTHS =
  'January February March April May June July August September October November December'.split(
    ' '
  )

// The app keeps the language of the page the same as the language setting
export function displayDate(date, lang = document.documentElement.lang) {
  if (typeof date !== 'string' || !['en', 'en-US'].includes(lang)) return date
  return date.replace(ISO_DATE, (_, year, month, day) => {
    const name = MONTHS[month - 1]
    return Number(day) ? `${name} ${Number(day)}, ${year}` : `${name} ${year}`
  })
}

// The same with short months, for the narrow cards of a chart
export const shortDate = date =>
  typeof date === 'string'
    ? displayDate(date).replace(
        new RegExp(`\\b(${MONTHS.join('|')})(?= \\d)`, 'g'),
        month => month.slice(0, 3)
      )
    : date
