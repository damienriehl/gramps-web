import {css, html, nothing} from 'lit'
import {repeat} from 'lit/directives/repeat.js'

import {
  loadStories,
  recordingsConfig,
  recordingsRequest,
} from '../recordings/api.js'
import {draftAccount} from '../recordings/drafts.js'
import {recordingStyles} from '../recordings/styles.js'
import {formatBytes, intlLocale} from '../util.js'
import {storyProblem} from '../components/GrampsjsStoryCard.js'
import {GrampsjsView} from './GrampsjsView.js'

// For admins: every story that waits for somebody to decide, and the deleted
// ones that can still come back.
export class GrampsjsViewNewStories extends GrampsjsView {
  static get styles() {
    return [
      super.styles,
      recordingStyles,
      css`
        :host {
          line-height: 1.45;
          font-size: 1.0625rem;
        }

        h1 {
          margin: 0 0 8px;
        }

        section {
          margin-block-start: 32px;
        }

        h2 {
          margin: 0 0 14px;
          font-size: 1.375rem;
        }

        ul {
          display: grid;
          grid-template-columns: repeat(
            auto-fill,
            minmax(min(100%, 30rem), 1fr)
          );
          align-items: start;
          gap: 16px;
          max-width: 80rem;
          margin: 0;
          padding: 0;
          list-style: none;
        }
      `,
    ]
  }

  static get properties() {
    return {
      _stories: {state: true},
      _usage: {state: true},
      _problem: {state: true},
      _off: {state: true},
    }
  }

  constructor() {
    super()
    this._stories = null
    this._usage = null
    this._problem = ''
    this._off = false
  }

  willUpdate(changed) {
    super.willUpdate(changed)
    const account = draftAccount(this.appState.auth)
    if (account !== this._account || changed.has('active')) {
      this._account = account
      this._stories = null
      this._usage = null
      this._off = false
      this._load()
    }
  }

  async _load() {
    const {auth} = this.appState
    const turn = Symbol('queue')
    this._turn = turn
    const current = () =>
      this._turn === turn && this.appState.auth?.claims?.sub === this._account
    this._problem = ''
    const config = await recordingsConfig(auth)
    if (!current()) return
    this._off = !config
    if (this._off) return
    try {
      const stories = await loadStories(auth, {queue: 1})
      if (!current()) return
      this._stories = stories
    } catch (error) {
      if (!current()) return
      this._problem =
        error.status === 403
          ? this._('Only admins can see this page')
          : storyProblem(error, this._.bind(this))
      return
    }
    const usage = await recordingsRequest(auth, '/usage').catch(() => null)
    if (current()) this._usage = usage
  }

  renderContent() {
    const _ = this._.bind(this)
    const heading = html`<h1>${_('New stories')}</h1>`
    if (this._off) {
      return html`${heading}
        <p>${_("Recording isn't available right now.")}</p>`
    }
    if (this._problem) {
      return html`${heading}
        <p role="alert" class="error">${this._problem}</p>
        <button type="button" @click=${this._load}>${_('Try again')}</button>`
    }
    if (!this._stories) {
      return html`${heading}
        <p role="status">${_('Loading…')}</p>`
    }
    const deleted = this._stories.filter(({state}) => state === 'deleted')
    const waiting = this._stories.filter(({state}) => state === 'saved')
    return html`
      ${heading} ${this._renderUsage()}
      <section aria-label=${_('Waiting for a decision')}>
        ${waiting.length
          ? this._renderList(waiting)
          : html`<p>
              ${_(
                'No new stories. They appear here as soon as somebody records one.'
              )}
            </p>`}
      </section>
      ${deleted.length
        ? html`<section aria-labelledby="deleted">
            <h2 id="deleted">${_('Deleted')}</h2>
            ${this._renderList(deleted)}
          </section>`
        : nothing}
    `
  }

  _renderUsage() {
    if (!this._usage) return nothing
    const {
      hours = 0,
      bytes = 0,
      monthly_cost_usd: cost,
      backup,
      storage,
      rehearsal,
      transcripts,
    } = this._usage
    const locale = intlLocale(this.appState.i18n?.lang)
    return html`<p class="quiet" id="usage">
        ${this._(
          'All recordings together: %s hours, %s.',
          hours.toLocaleString(locale, {maximumFractionDigits: 1}),
          formatBytes(bytes)
        )}
        ${typeof cost === 'number'
          ? this._(
              'Storage costs about %s a month.',
              cost.toLocaleString(locale, {style: 'currency', currency: 'USD'})
            )
          : ''}
      </p>
      ${this.appState.permissions?.canEdit &&
      transcripts?.blocked === 'missing_removals'
        ? html`<p class="quiet">
            ${this._(
              "Transcripts are hidden for now. The service is checking which words were removed. This ends by itself once Damien's home computer answers."
            )}
          </p>`
        : nothing}
      ${[storage?.warning, backup?.warning, rehearsal?.warning]
        .filter(Boolean)
        .map(warning => html`<p class="note" role="status">${warning}</p>`)}`
  }

  _renderList(stories) {
    return html`<ul @story:changed=${this._changed}>
      ${repeat(
        stories,
        ({id}) => id,
        story => html`<li>
          <grampsjs-story-card
            .appState=${this.appState}
            .story=${story}
          ></grampsjs-story-card>
        </li>`
      )}
    </ul>`
  }

  // A shared story has been decided, so it leaves the list.
  _changed({detail: {id, story}}) {
    const stays =
      story &&
      story.state !== 'erased' &&
      !(story.state === 'saved' && story.visibility === 'shared')
    this._stories = this._stories.flatMap(old => {
      if (old.id !== id) return [old]
      return stays ? [story] : []
    })
  }
}

customElements.define('grampsjs-view-new-stories', GrampsjsViewNewStories)
