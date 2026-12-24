// Lines that other programs left in the text of notes: import logs, record
// numbers, change stamps and links to pages that are gone. The words around them
// are what somebody wrote, so only the leftovers go.

const LOG_LINES = [
  /^Records not imported into .+$/,
  // "<problem>   Line    12: 1 _UPD 3 MAR 2019", as the GEDCOM importer writes it
  /^\S.*\s{3}Line\s+\d+: \d+ (?:@\S+@ )?_?[A-Z]{3,}\b.*$/,
  /^(?:Line ignored as not understood|Tag recognized but not supported|Skipped subordinate line|Unknown tag|Filename omitted|Warn: ADDR overwritten|REFN ignored|Empty note ignored)(?:\s+Line\s+\d+:.*)?$/,
]
// What a line can start with, such as "1 _UID A0FF…", "BIRT: RIN MH:IF12" or
// "_UPD 3 MAR 2019 10:11:12 GMT -0500"
const STAMP =
  /^(?:\d+\s+)?(?:[A-Z]{3,5}:\s*)?(?:RIN\s+MH:\w+|_UID\s+[0-9A-F]{4,}(?![0-9A-Z])|_UPD(?:\s+\d{1,2} [A-Z]{3} \d{4})?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?(?:\s+GMT\s*[+-]?\d{0,4})?(?!\w))[\s;,.]*/
const DEAD_LINK = /[([<]?\bhttps?:\/\/(?:trees|www)\.ancestry\.com\/rd\?\S*/gi

export const isDeadLink = href =>
  /^https?:\/\/(?:trees|www)\.ancestry\.com\/rd\?/i.test(href ?? '')

// The words of one line, or '' if a program wrote all of it
export function lineWords(line, {deadLinks = false} = {}) {
  let words = line.trim()
  if (LOG_LINES.some(log => log.test(words))) return ''
  while (STAMP.test(words)) words = words.replace(STAMP, '')
  if (
    !deadLinks &&
    isDeadLink(words.match(DEAD_LINK)?.[0].replace(/^[([<]/, ''))
  )
    words = words.replace(DEAD_LINK, '').replace(/[\s:–-]+$/, '')
  return words
}

// The text without the lines and beginnings that programs wrote
export function textWords(text, options) {
  return (text ?? '')
    .split(/\r?\n/)
    .map(line => {
      const words = lineWords(line, options)
      return words === line.trim() ? line : line.trim() && !words ? null : words
    })
    .filter(line => line !== null)
    .join('\n')
}

const isBreak = node =>
  node.nodeType === 1 &&
  /^(?:BR|P|DIV|UL|OL|LI|BLOCKQUOTE|H[1-6]|PRE)$/.test(node.tagName)
const hasBreak = node =>
  isBreak(node) || (node.nodeType === 1 && !!node.querySelector('br,p,div,li'))

function textNodes(nodes) {
  return nodes.flatMap(node =>
    node.nodeType === 3 ? [node] : textNodes([...node.childNodes])
  )
}

// Keeps the last `length` letters of a line, with their formatting
function keepEnd(nodes, length) {
  let left = length
  for (const node of textNodes(nodes).reverse()) {
    const text = node.textContent.replace(left === length ? /\s+$/ : /$^/, '')
    node.textContent = left > 0 ? text.slice(-left) : ''
    left -= node.textContent.length
  }
}

function cleanLine(nodes, options) {
  const line = nodes.map(node => node.textContent).join('')
  if (!line.trim()) return
  if (!options.deadLinks) {
    for (const node of nodes) {
      const links =
        node.nodeType !== 1
          ? []
          : [...(node.tagName === 'A' ? [node] : node.querySelectorAll('a'))]
      links
        .filter(link => isDeadLink(link.getAttribute('href')))
        .forEach(link => {
          const words = document.createElement('span')
          words.append(...link.childNodes)
          link.replaceWith(words)
          if (link === node) nodes.splice(nodes.indexOf(node), 1, words)
        })
    }
  }
  const words = lineWords(line, options)
  if (words === line.trim()) return
  if (!words) {
    const [first] = nodes
    const last = nodes[nodes.length - 1]
    const br = [last.nextSibling, first.previousSibling].find(
      node => node?.nodeName === 'BR'
    )
    br?.remove()
    nodes.forEach(node => node.remove())
  } else if (line.trim().endsWith(words)) {
    keepEnd(nodes, words.length)
  } else {
    const [first, ...others] = nodes
    first.replaceWith(words)
    others.forEach(node => node.remove())
  }
}

// Removes the leftovers from a note as the page shows it. A line is what stands
// between two breaks.
export function cleanNoteLines(container, options = {}) {
  let line = []
  const end = () => {
    if (line.length) cleanLine(line, options)
    line = []
  }
  for (const node of [...container.childNodes]) {
    if (hasBreak(node)) {
      end()
      if (node.childNodes.length) {
        const had = node.textContent.trim()
        cleanNoteLines(node, options)
        if (had && !node.textContent.trim()) node.remove()
      }
    } else {
      line.push(node)
    }
  }
  end()
}
