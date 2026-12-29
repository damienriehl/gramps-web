import {local, select} from 'd3-selection'
import {shortDate} from '../displayDate.js'
import {chartNameDisplayFormat, fireEvent} from '../util.js'
import {
  appendAddPersonButton,
  colorAddPersonButtons,
} from './addPersonButton.js'
import {chartPalette} from './palette.js'
import {isHoverDevice} from './util.js'
import {SYMBOL_SETS, SYMBOL_SET_DEFAULT} from '../symbols.js'

// Pattern ids must be unique in the document, and the same person can be
// shown in several cards
let imagePatternCount = 0

// Use a native button in the SVG so long translations can wrap and the
// browser provides keyboard activation and the accessible button role.
export function drawParentSlotCards(layer, slots, activate, reveal) {
  const cards = layer
    .selectChildren('.parent-slot-card')
    .data(slots, ({person, role, family}) =>
      JSON.stringify([person, role, family])
    )
    .join(enter => {
      const card = enter
        .append('foreignObject')
        .attr('class', 'parent-slot-card')
      card
        .append('xhtml:button')
        .attr('type', 'button')
        .attr('aria-haspopup', 'dialog')
        .on('click', function (event, slot) {
          event.stopPropagation()
          activate(this, slot)
        })
        .on('focus', function () {
          reveal(this)
        })
      return card
    })
    .attr('x', slot => slot.x - slot.width / 2)
    .attr('y', slot => slot.y - slot.height / 2)
    .attr('width', slot => slot.width)
    .attr('height', slot => slot.height)
  cards
    .select('button')
    .attr('aria-label', slot => slot.spoken)
    .text(slot => slot.label)
}

// "Feb 11, 1990" as "Feb 1990"
const withoutDay = date => date.replace(/ \d{1,2}, (?=\d)/g, ' ')

// Shortens `s` to fit `length` pixels, estimating the character width
function clipString(s, length) {
  if (!s) {
    return ''
  }
  const fontSize = 13
  const nChar = length / (fontSize * 0.6)
  if (s.length <= nChar) {
    return s
  }
  if (nChar < 2) {
    return ''
  }
  return `${s.slice(0, nChar - 2)}…`
}

// Appends the visible part of a person card, centred on each node of the
// selection. `profile(d)` returns the person's profile, and `imageUrl(d)`
// returns the URL of their image or an empty string. Colours come from
// `palette`.
export function appendPersonCard(
  nodes,
  {
    profile,
    imageUrl = () => '',
    boxWidth = 190,
    boxHeight = 90,
    imgPadding = 10,
    nameDisplayFormat = chartNameDisplayFormat.surnameThenGiven,
    birthSymbol = SYMBOL_SETS[SYMBOL_SET_DEFAULT].birthSymbol,
    deathSymbol = SYMBOL_SETS[SYMBOL_SET_DEFAULT].deathSymbol,
    palette = chartPalette,
  }
) {
  const left = -boxWidth / 2
  const top = -boxHeight / 2
  const imgRadius = (boxHeight - imgPadding * 2) / 2
  const textPadding = d =>
    imageUrl(d) ? 2 * imgRadius + 2 * imgPadding : 2 * imgPadding

  nodes
    .append('rect')
    .attr('fill', d => palette.sex[profile(d)?.sex] ?? palette.sex.U)
    .attr('x', left - 4)
    .attr('y', top + 0.5)
    .attr('width', 24)
    .attr('height', boxHeight - 1)
    .attr('rx', 12)
    .attr('ry', 12)

  nodes
    .append('rect')
    .attr('fill', palette.personBox)
    .attr('x', left)
    .attr('y', top)
    .attr('width', boxWidth)
    .attr('height', boxHeight)
    .attr('rx', 8)
    .attr('ry', 8)

  const surnameFirst =
    nameDisplayFormat === chartNameDisplayFormat.surnameThenGiven
  const hasName = p => p?.name_given || p?.name_surname
  const lines = [
    {
      show: hasName,
      text: p =>
        surnameFirst ? `${p.name_surname || '…'},` : p.name_given || '…',
      weight: 500,
    },
    {
      show: hasName,
      text: p => (surnameFirst ? p.name_given || '…' : p.name_surname || '…'),
      weight: 500,
    },
    {
      show: p => p?.birth?.date,
      text: p => `${birthSymbol} ${shortDate(p.birth.date)}`,
      brief: p => `${birthSymbol} ${withoutDay(shortDate(p.birth.date))}`,
      weight: 350,
    },
    {
      show: p => p?.death?.date,
      text: p => `${deathSymbol} ${shortDate(p.death.date)}`,
      brief: p => `${deathSymbol} ${withoutDay(shortDate(p.death.date))}`,
      weight: 350,
    },
  ]
  lines.forEach((line, i) => {
    nodes
      .filter(d => line.show(profile(d)))
      .append('text')
      .attr('x', d => left + textPadding(d))
      .attr('y', top + 25 + 17 * i)
      .attr('text-anchor', 'start')
      .attr('font-weight', line.weight)
      .attr('fill', palette.text)
      .attr('paint-order', 'stroke')
      .text(d => {
        const room = boxWidth - textPadding(d)
        const words = line.text(profile(d))
        // The year says more than the day, so the day goes first.
        return clipString(words, room) === words || !line.brief
          ? clipString(words, room)
          : clipString(line.brief(profile(d)), room)
      })
  })

  nodes
    .filter(d => imageUrl(d))
    .each(function (d) {
      imagePatternCount += 1
      const patternId = `person-card-image-${imagePatternCount}`
      const node = select(this)
      node
        .append('defs')
        .append('pattern')
        .attr('id', patternId)
        .attr('width', 1)
        .attr('height', 1)
        .append('image')
        .attr('width', 2 * imgRadius)
        .attr('height', 2 * imgRadius)
        .attr('xlink:href', imageUrl(d))
      node
        .append('circle')
        .attr('r', imgRadius)
        .attr('cx', left + imgPadding + imgRadius)
        .attr('cy', top + imgPadding + imgRadius)
        .attr('fill', `url(#${patternId})`)
    })
}

// Sets click and hover handling on each node of the selection, and adds the
// add person button in edit mode. Calling it again updates the nodes in place.
export function setPersonCardInteraction(
  nodes,
  {
    profile,
    handle,
    boxWidth = 190,
    boxHeight = 90,
    canEdit = false,
    palette = chartPalette,
  }
) {
  nodes
    .style('cursor', canEdit ? 'default' : 'pointer')
    .on('click', function (event, d) {
      const grampsId = profile(d)?.gramps_id
      if (!canEdit && grampsId) {
        fireEvent(this, 'pedigree:person-selected', {grampsId})
      }
    })
  // The preview shows while the pointer is on the card itself, so buttons
  // next to the card in the node do not show it
  nodes
    .select('.person-card')
    .on('mouseenter', function (event, d) {
      const grampsId = profile(d)?.gramps_id
      if (canEdit || !grampsId || !isHoverDevice()) {
        return
      }
      fireEvent(window, 'object:preview-show', {
        objectType: 'person',
        grampsId,
        anchorRect: this.getBoundingClientRect(),
        chart: true,
      })
    })
    .on('mouseleave', () => {
      if (isHoverDevice()) {
        fireEvent(window, 'object:preview-hide')
      }
    })

  if (!canEdit) {
    nodes.selectAll('.add-person-btn').remove()
    return
  }
  // Selecting existing buttons passes them the current data of their node
  colorAddPersonButtons(nodes.select('.add-person-btn'), palette)
  appendAddPersonButton(
    nodes.filter(function () {
      return !this.querySelector('.add-person-btn')
    }),
    boxWidth / 2 - 14,
    -boxHeight / 2 + 14,
    handle,
    palette
  )
}

// The inputs each card was last drawn with
const cardInputs = local()

// Draws the card of each node whose person, image, name format or palette
// changed since its card was last drawn. The data of each node has a
// `person`, and each node has a `.person-card` group for the card.
export function drawChangedCards(
  nodes,
  {
    getImageUrl = () => '',
    nameDisplayFormat,
    birthSymbol,
    deathSymbol,
    palette = chartPalette,
    boxWidth,
    boxHeight,
  }
) {
  const changed = new Set()
  nodes.each(function (d) {
    const inputs = {
      person: d.person,
      imageUrl: getImageUrl(d),
      nameDisplayFormat,
      birthSymbol,
      deathSymbol,
      palette,
    }
    const previous = cardInputs.get(this)
    cardInputs.set(this, inputs)
    if (
      !previous ||
      Object.keys(inputs).some(key => inputs[key] !== previous[key])
    ) {
      changed.add(this)
    }
  })
  const cards = nodes
    .filter(function () {
      return changed.has(this)
    })
    .select('.person-card')
  cards.selectChildren().remove()
  appendPersonCard(cards, {
    profile: d => d.person?.profile,
    imageUrl: getImageUrl,
    boxWidth,
    boxHeight,
    nameDisplayFormat,
    birthSymbol,
    deathSymbol,
    palette,
  })
}

// Sets click and hover handling and add person buttons on nodes whose data
// have a `person` and a `handle`, or removes them without `interactive`
export function updatePersonCardInteraction(
  nodes,
  {interactive, canEdit, palette = chartPalette, boxWidth, boxHeight}
) {
  if (!interactive) {
    clearPersonCardInteraction(nodes)
    return
  }
  setPersonCardInteraction(nodes, {
    profile: d => d.person?.profile,
    handle: d => d.handle,
    boxWidth,
    boxHeight,
    canEdit,
    palette,
  })
}

// Removes what `setPersonCardInteraction` added: click and hover handling,
// cursors and add person buttons
export function clearPersonCardInteraction(nodes) {
  nodes.style('cursor', null).on('click', null)
  nodes.select('.person-card').on('mouseenter mouseleave', null)
  nodes.selectAll('.add-person-btn').remove()
}
