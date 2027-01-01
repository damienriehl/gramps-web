const particles = new Set(
  'van von de del della da di du la le mc mac st. ter ten'.split(' ')
)
const compounds = new Set(['van der', 'van den', 'de la'])
const suffixes = new Set(['jr.', 'sr.', 'ii', 'iii', 'iv'])

export function splitName(text) {
  const words = text.trim().split(/\s+/)
  const lower = words.map(word => word.toLowerCase())
  let start = words.length - 1
  if (start > 1 && suffixes.has(lower[start])) start -= 1
  while (start > 1) {
    if (start > 2 && compounds.has(lower.slice(start - 2, start).join(' '))) {
      start -= 2
    } else if (particles.has(lower[start - 1])) {
      start -= 1
    } else break
  }
  if (words.length === 1) start = 1
  return {
    first_name: words.slice(0, start).join(' '),
    surname: words.slice(start).join(' '),
  }
}
