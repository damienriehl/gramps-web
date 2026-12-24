// Notes that hold the HTML of an older program. The server escapes note text, so
// their tags would show as text. Here they become formatted text, from a short
// list of tags: whatever is not on the list keeps its words and loses its tag.

const TAG =
  /<\/?(?:p|br|b|strong|i|em|u|a|div|span|font|ul|ol|li|h[1-6]|table|tbody|tr|td|th|blockquote|center|pre|hr|img|sup|sub|small|big|script|style|iframe|svg)\b[^<>]*>/i
const ENTITY =
  /&(?:nbsp|quot|(?:[a-z][a-z0-9]{1,9}|#\d{1,6}|#x[0-9a-f]{1,5});)/i

// The element shown for a tag
const SHOWN = {
  P: 'p',
  DIV: 'p',
  CENTER: 'p',
  TR: 'p',
  PRE: 'p',
  BLOCKQUOTE: 'blockquote',
  BR: 'br',
  HR: 'br',
  B: 'strong',
  STRONG: 'strong',
  I: 'em',
  EM: 'em',
  U: 'u',
  SUP: 'sup',
  SUB: 'sub',
  UL: 'ul',
  OL: 'ol',
  LI: 'li',
}
// Elements whose content is not text to read
const DROPPED = new Set([
  'SCRIPT',
  'STYLE',
  'HEAD',
  'TITLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'SVG',
  'MATH',
  'TEMPLATE',
  'NOSCRIPT',
])
const BLOCKS = new Set(['P', 'BLOCKQUOTE', 'UL', 'OL', 'LI'])

export function hasLegacyHtml(text) {
  return TAG.test(text ?? '') || ENTITY.test(text ?? '')
}

export function escapeHtml(text) {
  return (text ?? '').replace(
    /[&<>"']/g,
    char =>
      ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[
        char
      ])
  )
}

// The HTML of plain text, for a note that the server did not format
export const textToHtml = text =>
  escapeHtml(text).replace(/\r\n|\r|\n/g, '<br>')

const unescapeOnce = html =>
  html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/&amp;/g, '&')

// A document made by the parser is inert: it runs no script and loads nothing
const parse = html => new DOMParser().parseFromString(html, 'text/html').body

// An address to follow: http or https, or a page of this app that the server
// linked, such as /person/I0042
function safeHref(value) {
  const href = (value ?? '').trim()
  if (/^\/[a-z]+\/[^/\\]+$/.test(href)) return href
  if (!/^https?:\/\//i.test(href)) return ''
  try {
    return new URL(href).href
  } catch {
    return ''
  }
}

function shownElement(node) {
  const name = node.tagName.toUpperCase()
  if (name === 'A') {
    const href = safeHref(node.getAttribute('href'))
    if (!href) return null
    const link = document.createElement('a')
    link.setAttribute('href', href)
    if (!href.startsWith('/')) {
      link.setAttribute('target', '_blank')
      link.setAttribute('rel', 'noopener noreferrer')
    }
    return link
  }
  if (/^H[1-6]$/.test(name)) return document.createElement('p')
  return Object.hasOwn(SHOWN, name) ? document.createElement(SHOWN[name]) : null
}

// Copies the words and the listed tags of `source` into `target`. Attributes
// never come along, so no style, class or event handler does.
function copySafely(source, target) {
  for (const node of source.childNodes) {
    if (node.nodeType === 3) {
      target.append(node.textContent.replace(/\u00a0/g, ' '))
    } else if (node.nodeType === 1) {
      const name = node.tagName.toUpperCase()
      if (!DROPPED.has(name)) {
        const element = shownElement(node)
        if (/^H[1-6]$/.test(name)) {
          const strong = document.createElement('strong')
          copySafely(node, strong)
          element.append(strong)
        } else {
          copySafely(node, element ?? target)
        }
        if (element) target.append(element)
        else if (name === 'TD' || name === 'TH') target.append(' ')
        else if (name === 'IMG') target.append(node.getAttribute('alt') ?? '')
      }
    }
  }
}

const isBlock = node => node?.nodeType === 1 && BLOCKS.has(node.tagName)
const isBlank = node => node?.nodeType === 3 && !node.textContent.trim()

function neighbour(node, step) {
  let next = node[step]
  while (isBlank(next)) next = next[step]
  return next
}

// Old programs put empty paragraphs and line breaks between paragraphs
function tidy(container) {
  // a division around paragraphs is not one itself
  for (const block of [...container.querySelectorAll('p')].reverse()) {
    if (block.querySelector('p, blockquote, ul, ol')) {
      block.replaceWith(...block.childNodes)
    }
  }
  for (const element of [...container.querySelectorAll('*')].reverse()) {
    if (element.tagName !== 'BR' && !element.textContent.trim()) {
      element.remove()
    }
  }
  for (const br of [...container.querySelectorAll('br')]) {
    const before = neighbour(br, 'previousSibling')
    const after = neighbour(br, 'nextSibling')
    if (!before || !after || isBlock(before) || isBlock(after)) br.remove()
    else if (
      before.tagName === 'BR' &&
      neighbour(before, 'previousSibling')?.tagName === 'BR'
    ) {
      br.remove()
    }
  }
}

function cleaned(html) {
  const container = document.createElement('div')
  copySafely(parse(html), container)
  tidy(container)
  return container
}

// The HTML of a note as the server formatted it, with the tags and entities of
// an older program in its text turned into formatting. Other notes come back
// as they are.
export function cleanNoteHtml(html) {
  const shown = html ?? ''
  if (!/&(?:lt|amp);/.test(shown)) return shown
  if (!hasLegacyHtml(parse(shown).textContent)) return shown
  // once only: text that was escaped twice shows its tags as words
  return cleaned(unescapeOnce(shown)).innerHTML
}

// The words of a note, for one-line previews
export function plainNoteText(text) {
  if (!hasLegacyHtml(text)) return text ?? ''
  const breaks = /<(?:p|br|div|li|tr|h[1-6])\b/i.test(text) ? ' ' : '<br>'
  const container = cleaned(text.replace(/\r\n|\r|\n/g, breaks))
  for (const br of container.querySelectorAll('br')) br.replaceWith('\n')
  for (const block of container.querySelectorAll('p, li, blockquote')) {
    block.append('\n')
  }
  return container.textContent
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n\s*/g, '\n')
    .trim()
}
