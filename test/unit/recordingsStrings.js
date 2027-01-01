import {readdirSync, readFileSync} from 'node:fs'

// Every sentence and label in the files of the recording pages
const files = [
  ...readdirSync('src/recordings')
    .filter(name => name !== 'privacyPolicy.js')
    .map(name => `src/recordings/${name}`),
  ...readdirSync('src/components')
    .filter(name => /^Grampsjs(Stor(y|ies)|Record)/.test(name))
    .map(name => `src/components/${name}`),
  'src/views/GrampsjsViewRecord.js',
  'src/views/GrampsjsViewNewStories.js',
  'src/views/GrampsjsViewStories.js',
]
const notWords =
  /^(GET|POST|PATCH|PUT|Enter|NFKD|USD|UTC|Content-Type|Authorization|Idempotency-Key|Recordings-Device|Bearer.*|Apple Computer, Inc\.|Recordings: .*|Infinity|\(pointer: coarse\)|timeout|[A-Z]\w+Error)$/

export function recordingStrings() {
  const found = new Set()
  for (const file of files) {
    const code = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '')
    for (const [, single, double] of code.matchAll(
      /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g
    )) {
      const text = single ?? double
      if (
        (/^[A-Z(]/.test(text) ||
          /^(%s|1) (seconds?|minutes?|of|stor(?:y|ies))/.test(text)) &&
        !notWords.test(text)
      )
        found.add(text)
    }
  }
  return [...found].sort()
}
