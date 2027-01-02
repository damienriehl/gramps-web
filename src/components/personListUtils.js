import {html} from 'lit'
import {mdiAccount} from '@mdi/js'

import {objectIconPath} from '../util.js'
import {getEventWords} from '../symbols.js'
import './GrampsjsImg.js'
import './GrampsjsIcon.js'
import {displayDate} from '../displayDate.js'
import {mainPictureIndex} from '../pictures.js'

export function renderPersonAvatar(extPerson, options) {
  const refs = extPerson?.media_list ?? []
  const media = extPerson?.extended?.media
  const index = mainPictureIndex(refs, media, options?.hidden)
  const {ref: handle = '', rect = []} = refs[index] ?? {}
  // box-shadow sits flush against the circular edge; works on both grampsjs-img and grampsjs-icon
  const style = 'box-shadow: 0 0 0 1px var(--grampsjs-portrait-ring-color);'
  if (handle) {
    return html`<grampsjs-img
      handle="${handle}"
      slot="start"
      circle
      square
      size="40"
      .rect="${rect}"
      .checksum="${options ? media?.[index]?.checksum ?? null : null}"
      mime=""
      fallbackIcon="${objectIconPath.person}"
      style="${style}"
    ></grampsjs-img>`
  }
  return html`<grampsjs-icon
    slot="start"
    path="${mdiAccount}"
    color="var(--grampsjs-color-icon)"
    style="${style}"
  ></grampsjs-icon>`
}

export function renderPersonDates(
  profile,
  {
    showAge = true,
    birthSymbol = getEventWords().birthSymbol,
    deathSymbol = getEventWords().deathSymbol,
  } = {}
) {
  const birthStr = displayDate(profile?.birth?.date) || ''
  const deathStr = displayDate(profile?.death?.date) || ''
  const ageStr =
    showAge && profile?.death?.date && profile?.death?.age
      ? `(${profile.death.age})`
      : ''
  if (!birthStr && !deathStr && !ageStr) return ''
  return html`<span slot="supporting-text"
    ><span class="date-col"
      >${birthStr ? `${birthSymbol} ${birthStr}` : ''}</span
    ><span class="date-col"
      >${deathStr ? `${deathSymbol} ${deathStr}` : ''}${ageStr
        ? ` ${ageStr}`
        : ''}</span
    ></span
  >`
}
