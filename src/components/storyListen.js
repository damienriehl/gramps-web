import {html, nothing} from 'lit'

import {isInterview, startersOf} from '../recordings/interview.js'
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
      ?eager=${eager}
    ></grampsjs-story-player>`
}
