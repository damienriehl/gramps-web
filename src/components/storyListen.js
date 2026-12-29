import {html, nothing} from 'lit'

import {isInterview, startersOf} from '../recordings/interview.js'
import {needsShareQuestion} from './GrampsjsStoryActions.js'
import {storyProblem} from './storyProblem.js'
import './GrampsjsInterviewAnswers.js'
import './GrampsjsStoryPlayer.js'

// The recording of `story` inside `element`: an interview by its answers, and
// any other story with the question that it began with. While the switch is
// off, both are only a player.
export function renderListen(
  element,
  story,
  features,
  {eager = false, skipped = {}, busy = false} = {}
) {
  const {appState} = element
  if (isInterview(story) && features?.interview === true) {
    return html`<grampsjs-interview-answers
      .appState=${appState}
      .story=${story}
      .skipped=${skipped}
      ?eager=${eager}
      ?busy=${busy}
      ?transcripts=${features.transcripts === true}
      ?open=${eager}
    ></grampsjs-interview-answers>`
  }
  const starters = features?.starters === true ? startersOf(story) : []
  return html`${starters.length
      ? html`<p class="starters">
          ${element._('Question: %s', starters.join(' '))}
        </p>`
      : nothing}<grampsjs-story-player
      .appState=${appState}
      .story=${story}
      ?transcripts=${features?.transcripts === true}
      ?eager=${eager}
    ></grampsjs-story-player>`
}

export const waiting =
  'Your choice is saved on this device and is waiting to be sent.'

// Only the service's story goes to the player. A stored choice may still be
// waiting for the network, or for another answer to be left out first.
export function listenChoices(page, signal) {
  const uploader = page._uploader
  const mine = id => id && id === (page.storyId || page.story?.id)
  const listen = (name, heard) =>
    uploader.addEventListener(
      name,
      ({detail}) => {
        if (mine(detail.id)) heard(detail)
      },
      {signal}
    )
  page.addEventListener(
    'story:answer-stored',
    ({detail}) => {
      if (!mine(detail.id)) return
      page._answerNotice = detail.stored
        ? waiting
        : 'Your choice could not be saved. The answer was not changed.'
    },
    {signal}
  )
  const clearWaiting = () => {
    if (page._answerNotice === waiting) page._answerNotice = ''
  }
  listen('chosen', clearWaiting)
  listen('refused', clearWaiting)
  listen('stayedOut', () => {
    page._answerNotice = 'The answer stayed out.'
  })
  listen('askShare', () => {
    clearWaiting()
    page._askShare = true
  })
  page.addEventListener(
    'story:cancel-share',
    async () => {
      const id = page.storyId || page.story?.id
      page._askShare = false
      try {
        await uploader.dismissShare(id)
      } catch (error) {
        page._answerNotice = storyProblem(error, page._.bind(page))
      }
    },
    {signal}
  )
}

// On reload only an outstanding action is busy. A question is idle and
// belongs to the current version of the story, which may have changed.
export async function restoreChoices(page, story) {
  if (!isInterview(story)) return
  const uploader = page._uploader
  const row = await uploader.choiceFor(story.id).catch(() => null)
  if (!page.isConnected || story !== (page.story ?? page._story)) return
  if (!row || uploader.refused.has(row.key)) return
  if (row.action || row.patch?.left_out) page._answerNotice = waiting
  if (row.action) {
    if (page.story) page._busy = true
    else page._choice = row.action
  }
  if (row.askShare) {
    page._askShare = needsShareQuestion(story)
    if (!page._askShare) await uploader.dismissShare(story.id).catch(() => {})
  }
}

export function answerNotice(page) {
  return page._answerNotice
    ? html`<p role="status" class="note">${page._(page._answerNotice)}</p>`
    : nothing
}
