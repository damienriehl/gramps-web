import {describe, expect, it} from 'vitest'
import {
  cleanNoteHtml,
  escapeHtml,
  plainNoteText,
  textToHtml,
} from '../../src/legacyHtml.js'

// as the server formats the text of a note
const fromServer = text => `<div><p>${textToHtml(text)}</p></div>`
const clean = text => {
  const box = document.createElement('div')
  box.innerHTML = cleanNoteHtml(fromServer(text))
  return box
}

describe('notes with the HTML of an older program', () => {
  it('shows paragraphs, breaks, bold, italics and entities', () => {
    const box = clean(
      '<p>Ada &amp; Reed<br>kept <b>bees</b>.</p><p>&nbsp;</p>\n<p>In <i>1909</i>&nbsp;they moved &quot;west&quot;.</p>'
    )
    expect([...box.querySelectorAll('p')].map(p => p.textContent)).toEqual([
      'Ada & Reedkept bees.',
      'In 1909 they moved "west".',
    ])
    expect(box.querySelector('strong').textContent).toBe('bees')
    expect(box.querySelector('em').textContent).toBe('1909')
    expect(box.querySelectorAll('br')).toHaveLength(1)
    expect(box.textContent).not.toMatch(/[<>]|nbsp/)
  })

  it('follows only http and https links', () => {
    const box = clean(
      '<a href="https://example.org/a?b=1&c=2" onclick="x()">site</a> <a href="javascript:alert(1)">bad</a> <a href=" JaVaScRiPt:alert(1)">worse</a> <a href="data:text/html,x">data</a> <a href="//evil.example">host</a>'
    )
    const links = [...box.querySelectorAll('a')]
    expect(links.map(a => a.getAttribute('href'))).toEqual([
      'https://example.org/a?b=1&c=2',
    ])
    expect(links[0].getAttribute('rel')).toBe('noopener noreferrer')
    expect(links[0].getAttributeNames().sort()).toEqual([
      'href',
      'rel',
      'target',
    ])
    expect(box.textContent).toContain('bad worse data host')
  })

  it.each([
    '<p>Hi<script>window.hacked=1</script></p>',
    '<p>Hi</p><img src=x onerror="window.hacked=1">',
    '<svg onload="window.hacked=1"><p>Hi</p></svg><p>Hi</p>',
    '<p onmouseover="window.hacked=1" style="position:fixed;inset:0" class="x" id="y">Hi</p>',
    '<iframe src="javascript:window.hacked=1"></iframe><p>Hi</p>',
    '<style>*{display:none}</style><p>Hi</p>',
    '<form action="https://evil.example"><input name=a><p>Hi</p></form>',
    '<p>Hi</p><math><mtext><script>window.hacked=1</script></mtext></math>',
  ])('lets nothing but text and listed tags through: %s', text => {
    const box = clean(text)
    document.body.append(box)
    expect(window.hacked).toBeUndefined()
    expect(box.textContent.trim()).toMatch(/^Hi$/)
    for (const element of box.querySelectorAll('*')) {
      expect(element.tagName).toBe('P')
      expect(element.getAttributeNames()).toEqual([])
    }
    box.remove()
  })

  it.each(['Ada < Reed, 5 > 3', 'Ada & Reed', 'See AT&T;', 'Plain words'])(
    'leaves other notes as the server made them: %s',
    text => expect(cleanNoteHtml(fromServer(text))).toBe(fromServer(text))
  )

  it('keeps the formatting and links the server added', () => {
    const html =
      '<p><b>Ada</b> <a href="/person/I0001">page</a> &lt;br&gt;Reed</p>'
    const box = document.createElement('div')
    box.innerHTML = cleanNoteHtml(html)
    expect(box.querySelector('strong').textContent).toBe('Ada')
    expect(box.querySelector('a').getAttribute('href')).toBe('/person/I0001')
    expect(box.querySelector('br')).not.toBeNull()
  })

  it('knows entities without a semicolon, and decodes once only', () => {
    const box = clean(
      'Wren&nbspFinch&nbsp &quot;K&ouml;ln&quot; &#38; &#x26; &lt;b&gt;x&lt;/b&gt; &amp;lt;i&amp;gt;'
    )
    expect(box.textContent.replace(/\s+/g, ' ').trim()).toBe(
      'Wren Finch "Köln" & & <b>x</b> &lt;i&gt;'
    )
    expect(box.querySelector('b, strong, i, em')).toBeNull()
  })

  it('gives previews the words only', () => {
    expect(plainNoteText('<p>Ada &amp; Reed</p>\n<p><b>Bees</b></p>')).toBe(
      'Ada & Reed\nBees'
    )
    expect(plainNoteText('Ada < Reed\nBees')).toBe('Ada < Reed\nBees')
    expect(plainNoteText('<script>x()</script><p>Hi</p>')).toBe('Hi')
    expect(plainNoteText(undefined)).toBe('')
  })

  it('escapes text that the server did not format', () => {
    expect(textToHtml('<img onerror=x>\nHi')).toBe(
      '&lt;img onerror=x&gt;<br>Hi'
    )
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;')
  })
})
