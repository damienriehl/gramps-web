import {describe, expect, it} from 'vitest'
import {textToHtml} from '../../src/legacyHtml.js'
import {cleanNoteLines, lineWords, textWords} from '../../src/noteLines.js'
import {isImportLog} from '../../src/technicalRecords.js'

const log = `Line ignored as not understood${' '.repeat(
  39
)}Line    12: 1 _UPD 3 MAR 2019`
const link = 'http://trees.ancestry.com/rd?f=image&guid=ab-12&tid=9'

describe('the words in a line of a note', () => {
  it.each([
    'Records not imported into INDI (individual) Gramps ID I0001:',
    log,
    'Line ignored as not understood',
    'RIN MH:IF12345',
    'BIRT: RIN MH:IF12345',
    '1 _UID A0FF12345678ABCD',
    '_UPD 3 MAR 2019 10:11:12 GMT -0500',
    link,
  ])('are none in %s', line => expect(lineWords(line)).toBe(''))

  it.each([
    ['1 _UID A0FF12345678ABCD Wren wrote plays.', 'Wren wrote plays.'],
    ['RIN MH:IF12345 Wren sang.', 'Wren sang.'],
    [`Wren in the garden: ${link}`, 'Wren in the garden'],
  ])('follow a stamp or stand before a dead link: %s', (line, words) =>
    expect(lineWords(line)).toBe(words)
  )

  it.each([
    'Sheet 4   Line 12: 4 children lived there',
    'Rinaldo met her in MH: a hall.',
    'https://www.ancestry.com/family/9',
    '1 daughter, 2 sons',
  ])('stay as they are: %s', line => expect(lineWords(line)).toBe(line))
})

it('keeps a mixed note and hides one that has nothing left', () => {
  const mixed = `RIN MH:IF1\nWren sang.\n\nBIRT: RIN MH:IF2\n${log}\nShe painted.`
  expect(textWords(mixed)).toBe('Wren sang.\n\nShe painted.')
  expect(isImportLog(mixed)).toBe(false)
  expect(isImportLog(`RIN MH:IF1\n_UID A0FF1234\n${log}\n`)).toBe(true)
  expect(isImportLog('<p>RIN MH:IF1</p><p>&nbsp;</p>')).toBe(true)
  expect(isImportLog(link)).toBe(true)
  expect(isImportLog(`Wren in the garden\n${link}`)).toBe(false)
})

describe('a note on a page', () => {
  const show = (html, options) => {
    const box = document.createElement('div')
    box.innerHTML = html
    cleanNoteLines(box, options)
    return box
  }

  it('loses only the technical lines, and keeps formatting', () => {
    const box = show(
      `<div><p>\nRIN MH:IF1<br>\nWren <b>sang</b>.<br>\n${log}\n</p>\n<p><span>BIRT: RIN MH:IF2<br>She painted.</span></p><p>_UID A0FF1234</p><p>1 _UID A0FF1234 A <i>good</i> friend.</p></div>`
    )
    expect(
      [...box.querySelectorAll('p')].map(p => p.textContent.trim())
    ).toEqual(['Wren sang.', 'She painted.', 'A good friend.'])
    expect(box.querySelector('b').textContent).toBe('sang')
    expect(box.querySelector('i').textContent).toBe('good')
    expect(box.querySelector('br')).toBeNull()
  })

  it('shows the title without the dead link, which editors keep', () => {
    const html = `<p>Wren in the garden<br>${textToHtml(link)}</p>`
    expect(show(html).textContent).toBe('Wren in the garden')
    expect(show(html, {deadLinks: true}).textContent).toContain(link)
    const linked = `<p><a href="${textToHtml(link)}">Wren in the garden</a></p>`
    expect(show(linked).textContent).toBe('Wren in the garden')
    expect(show(linked).querySelector('a')).toBeNull()
    expect(show(linked, {deadLinks: true}).querySelector('a')).not.toBeNull()
  })

  it('leaves an ordinary note alone', () => {
    const html = '<p>\nWren sang.<br>\nTwice, 3 &lt; 5.\n</p>'
    expect(show(html).innerHTML).toBe(html)
  })
})
