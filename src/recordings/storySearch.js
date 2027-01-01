// The service matches the beginning of each word, ignoring accents, case
// and punctuation. Keep the original spelling for the excerpt.
const fold = word =>
  word
    .normalize('NFKD')
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .replace(/[\p{M}'’ʼ]/gu, '')

function words(text) {
  return (
    text
      .match(/[\p{L}\p{N}\p{M}'’ʼ]+/gu)
      ?.map(fold)
      .filter(Boolean) ?? []
  )
}

export function matchesStory(text, query) {
  const terms = words(query)
  const found = words(text)
  return (
    terms.length > 0 &&
    terms.every(term => found.some(word => word.startsWith(term)))
  )
}

export function excerptParts(text, query) {
  const terms = words(query)
  return text.split(/([\p{L}\p{N}\p{M}'’ʼ]+)/gu).map((part, index) => ({
    text: part,
    matched: index % 2 === 1 && terms.some(term => fold(part).startsWith(term)),
  }))
}
